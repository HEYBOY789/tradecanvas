import { inkOn } from '@tradecanvas/commons';
import { getIntParam, getNumberParam, renderPlots } from '@tradecanvas/core';
import { buildVolumeProfile, candleEnd, groupLowerBars, profileLowerPlan } from './fixed-range-profile-model.js';

const ID = 'volume-profile-bands';
const defaults = {
  period: 100, rows: 40, valueArea: 70, source: 'auto',
  vahWidth: 0, pocWidth: 0, valWidth: 0,
  showFill: true, fillColor: '#7296d4',
};
const dark = ['#62cdea', '#ffc575', '#c6a6fb'];
const light = ['#087b9a', '#9b5309', '#7854ad'];
const plots = [
  { key: 'vah', title: 'VAH', color: 0 },
  { key: 'poc', title: 'POC', color: 1 },
  { key: 'val', title: 'VAL', color: 2 },
];
const widthInput = level => ({ kind: 'number', label: `Độ dày ${level} (px, 0 = theo Kiểu)`, min: 0, max: 8, step: .5 });

function recalculate(data, config, output, from, source) {
  const period = Math.min(500, getIntParam(config, 'period', defaults.period, 2));
  const rowSize = Math.min(150, getIntParam(config, 'rows', defaults.rows, 2));
  const valueArea = Math.min(100, Math.max(1, getNumberParam(config, 'valueArea', defaults.valueArea)));
  const { values, series, meta } = output;
  const lowerByBar = new Map();
  if (config.params.source !== 'chart' && source?.lowerBars) {
    for (let i = Math.max(0, from - period + 1); i < data.length - 1; i++) {
      const bar = data[i];
      const entry = source.lowerBars.get(bar.time);
      if (entry?.bars && entry.volume === bar.volume) lowerByBar.set(bar.time, entry.bars);
    }
  }
  const minTick = source?.minTick ?? null;
  for (let i = from; i < meta.times.length; i++) values.delete(meta.times[i]);
  meta.times.length = series.length = data.length;
  for (let i = from; i < data.length; i++) {
    const time = meta.times[i] = data[i].time;
    const start = i - period + 1;
    const profile = start < 0 ? null
      : buildVolumeProfile(data.slice(start, i + 1), lowerByBar, minTick, { rowSize, valueArea });
    const point = profile ? { vah: profile.vah, poc: profile.pocPrice, val: profile.val } : null;
    series[i] = point;
    if (point) values.set(time, point);
  }
  meta.widths = plots.map(({ key }) => Math.min(8, Math.max(0, getNumberParam(config, key + 'Width', 0))));
  const color = config.params.fillColor;
  meta.fillColor = /^#[0-9a-f]{6}$/i.test(color) ? color : defaults.fillColor;
  meta.showFill = config.params.showFill !== false;
  return output;
}

const descriptor = {
  id: ID, name: 'Dải Volume Profile (VAH / POC / VAL)', shortName: 'Volume Profile Bands',
  placement: 'overlay', category: 'volume', readsExchangeTimeZone: false,
  defaultConfig: defaults,
  defaultStyle: theme => ({ colors: inkOn(theme.background, '#fff', '#000') === '#fff' ? dark : light, lineWidths: [1.5] }),
  inputs: {
    period: { kind: 'int', label: 'Số nến tính Volume Profile', min: 2, max: 500 },
    rows: { kind: 'int', label: 'Số hàng giá', min: 2, max: 150 },
    valueArea: { kind: 'number', label: 'Tỷ lệ Value Area (%)', min: 1, max: 100, step: 1 },
    source: { kind: 'choice', label: 'Khung tính', options: [
      { value: 'auto', label: 'Tự động dùng khung nhỏ hơn' }, { value: 'chart', label: 'Khung biểu đồ' },
    ] },
    vahWidth: widthInput('VAH'),
    pocWidth: widthInput('POC'),
    valWidth: widthInput('VAL'),
    showFill: { kind: 'boolean', label: 'Hiện nền giữa VAH và VAL' },
    fillColor: { kind: 'color', label: 'Màu nền' },
  },
  plots,
};

function render(ctx, output, viewport, style) {
  const { widths, fillColor, showFill } = output.meta;
  const lineWidths = widths.map((width, i) => width || style.lineWidths[i] || style.lineWidths[0]);
  const fills = showFill ? [{ between: ['vah', 'val'], color: 3, opacity: .07 }] : [];
  const colors = [0, 1, 2].map(i => style.colors[i] ?? style.colors[0]).concat(fillColor);
  renderPlots(ctx, output, viewport, { ...style, colors, lineWidths }, plots, fills);
}

export function createVolumeProfileBands(readSource) {
  return {
    descriptor, render,
    calculate(data, config) {
      return recalculate(data, config, { values: new Map(), series: [], meta: { times: [] } }, 0, readSource?.());
    },
    update(data, config, output, from) {
      if (from > output.series.length || from > data.length) return null;
      return recalculate(data, config, output, from, readSource?.());
    },
  };
}

export function installVolumeProfileBands(widget, config, load) {
  const chart = widget.getChart();
  let state, timer, disposed = false;
  const autoInstances = () => chart.getActiveIndicators().filter(item =>
    item.id === ID && item.visible && item.params.source !== 'chart');
  function context() {
    const symbol = widget.getSymbol();
    const resolved = chart.getSymbolInfo();
    const info = resolved?.symbol?.toUpperCase() === symbol.toUpperCase() ? resolved : {};
    const broker = info.exchange || config.server;
    const frame = widget.getTimeframe();
    const minTick = info.minTick > 0 ? info.minTick : 10 ** -(info.pricePrecision ?? 2);
    return { symbol: info.symbol || symbol, broker, frame, minTick, key: JSON.stringify([symbol, broker, frame]) };
  }
  chart.registerIndicator(createVolumeProfileBands(() => {
    const { key, minTick } = context();
    return { minTick, lowerBars: state?.key === key && !chart.isReplayActive() ? state.lowerBars : null };
  }));

  function schedule(delay = 0) {
    if (disposed) return;
    clearTimeout(timer);
    timer = setTimeout(hydrate, delay);
  }

  async function hydrate() {
    const { symbol, broker, frame, key } = context();
    if (state?.key !== key) {
      state?.controller?.abort();
      state = { key, lowerBars: new Map(), controller: null, retryAt: 0 };
    }
    const current = state;
    if (chart.isReplayActive() || !autoInstances().length) {
      current.controller?.abort();
      return;
    }
    if (current.controller) return;
    const { retryAt, lowerBars } = current;
    if (retryAt > Date.now()) { schedule(retryAt - Date.now()); return; }
    const plan = profileLowerPlan(frame, defaults.period, config.frames);
    if (!plan) return;
    const bars = chart.getData();
    const needsData = bar => lowerBars.get(bar.time)?.volume !== bar.volume;
    const last = bars.findLastIndex((bar, i) => i < bars.length - 1 && needsData(bar));
    if (last < 0) return;
    // Read the newest missing closed candles first. Each request respects the
    // server's cap, even for a range that spans a market closure.
    const to = Math.min(candleEnd(bars[last].time, frame), bars[last + 1].time);
    let first = last;
    while (first > 0 && bars[first - 1].time >= to - plan.maxSpan && needsData(bars[first - 1])) first--;
    const range = bars.slice(first, last + 1);
    const query = new URLSearchParams({ symbol, frame: plan.frame, from: range[0].time, to });
    const controller = current.controller = new AbortController();
    try {
      const result = await load('/api/profile-bars?' + query, controller.signal);
      if (controller.signal.aborted || context().key !== key || chart.isReplayActive()) return;
      if (result.server !== broker) throw new Error('Volume Profile broker changed');
      const grouped = groupLowerBars(range, result.bars, frame);
      let changed = false;
      for (const bar of range) {
        const samples = grouped.get(bar.time);
        changed ||= Boolean(samples || lowerBars.get(bar.time)?.bars);
        lowerBars.set(bar.time, { volume: bar.volume, bars: samples });
      }
      if (changed) for (const item of autoInstances()) chart.updateIndicator(item.instanceId, {});
    } catch {
      if (!controller.signal.aborted) current.retryAt = Date.now() + 30_000;
    } finally {
      current.controller = null;
      if (state === current) schedule(Math.max(0, current.retryAt - Date.now()));
    }
  }

  const events = ['indicatorAdd', 'indicatorRemove', 'indicatorChange', 'dataUpdate', 'historyLoad',
    'symbolChange', 'symbolInfoChange', 'timeframeChange', 'replayState'];
  const changed = () => schedule();
  for (const event of events) chart.on(event, changed);
  return () => {
    disposed = true;
    clearTimeout(timer);
    state?.controller?.abort();
    for (const event of events) chart.off(event, changed);
  };
}
