const assert = require('node:assert/strict');
const { test } = require('node:test');
const model = import('./daily-volume-profile.js');
const at = time => Date.parse(`2026-11-${time}Z`);
const bar = (time, low, high, close, volume = 10) => ({ time: at(time), low, high, open: close, close, volume });

test('a custom day boundary splits an intraday candle and respects the chart timezone', async () => {
  const { dailyRanges, buildDay } = await model;
  const coarse = [bar('05T15:00', 90, 120, 100), bar('05T15:15', 200, 220, 212)];
  const ranges = dailyRanges(coarse, '15m', 420, '22:07', 5);
  assert.equal(ranges.length, 2);
  assert.equal(ranges[0].to, at('05T15:07'));
  assert.equal(ranges[1].from, at('05T15:07'));
  const finer = [bar('05T15:06', 90, 99, 95, 20), bar('05T15:07', 102, 109, 105, 30),
    bar('05T15:08', 101, 110, 106, 25)];
  const first = buildDay(coarse, ranges[0], finer, '15m', 1, { rowSize: 10, valueArea: 70 });
  const second = buildDay(coarse, ranges[1], finer, '15m', 1, { rowSize: 10, valueArea: 70 });
  assert.deepEqual([first.profile.low, first.profile.high, second.profile.low, second.profile.high], [90, 99, 101, 110]);
});

test('extension modes distinguish wick touches, closing crosses, and an open candle', async () => {
  const { extensionIndex } = await model;
  const bars = [bar('05T00:00', 98, 103, 99), bar('06T00:00', 97, 101, 98),
    bar('06T00:05', 98, 99, 99), bar('06T00:10', 99, 103, 102)];
  assert.equal(extensionIndex(bars, 0, 100, 'none'), 0);
  assert.equal(extensionIndex(bars, 0, 100, 'touch'), 1);
  assert.equal(extensionIndex(bars, 0, 100, 'cross'), -1);
  bars.push(bar('06T00:15', 100, 105, 101));
  assert.equal(extensionIndex(bars, 0, 100, 'cross'), 3);
  assert.equal(extensionIndex(bars, 0, 100, 'last'), 4);
});

test('empty calendar days do not use up the history count', async () => {
  const { dailyRanges } = await model;
  const bars = [bar('05T16:00', 98, 103, 99), bar('06T16:00', 97, 101, 98), bar('09T16:00', 98, 105, 104)];
  const recent = dailyRanges(bars, '15m', 0, '23:00', 2);
  assert.deepEqual(recent.map(day => [day.from, day.first, day.last]), [
    [at('05T23:00'), 1, 1], [at('08T23:00'), 2, 2],
  ]);
});
