const assert = require('node:assert/strict');
const { test } = require('node:test');
const plugin = import('./volume-profile-bands.js').then(({ createVolumeProfileBands }) => createVolumeProfileBands());

const bar = (time, low, high, volume) => ({ time, low, high, open: low, close: high, volume });
const bars = [bar(1, 100, 100, 10), bar(2, 100, 104, 40), bar(3, 102.5, 102.5, 25), bar(4, 100, 100, 100)];
const config = { params: { period: 3, rows: 4, valueArea: 75 } };

test('calculates the three levels from the trailing window at each candle', async () => {
  const volumeProfileBands = await plugin;
  const result = volumeProfileBands.calculate(bars, config);
  assert.deepEqual(result.series, [null, null, { vah: 104, poc: 102.5, val: 101 }, { vah: 102, poc: 100.5, val: 100 }]);
  assert.deepEqual([...result.values], [[3, result.series[2]], [4, result.series[3]]]);
  assert.deepEqual(volumeProfileBands.calculate(bars.slice(0, 3), config).series, result.series.slice(0, 3));
});

test('revising the live bar and appending a new one agrees with a full calculation', async () => {
  const volumeProfileBands = await plugin;
  const revised = [...bars.slice(0, 3), bar(4, 103.5, 103.5, 100)];
  const before = volumeProfileBands.calculate(bars, config);
  const closed = before.series[2];
  const updated = volumeProfileBands.update(revised, config, before, 3);
  assert.equal(updated.series[2], closed);
  assert.deepEqual(updated, volumeProfileBands.calculate(revised, config));
  const next = [...revised, bar(5, 100, 103, 20)];
  assert.deepEqual(volumeProfileBands.update(next, config, updated, 4), volumeProfileBands.calculate(next, config));
  assert.deepEqual(volumeProfileBands.calculate(bars.map(point => ({ ...point, volume: 0 })), config).series, Array(4).fill(null));
  const flat = bars.map(point => bar(point.time, 100, 100, point.volume));
  assert.deepEqual(volumeProfileBands.calculate(flat, config).series[3], { vah: 100, poc: 100, val: 100 });
});

test('renders separate line widths and colors with an optional translucent fill', async () => {
  const volumeProfileBands = await plugin;
  const strokes = [], fills = [];
  const ctx = {
    globalAlpha: 1, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, setLineDash() {},
    stroke() { strokes.push([this.strokeStyle, this.lineWidth]); },
    fill() { fills.push(this.fillStyle); },
  };
  const viewport = { barWidth: 6, barSpacing: 2, offset: 0, visibleRange: { from: 0, to: 3 },
    chartRect: { x: 0, y: 0, width: 32, height: 120 }, priceRange: { min: 98, max: 105 } };
  const style = { ...volumeProfileBands.descriptor.defaultStyle({ background: '#1f1f1f' }), opacity: 1 };
  const params = { ...config.params, vahWidth: 2, pocWidth: 3, valWidth: 4, fillColor: '#225588' };
  volumeProfileBands.render(ctx, volumeProfileBands.calculate(bars, { params }), viewport, style);
  assert.deepEqual(strokes, [['#62cdea', 2], ['#ffc575', 3], ['#c6a6fb', 4]]);
  assert.deepEqual(fills, ['rgba(34, 85, 136, 0.07)']);
  fills.length = 0;
  volumeProfileBands.render(ctx, volumeProfileBands.calculate(bars, { params: { ...params, showFill: false } }), viewport, style);
  assert.deepEqual(fills, []);
});

test('Auto uses matching closed lower candles with the same price rows as Fixed Range', async () => {
  const { createVolumeProfileBands } = await import('./volume-profile-bands.js');
  const { buildVolumeProfile } = await import('./fixed-range-profile-model.js');
  const lowerBars = new Map([
    [2, { volume: 40, bars: [bar(2, 103.5, 103.5, 40)] }],
    [3, { volume: 24, bars: [bar(3, 100, 100, 24)] }],
    [4, { volume: 100, bars: [bar(4, 104, 104, 100)] }],
  ]);
  const minTick = .5;
  const plugin = createVolumeProfileBands(() => ({ lowerBars, minTick }));
  const used = new Map([[2, lowerBars.get(2).bars]]);
  const result = plugin.calculate(bars, config);
  for (let i = 2; i < bars.length; i++) {
    const expected = buildVolumeProfile(bars.slice(i - 2, i + 1), used, minTick, { rowSize: 4, valueArea: 75 });
    assert.deepEqual(result.series[i], { vah: expected.vah, poc: expected.pocPrice, val: expected.val });
  }
  const coarse = plugin.calculate(bars, { params: { ...config.params, source: 'chart' } });
  assert.notEqual(result.series[2].poc, coarse.series[2].poc);
});
