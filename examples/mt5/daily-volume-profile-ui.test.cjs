const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { mockMarket } = require('./market-fixture.cjs');

test('Daily VP groups M1 data at the configured hour and saves separate extensions', async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1550, height: 950 } });
    page.setDefaultTimeout(10000);
    await mockMarket(page);
    const requests = [];
    let olderPages = 0;
    await page.route('**/api/bars?**', route => {
      const params = new URL(route.request().url()).searchParams;
      if (!params.has('before')) return route.fallback();
      olderPages++;
      const step = 300_000;
      const before = Number(params.get('before'));
      const bars = Array.from({ length: 600 }, (_, index) => {
        const price = 3800 + Math.sin(index / 17) * 12;
        return { time: before - (600 - index) * step, open: price, close: price + .2, high: price + 2, low: price - 2, volume: 130 };
      });
      return route.fulfill({ json: { reset: true, server: 'Fixture', bars } });
    });
    await page.route('**/api/profile-bars?**', route => {
      const query = new URL(route.request().url()).searchParams;
      const from = Number(query.get('from')), to = Number(query.get('to'));
      requests.push({ from, to, frame: query.get('frame') });
      const bars = Array.from({ length: Math.ceil((to - from) / 60_000) }, (_, i) => {
        const price = 3800 + Math.sin(i / 80) * 9;
        return { time: from + i * 60_000, open: price - .5, close: price, high: price + .5, low: price - 1, volume: 10 + i % 20 };
      });
      return route.fulfill({ json: { server: 'Fixture', bars } });
    });
    await page.route('**/app.js', async route => {
      const response = await route.fetch();
      const marker = 'installGridLayoutPersistence(grid);';
      await route.fulfill({ response, body: (await response.text()).replace(marker, marker + ' window.testGrid = grid; window.testReady = layoutOperations;') });
    });
    await page.addInitScript(() => {
      window.profilePaint = { histogram: 0, labels: new Set() };
      const fillRect = CanvasRenderingContext2D.prototype.fillRect;
      CanvasRenderingContext2D.prototype.fillRect = function (...args) {
        if (['#4f91df', '#38b8c8'].includes(this.fillStyle)) profilePaint.histogram++;
        return fillRect.apply(this, args);
      };
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        if (/^(POC|VAH|VAL|DH|DL) /.test(text)) profilePaint.labels.add(text.split(' ')[0]);
        return fillText.call(this, text, ...args);
      };
    });
    await page.goto(process.env.TRADECANVAS_URL);
    await page.waitForFunction(() => window.testGrid?.getWidget(0).getChart().getData().length > 100);
    await page.evaluate(async () => {
      await testReady.ready();
      const chart = testGrid.getWidget(0).getChart();
      chart.setTimeZone('UTC');
      const start = chart.getData().at(-250).time;
      chart.setVisibleRange(start, chart.getData().at(-1).time);
    });
    const title = 'Volume Profile theo ngày';
    await page.getByRole('button', { name: 'Chỉ báo', exact: true }).click();
    const search = page.getByRole('searchbox');
    await search.fill('Dải Volume Profile');
    assert.equal(await page.getByText('Dải Volume Profile (VAH / POC / VAL)', { exact: true }).count(), 0);
    await search.fill(title);
    await page.getByText(title, { exact: true }).click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => profilePaint.histogram > 0 && profilePaint.labels.has('POC'));
    await page.locator('.tcw-ind-legend-row[data-instance*="daily-volume-profile"] .tcw-ind-legend-name').click();
    const settings = page.getByRole('dialog', { name: title });
    const hours = settings.getByRole('combobox', { name: 'Giờ bắt đầu (24 giờ)', exact: true });
    const minutes = settings.getByRole('combobox', { name: 'Phút bắt đầu', exact: true });
    await hours.waitFor();
    assert.equal(await hours.inputValue(), '00');
    assert.deepEqual(await hours.locator('option').allTextContents(), Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')));
    assert.equal(await minutes.locator('option').count(), 60);
    assert.equal(await settings.getByLabel('Số ngày hiển thị (tối đa)', { exact: true }).inputValue(), '10');
    await hours.selectOption('23');
    await minutes.selectOption('07');
    const extensions = { POC: 'last', VAH: 'touch', VAL: 'none', DH: 'cross', DL: 'last' };
    for (const [level, mode] of Object.entries(extensions)) {
      await settings.locator('label').filter({ has: page.getByText('Kéo dài ' + level, { exact: true }) }).locator('select').selectOption(mode);
    }
    for (const level of ['DH', 'DL']) {
      await settings.getByRole('switch', { name: 'Hiện ' + level, exact: true }).click();
    }
    const showCurrentHighLow = settings.getByRole('switch', { name: 'Hiện DH/DL của ngày đang chạy', exact: true });
    assert.equal(await showCurrentHighLow.getAttribute('aria-checked'), 'true');
    await showCurrentHighLow.click();
    await settings.locator('[data-act="ok"]').click();
    await page.waitForFunction(() => {
      const chart = testGrid.getWidget(0).getChart();
      const indicator = chart.getActiveIndicators().find(item => item.id === 'daily-volume-profile');
      return chart.getIndicatorOutput(indicator.instanceId)?.meta.profiles.some(day =>
        new Date(day.from).getUTCHours() === 23 && new Date(day.from).getUTCMinutes() === 7 &&
        day.stops.poc > day.last && Object.hasOwn(day.stops, 'vah') && !Object.hasOwn(day.stops, 'val') &&
        Object.hasOwn(day.stops, 'dh') && Object.hasOwn(day.stops, 'dl'));
    });
    assert.ok(requests.some(({ from, frame }) => frame === '1m' && new Date(from).getUTCHours() === 23 && new Date(from).getUTCMinutes() === 7));
    const saved = await page.evaluate(() => testGrid.getLayoutSession().saveAs('Daily VP test'));
    await page.reload();
    await page.waitForFunction(id => {
      if (window.testGrid?.getLayoutSession().current()?.id !== id) return false;
      const item = testGrid.getWidget(0).getChart().getActiveIndicators().find(ind => ind.id === 'daily-volume-profile');
      return item?.params.dayStart === '23:07' && item.params.pocExtend === 'last' &&
        item.params.vahExtend === 'touch' && item.params.valExtend === 'none' &&
        item.params.dhExtend === 'cross' && item.params.dlExtend === 'last' && item.params.showCurrentDayHighLow === false;
    }, saved.id);
    await page.locator('.tcw-ind-legend-row[data-instance*="daily-volume-profile"] .tcw-ind-legend-name').click();
    await hours.waitFor();
    assert.equal(await hours.inputValue(), '23');
    assert.equal(await minutes.inputValue(), '07');
    await hours.selectOption('00');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => testGrid.getWidget(0).getChart().getActiveIndicators()
      .find(item => item.id === 'daily-volume-profile').params.dayStart), '23:07');
    await page.evaluate(() => testGrid.getWidget(0).getChart().setTimeZone('UTC'));
    await page.locator('.tcw-ind-legend-row[data-instance*="daily-volume-profile"] .tcw-ind-legend-name').click();
    const recentDays = settings.getByRole('switch', { name: 'Hiện ngày gần nhất', exact: true });
    const selectedDays = settings.getByRole('switch', { name: 'Hiện ngày hoặc khoảng ngày', exact: true });
    const dayCount = settings.getByLabel('Số ngày hiển thị (tối đa)', { exact: true });
    const date = settings.getByLabel('Từ ngày', { exact: true });
    const end = settings.getByLabel('Đến ngày (không bắt buộc)', { exact: true });
    assert.equal(await date.isVisible(), false);
    assert.equal(await recentDays.getAttribute('aria-checked'), 'true');
    assert.equal(await selectedDays.getAttribute('aria-checked'), 'false');
    await selectedDays.click();
    assert.ok(await dayCount.isVisible());
    assert.ok(await date.isVisible());
    await recentDays.click();
    assert.equal(await dayCount.isVisible(), false);
    await selectedDays.click();
    assert.equal(await date.isVisible(), false);
    await recentDays.click();
    await selectedDays.click();
    await date.fill('2026-11-04');
    await date.click();
    await page.getByRole('dialog', { name: 'Từ ngày', exact: true }).locator('[data-date="2026-11-05"]').click();
    assert.equal(await date.inputValue(), '2026-11-05');
    await page.waitForFunction(() => {
      const chart = testGrid.getWidget(0).getChart();
      const item = chart.getActiveIndicators().find(ind => ind.id === 'daily-volume-profile');
      return item.params.fromDate === '2026-11-05';
    });
    await end.fill('2026-11-06');
    const from = Date.UTC(2026, 10, 4, 23, 7);
    const to = Date.UTC(2026, 10, 6, 23, 7);
    await page.waitForFunction(({ from, to }) => {
      const chart = testGrid.getWidget(0).getChart();
      const indicator = chart.getActiveIndicators().find(item => item.id === 'daily-volume-profile');
      const profiles = chart.getIndicatorOutput(indicator.instanceId).meta.profiles;
      const selected = profiles.filter(day => day.selected);
      return indicator.params.daySelection === 'both' && selected.length === 2 &&
        selected[0].from === from && selected[1].to === to &&
        selected.every(day => day.first === -1 && day.stops.poc >= 0) &&
        profiles.some(day => !day.selected && day.from > to);
    }, { from, to }).catch(async error => {
      const state = await page.evaluate(() => {
        const chart = testGrid.getWidget(0).getChart();
        const item = chart.getActiveIndicators().find(ind => ind.id === 'daily-volume-profile');
        const { profiles } = chart.getIndicatorOutput(item.instanceId).meta;
        return { params: item.params, first: chart.getData()[0].time,
          profiles: profiles.map(({ from, to, first, stops }) => ({ from, to, first, stops })) };
      });
      throw new Error(`${error.message} ${JSON.stringify({ state, requests: requests.slice(-5) })}`);
    });
    assert.ok(requests.some(r => r.frame === '1m' && r.from === from && r.to === from + 86400000));
    const pagesBefore = olderPages;
    await settings.getByRole('button', { name: 'Đi tới khoảng đã chọn', exact: true }).click();
    await page.waitForFunction(from => testGrid.getWidget(0).getChart().getData()[0].time <= from, from);
    await settings.waitFor({ state: 'hidden' });
    assert.ok(olderPages > pagesBefore);
    const olderLayout = await page.evaluate(() => testGrid.getLayoutSession().saveAs('Daily VP past range'));
    await page.reload();
    await page.waitForFunction(id => {
      if (window.testGrid?.getLayoutSession().current()?.id !== id) return false;
      const item = testGrid.getWidget(0).getChart().getActiveIndicators().find(ind => ind.id === 'daily-volume-profile');
      return item?.params.daySelection === 'both' && item.params.fromDate === '2026-11-05' && item.params.toDate === '2026-11-06';
    }, olderLayout.id);
    await page.locator('.tcw-ind-legend-row[data-instance*="daily-volume-profile"] .tcw-ind-legend-name').click();
    assert.equal(await recentDays.getAttribute('aria-checked'), 'true');
    assert.equal(await selectedDays.getAttribute('aria-checked'), 'true');
  } finally {
    await browser.close();
  }
});
