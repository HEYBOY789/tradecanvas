const assert = require('node:assert/strict');
const { test } = require('node:test');
const model = import('./auto-chart-patterns-model.js');

test('classifies the 13 channel, wedge and triangle geometries', async () => {
  const { classifyPattern } = await model;
  for (const [upper, lower, id] of [
    [4, 4, 'ascendingChannel'], [-4, -4, 'descendingChannel'], [0, 0, 'rangingChannel'],
    [8, 4, 'risingWedgeExpanding'], [-4, -8, 'fallingWedgeExpanding'], [4, -4, 'divergingTriangle'],
    [4, 0, 'ascendingTriangleExpanding'], [0, -4, 'descendingTriangleExpanding'],
    [4, 8, 'risingWedgeContracting'], [-8, -4, 'fallingWedgeContracting'], [-4, 4, 'convergingTriangle'],
    [0, 4, 'ascendingTriangleContracting'], [-4, 0, 'descendingTriangleContracting'],
  ]) assert.equal(classifyPattern(upper, lower, 15, 0.2, 0.1), id);
});

test('scans confirmed pivots, filters patterns and excludes the forming candle by default', async () => {
  const { scanChartPatterns } = await model;
  const prices = [100, 109, 102, 111, 104, 113, 106, 109, 110];
  const bars = prices.map((price, i) => ({ time: i, open: price, high: price + .25, low: price - .25, close: price }));
  const settings = { zigzags: [{ length: 1, depth: 55 }], pivots: 5, error: .2, flat: .2, checkBarRatio: true, barRatio: .382,
    avoidOverlap: true, accepts: () => true, maxPatterns: 20 };
  assert.deepEqual(scanChartPatterns(bars.slice(0, 7), settings), []);
  const patterns = scanChartPatterns(bars, settings);
  assert.equal(patterns[0].id, 'ascendingChannel');
  assert.equal(patterns[0].confirmedAt, 6);
  assert.deepEqual(scanChartPatterns(bars, { ...settings, accepts: () => false }), []);
  assert.equal(scanChartPatterns(bars.slice(0, 7), { ...settings, repaint: true }).length, 1);
  assert.deepEqual(scanChartPatterns(bars.slice(0, 8), settings), patterns);
});
