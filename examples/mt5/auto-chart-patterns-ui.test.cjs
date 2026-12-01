const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { mockMarket } = require('./market-fixture.cjs');

const name = 'Auto Chart Patterns [Trendoscope]';
const id = 'auto-chart-patterns-trendoscope';

test('ACP restores its inputs, labels a confirmed pattern, and alerts after confirmation', async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 940 } });
    await mockMarket(page);
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      window.patternLabels = [];
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        if (text === 'Kênh tăng') patternLabels.push(text);
        return fillText.call(this, text, ...args);
      };
    });
    await page.route('**/app.js', async route => {
      const response = await route.fetch();
      const marker = 'installGridLayoutPersistence(grid);';
      const body = (await response.text()).replace(marker, marker + ' window.testGrid = grid; window.testReady = layoutOperations;');
      await route.fulfill({ response, body });
    });
    await page.goto(process.env.TRADECANVAS_URL);
    await page.waitForFunction(() => window.testReady && testGrid.getWidget(0).getChart().getData().length > 100);
    await page.evaluate(() => testReady.ready());
    await page.getByRole('button', { name: 'Chỉ báo', exact: true }).click();
    await page.getByRole('searchbox').fill('Auto Chart Patterns');
    await page.getByText(name, { exact: true }).click();
    await page.keyboard.press('Escape');
    const row = page.locator(`.tcw-ind-legend-row[data-instance*="${id}"]`);
    await row.locator('.tcw-ind-legend-name').click();
    const settings = page.getByRole('dialog', { name });
    const length = settings.locator('label').filter({ has: page.getByText('Độ dài ZigZag 1', { exact: true }) }).locator('input');
    assert.equal(await length.inputValue(), '8');
    await length.fill('1');
    await settings.locator('[data-act="ok"]').click();
    await row.hover();
    await row.locator('[data-act="more"]').click();
    await page.getByRole('menuitemcheckbox', { name: 'Cảnh báo mẫu giá mới (một lần)' }).click();
    const saved = await page.evaluate(() => testGrid.getLayoutSession().saveAs('ACP check'));
    await page.reload();
    await page.waitForFunction(layoutId => window.testGrid?.getLayoutSession().current()?.id === layoutId, saved.id);
    const scan = await page.evaluate(id => {
      const chart = testGrid.getWidget(0).getChart();
      const entry = chart.getActiveIndicators().find(item => item.id === id);
      const fired = [];
      chart.on('alertTriggered', ({ payload }) => fired.push(payload.message));
      const bars = [100, 109, 102, 111, 104, 113, 106, 109].map((price, i) => ({
        time: Date.UTC(2026, 10, 20) + i * 300000, open: price, high: price + .25, low: price - .25, close: price, volume: 1,
      }));
      chart.setData(bars.slice(0, 2));
      chart.updateLastBar(bars[1]);
      for (const bar of bars.slice(2, 7)) chart.appendBar(bar);
      const before = [...fired];
      chart.appendBar(bars[7]);
      chart.fitContent();
      const output = chart.getIndicatorOutput(entry.instanceId);
      return { length: entry.params.length1, before, fired, patterns: output.meta.patterns.map(pattern => pattern.id) };
    }, id);
    assert.deepEqual(scan, { length: 1, before: [], fired: ['Mẫu giá mới'], patterns: ['ascendingChannel'] });
    await page.waitForFunction(() => patternLabels.length > 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
