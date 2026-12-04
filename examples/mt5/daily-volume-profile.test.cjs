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

test('selected dates use the chart cutoff and allow ranges older than loaded candles', async () => {
  const { selectedDailyRanges } = await model;
  const dates = { dayStart: '09:07', fromDate: '2026-11-05', toDate: '2026-11-06' };
  const bars = [bar('06T02:05', 95, 107, 101), bar('06T02:10', 97, 110, 102), bar('07T02:10', 98, 111, 106)];
  const [first, second] = selectedDailyRanges(bars, '5m', 420, dates, at('07T12:00'));
  assert.deepEqual(first, { from: at('05T02:07'), to: at('06T02:07'), first: 0, last: 0 });
  assert.deepEqual(second, { from: at('06T02:07'), to: at('07T02:07'), first: 0, last: 1 });
  assert.deepEqual(selectedDailyRanges([], '5m', 420, { ...dates, toDate: '' }, at('07T12:00')), [
    { from: first.from, to: first.to, first: -1, last: -1 },
  ]);
  assert.deepEqual(selectedDailyRanges(bars, '5m', 420, { ...dates, toDate: '2026-11-04' }, at('07T12:00')), []);
  assert.deepEqual(selectedDailyRanges(bars, '5m', 420, { ...dates, fromDate: '2026-11-31' }, at('07T12:00')), []);
});

test('a 23:00 rollover starts at the evening before the selected date', async () => {
  const { selectedDailyRanges } = await model;
  const params = { fromDate: '2026-11-18', toDate: '2026-11-19', dayStart: '23:00' };
  const range = selectedDailyRanges([], '5m', 'UTC', params, at('22T12:00'));
  assert.deepEqual(range.map(({ from, to }) => [from, to]), [
    [at('17T23:00'), at('18T23:00')], [at('18T23:00'), at('19T23:00')],
  ]);
  assert.deepEqual(selectedDailyRanges([], '5m', 420, { ...params, toDate: '' }, at('22T12:00')), [
    { from: at('17T16:00'), to: at('18T16:00'), first: -1, last: -1 },
  ]);
});

test('recent and selected days can be shown together without duplicating overlapping profiles', async () => {
  const { displayedDailyRanges } = await model;
  const bars = [bar('06T02:05', 95, 107, 101), bar('07T02:10', 97, 110, 102), bar('08T02:10', 98, 111, 106)];
  const params = { dayStart: '09:07', dayCount: 2, fromDate: '2026-11-05', toDate: '2026-11-07' };
  const ranges = daySelection => displayedDailyRanges(bars, { frame: '5m', zone: 420 },
    { ...params, daySelection }, at('08T12:00')).map(day => day.from);
  assert.deepEqual(ranges('both'), [at('05T02:07'), at('06T02:07'), at('07T02:07'), at('08T02:07')]);
  assert.deepEqual(ranges('recent'), [at('07T02:07'), at('08T02:07')]);
  assert.deepEqual(ranges('dates'), [at('05T02:07'), at('06T02:07'), at('07T02:07')]);
  assert.deepEqual(ranges('none'), []);
});

test('hide only the current day high and low at the configured cutoff', async t => {
  const { renderDayProfiles } = await model;
  const bars = [bar('05T23:00', 99, 111, 101), bar('06T00:00', 102, 109, 106),
    bar('06T23:00', 96, 115, 107), bar('07T00:00', 97, 114, 108)];
  const profiles = [
    { from: at('05T23:00'), to: at('06T23:00'), first: 0, last: 1, profile: { high: 111, low: 99, pocPrice: 102 }, stops: {} },
    { from: at('06T23:00'), to: at('07T23:00'), first: 2, last: 3, profile: { high: 115, low: 96, pocPrice: 106 }, stops: {} },
  ];
  const viewport = { chartRect: { x: 0, y: 0, width: 360, height: 340 }, priceRange: { min: 91, max: 118 },
    barWidth: 78, barSpacing: 12, offset: 0 };
  const style = { lineWidths: [1] };
  const options = { theme: { font: { family: 'Arial' }, background: '#1f1f1f' } };
  const clock = t.mock.method(Date, 'now', () => at('07T12:00'));
  const chart = { formatPrice: String, isReplayActive: () => false };
  const strokes = [], labels = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, moveTo() {}, lineTo() {},
    setLineDash() {}, strokeText() {}, measureText(text) { return { width: text.length * 5 }; },
    stroke() { strokes.push(this.strokeStyle); },
    fillText(text) { labels.push(text); },
  };
  const settings = { showLabels: true, dhShow: true, dlShow: true, pocShow: true,
    dhColor: 'high', dlColor: 'low', pocColor: 'poc', showCurrentDayHighLow: false };
  const result = { meta: { data: bars, frame: '1h', profiles, settings } };
  renderDayProfiles(ctx, result, viewport, style, options, chart);
  assert.deepEqual(strokes, ['poc', 'high', 'low', 'poc']);
  assert.ok(labels.includes('DH 111') && labels.includes('DL 99') && labels.includes('POC 106'));
  assert.ok(!labels.includes('DH 115') && !labels.includes('DL 96'));

  // A closed market may still be showing yesterday's newest candle.
  clock.mock.mockImplementation(() => at('07T23:00'));
  strokes.length = 0;
  renderDayProfiles(ctx, result, viewport, style, options, chart);
  assert.deepEqual(strokes, ['poc', 'high', 'low', 'poc', 'high', 'low']);
});
