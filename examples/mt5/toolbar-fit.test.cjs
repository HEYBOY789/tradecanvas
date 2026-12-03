const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { mockMarket } = require('./market-fixture.cjs');

test('split charts keep pinned intervals visible and share pins and time ranges', async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 920 } });
    const page = await context.newPage();
    const refreshed = new Set();
    page.on('response', response => {
      const url = new URL(response.url());
      if (response.ok() && url.pathname === '/api/bars' && url.searchParams.has('since')) {
        refreshed.add(url.searchParams.get('frame'));
      }
    });
    await mockMarket(page);
    await page.route('**/api/layouts**', route => route.fulfill({ json: { layouts: [], generation: 0, storeId: 'toolbar-fit' } }));
    await page.addInitScript(() => {
      if (!localStorage.getItem('tcw:tf-favorites')) {
        localStorage.setItem('tcw:tf-favorites', JSON.stringify(['1m', '15m', '1h', '4h', '1d', '1w', '1M']));
      }
    });
    await page.context().route('**/app.js', async route => {
      const response = await route.fetch();
      const marker = 'installGridLayoutPersistence(grid);';
      const body = (await response.text()).replace(marker, marker + ' window.testGrid = grid;');
      await route.fulfill({ response, body });
    });
    await page.goto(process.env.TRADECANVAS_URL);
    await page.waitForFunction(() => window.testGrid?.getWidget(0).getChart().getData().length > 20);
    for (const layout of ['1x2', '1x3']) {
      await page.evaluate(layout => testGrid.setLayout(layout), layout);
      await page.waitForFunction(() => testGrid.getWidgets().every(w => w.getChart().getData().length > 20));
      const trace = await page.evaluate(async () => {
        const gridHost = document.getElementById('chart');
        const states = [];
        for (const width of [1920, 1616, 1660, 1616, 1920]) {
          gridHost.style.width = width + 'px';
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          states.push(testGrid.getWidgets().map(w => {
            const bar = w.toolbar.el;
            const strip = bar.querySelector('.tcw-tf-group');
            return [getComputedStyle(strip).display, bar.classList.contains('tcw-toolbar--icons'),
              strip.clientWidth, bar.querySelector('.tcw-tf-more').getBoundingClientRect().right <= bar.getBoundingClientRect().right];
          }));
        }
        return states;
      });
      assert.ok(trace.every(states => states.every(([display, compact, width, menuInBounds]) =>
        display === 'flex' && compact && width > 0 && menuInBounds)), JSON.stringify(trace));
    }

    const menu = page.locator('.tcw-grid-cell').nth(1).locator('.tcw-tf-more');
    await page.evaluate(() => testGrid.getWidget(2).setTimeframe('15m'));
    await menu.click();
    await page.locator('[data-tf-star="4h"]:visible').click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => testGrid.getWidgets().every(w => !w.toolbar.tfFavorites.includes('4h')));
    await page.locator('.tcw-grid-cell').nth(1).locator('[data-tf="1h"]').click();
    await page.waitForFunction(() => testGrid.getWidget(1).getTimeframe() === '1h');
    assert.equal(await page.evaluate(() => testGrid.getWidget(0).getTimeframe()), '5m');
    assert.equal(await page.evaluate(() => testGrid.getWidget(2).getTimeframe()), '15m');
    await page.waitForFunction(() => testGrid.getWidget(1).getChart().getData().at(-1).time -
      testGrid.getWidget(1).getChart().getData().at(-2).time === 3600000);
    const until = Date.now() + 5000;
    while (refreshed.size < 3 && Date.now() < until) {
      await page.waitForEvent('response', { timeout: Math.max(1, until - Date.now()) });
    }
    assert.deepEqual([...refreshed].sort(), ['15m', '1h', '5m']);
    await page.mouse.move(160, 320);
    const align = await page.evaluate(() => {
      const charts = testGrid.getWidgets().map(w => w.getChart());
      testGrid.setActive(0);
      testGrid.setSync({ time: false });
      const end = charts[0].getData().at(-2).time;
      charts[0].setVisibleRange(end - 20 * 3600000, end);
      testGrid.setSync({ time: true });
      const ranges = () => charts.map(chart => chart.getVisibleTimeRange());
      const initial = ranges();
      charts[0].scrollBars(-48);
      return { initial, panned: ranges() };
    });
    assert.notEqual(align.initial[0].from, align.panned[0].from);
    for (const [source, ...others] of [align.initial, align.panned]) {
      for (const range of others) {
        assert.ok(Math.abs(source.from - range.from) <= 3600000 &&
          Math.abs(source.to - range.to) <= 3600000, JSON.stringify({ source, range }));
      }
    }
    await menu.click();
    const popup = page.waitForEvent('popup');
    await page.evaluate(() => { window.open('about:blank', '_blank', 'popup'); });
    const peer = await popup;
    await mockMarket(peer);
    await peer.route('**/api/layouts**', route => route.fulfill({ json: { layouts: [], generation: 0, storeId: 'toolbar-fit' } }));
    await peer.goto(process.env.TRADECANVAS_URL);
    await peer.waitForFunction(() => window.testGrid?.getWidget(0).getChart().getData().length > 20);
    const frame = '1w';
    await page.locator(`[data-tf-star="${frame}"]:visible`).click();
    await peer.waitForFunction(frame => !testGrid.getWidget(0).toolbar.tfFavorites.includes(frame), frame);
    await page.locator('#chart').evaluate(host => { host.style.width = ''; });
    await page.setViewportSize({ width: 420, height: 920 });
    await page.waitForFunction(() => !testGrid.getWidget(0).toolbar.el.hasAttribute('data-mt5-grid-toolbar'));
    await page.setViewportSize({ width: 1920, height: 920 });
    await page.waitForFunction(() => testGrid.getWidgets().every(w => w.toolbar.el.hasAttribute('data-mt5-grid-toolbar')));
  } finally { await browser.close(); }
});
