const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { mockMarket } = require('./market-fixture.cjs');

test('Volume Profile Bands can be added, styled, and reopened from a saved layout', async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1550, height: 920 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => errors.push(`${new URL(request.url()).pathname}: ${request.failure().errorText}`));
    await mockMarket(page);
    const lowerRequests = [];
    await page.route('**/api/profile-bars?**', route => {
      const query = new URL(route.request().url()).searchParams;
      const from = Number(query.get('from')), to = Number(query.get('to'));
      lowerRequests.push({ frame: query.get('frame'), from, to });
      const last = Date.UTC(2026, 10, 17, 12);
      const bars = [];
      for (let time = from; time < to; time += 300_000) {
        const index = 599 - (last - time) / 300_000;
        const price = 3798 + Math.sin(index / 17) * 12;
        bars.push({ time, low: price, high: price, open: price, close: price, volume: 100 + index % 30 });
      }
      return route.fulfill({ json: { server: 'Fixture', bars } });
    });
    await page.route('**/app.js', async route => {
      const response = await route.fetch();
      const marker = 'installGridLayoutPersistence(grid);';
      await route.fulfill({ response, body: (await response.text()).replace(marker, marker + ' window.testGrid = grid; window.testReady = layoutOperations;') });
    });
    await page.goto(process.env.TRADECANVAS_URL || 'http://127.0.0.1:8772/');
    await page.waitForFunction(() => window.testGrid?.getWidget(0).getChart().getData().length > 100).catch(async error => {
      throw new Error(`${error.message} ${await page.locator('#status').textContent()}\n${errors.join('\n')}`);
    });
    await page.evaluate(() => testReady.ready());
    assert.deepEqual(lowerRequests, []);

    await page.getByRole('button', { name: 'Chỉ báo', exact: true }).click();
    await page.getByRole('searchbox').fill('VAH');
    const title = 'Dải Volume Profile (VAH / POC / VAL)';
    await page.getByText(title, { exact: true }).click();
    await page.keyboard.press('Escape');
    const precisionCheck = await page.evaluate(async () => {
      const { buildVolumeProfile } = await import('/fixed-range-profile-model.js');
      const chart = testGrid.getWidget(0).getChart();
      const data = chart.getData();
      const bars = data.slice(-101, -1);
      const lower = bars.map(({ time, low, volume }) => [time, [{ time, low, high: low, open: low, close: low, volume }]]);
      const precise = buildVolumeProfile(bars, new Map(lower), .001, { rowSize: 40, valueArea: 70 });
      const coarse = buildVolumeProfile(bars, new Map(), .001, { rowSize: 40, valueArea: 70 });
      return { expected: { vah: precise.vah, poc: precise.pocPrice, val: precise.val },
        coarse: coarse.pocPrice, forming: data.at(-1).time };
    });
    assert.notEqual(precisionCheck.expected.poc, precisionCheck.coarse);
    await page.waitForFunction(expected => {
      const chart = testGrid.getWidget(0).getChart();
      const band = chart.getActiveIndicators().find(item => item.id === 'volume-profile-bands');
      const point = chart.getIndicatorOutput(band.instanceId)?.series.at(-2);
      return point && ['vah', 'poc', 'val'].every(key => Math.abs(point[key] - expected[key]) < .000001);
    }, precisionCheck.expected);
    assert.equal(lowerRequests[0].frame, '1m');
    assert.equal(lowerRequests[0].to, precisionCheck.forming);
    const row = page.locator('.tcw-ind-legend-row[data-instance*="volume-profile-bands"]');
    await row.locator('.tcw-ind-legend-name').click();
    const settings = page.getByRole('dialog', { name: title });
    const widths = { VAH: '2', POC: '2.5', VAL: '3' };
    for (const [level, width] of Object.entries(widths)) {
      await settings.getByLabel(`Độ dày ${level} (px, 0 = theo Kiểu)`, { exact: true }).fill(width);
    }
    await settings.getByLabel('Số nến tính Volume Profile', { exact: true }).fill('24');
    const source = settings.locator('label').filter({ hasText: 'Khung tính' }).locator('select');
    assert.equal(await source.inputValue(), 'auto');
    await source.selectOption('chart');
    const toggle = settings.locator('label').filter({ hasText: 'Hiện nền giữa VAH và VAL' }).getByRole('switch');
    assert.equal(await toggle.getAttribute('aria-checked'), 'true');
    await toggle.click();
    await settings.getByLabel('Màu nền', { exact: true }).fill('#225588');
    await settings.getByText('Kiểu', { exact: true }).click();
    const colors = { VAH: '#116699', POC: '#dd9933', VAL: '#8844bb' };
    for (const [level, color] of Object.entries(colors)) {
      await settings.getByLabel(level, { exact: true }).and(settings.locator('input[type="color"]')).fill(color);
    }
    await settings.locator('[data-act="ok"]').click();
    const saved = await page.evaluate(() => testGrid.getLayoutSession().saveAs('Volume Profile Bands test'));
    await page.reload();
    await page.waitForFunction(id => window.testGrid?.getLayoutSession().current()?.id === id, saved.id);
    const restored = await page.evaluate(() => {
      const chart = testGrid.getWidget(0).getChart();
      const band = chart.getActiveIndicators().find(item => item.id === 'volume-profile-bands');
      const output = chart.getIndicatorOutput(band.instanceId);
      const points = output.series.filter(Boolean);
      return { params: band.params, colors: chart.getIndicatorStyle(band.instanceId).colors,
        count: points.length, ordered: points.every(({ vah, poc, val }) => vah >= poc && poc >= val) };
    });
    assert.deepEqual(restored.params, {
      period: 24, rows: 40, valueArea: 70, source: 'chart',
      vahWidth: 2, pocWidth: 2.5, valWidth: 3, showFill: false, fillColor: '#225588',
    });
    assert.deepEqual(restored.colors.slice(0, 3), Object.values(colors));
    assert.ok(restored.count > 100 && restored.ordered);
  } finally {
    await browser.close();
  }
});
