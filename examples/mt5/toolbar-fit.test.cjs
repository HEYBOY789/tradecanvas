const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { mockMarket } = require('./market-fixture.cjs');

test('two charts keep their toolbar mode stable around the pinned interval fit threshold', async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 920 } });
    await mockMarket(page);
    await page.route('**/api/layouts**', route => route.fulfill({ json: { layouts: [], generation: 0, storeId: 'toolbar-fit' } }));
    await page.addInitScript(() => {
      localStorage.setItem('tcw:tf-favorites', JSON.stringify(['1m', '15m', '1h', '4h', '1d', '1w', '1M']));
    });
    await page.route('**/app.js', async route => {
      const response = await route.fetch();
      const marker = 'installGridLayoutPersistence(grid);';
      const body = (await response.text()).replace(marker, marker + ' window.testGrid = grid;');
      await route.fulfill({ response, body });
    });
    await page.goto(process.env.TRADECANVAS_URL);
    await page.waitForFunction(() => window.testGrid?.getWidget(0).getChart().getData().length > 20);
    await page.evaluate(() => testGrid.setLayout('1x2'));
    await page.waitForFunction(() => testGrid.getWidget(1)?.getChart().getData().length > 20);

    const { threshold, trace, wide, pins } = await page.evaluate(async () => {
      const gridHost = document.getElementById('chart');
      const widgets = testGrid.getWidgets();
      const compact = () => widgets.map(w => w.toolbar.el.classList.contains('tcw-toolbar--icons'));
      const fitAt = width => {
        gridHost.style.width = width + 'px';
        for (const w of widgets) w.toolbar.fit();
        return compact();
      };
      let width = 1920;
      for (; width >= 1320; width -= 2) if (fitAt(width)[1]) break;
      if (width === 1920 || width < 1320) throw new Error('Toolbar fit threshold not found');
      const trace = [];
      for (const next of [width + 2, width, width + 2, width]) {
        gridHost.style.width = next + 'px';
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        trace.push(compact()[1]);
      }
      const wide = fitAt(1920);
      const pins = [...widgets[1].toolbar.el.querySelectorAll('.tcw-tf-group [data-tf]')].map(button => button.dataset.tf);
      return { threshold: width, trace, wide, pins };
    });
    assert.deepEqual(trace, [true, true, true, true], `Toolbar flickered near grid width ${threshold}`);
    assert.deepEqual(wide, [false, false]);
    assert.deepEqual(pins, ['1m', '15m', '1h', '4h', '1d', '1w', '1M']);
    await page.locator('.tcw-grid-cell').nth(1).locator('[data-tf="1h"]').click();
    await page.waitForFunction(() => testGrid.getWidget(1).getTimeframe() === '1h');
    assert.equal(await page.evaluate(() => testGrid.getWidget(0).getTimeframe()), '5m');
  } finally { await browser.close(); }
});
