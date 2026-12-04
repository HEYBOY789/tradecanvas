import { inkOn } from '@tradecanvas/commons';
import { getIntParam, getNumberParam, renderPlots } from '@tradecanvas/core';
import { buildVolumeProfile } from './fixed-range-profile-model.js';

const defaults = {
  period: 100, rows: 40, valueArea: 70,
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
const noLowerBars = new Map();

const widthInput = level => ({ kind: 'number', label: `Độ dày ${level} (px, 0 = theo Kiểu)`, min: 0, max: 8, step: .5 });

function recalculate(data, config, output, from) {
  const period = Math.min(500, getIntParam(config, 'period', defaults.period, 2));
  const rowSize = Math.min(150, getIntParam(config, 'rows', defaults.rows, 2));
  const valueArea = Math.min(100, Math.max(1, getNumberParam(config, 'valueArea', defaults.valueArea)));
  const { values, series, meta } = output;
  for (let i = from; i < meta.times.length; i++) values.delete(meta.times[i]);
  meta.times.length = series.length = data.length;
  for (let i = from; i < data.length; i++) {
    const time = meta.times[i] = data[i].time;
    const start = i - period + 1;
    const profile = start < 0 ? null
      : buildVolumeProfile(data.slice(start, i + 1), noLowerBars, null, { rowSize, valueArea });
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

export const volumeProfileBands = {
  descriptor: {
    id: 'volume-profile-bands', name: 'Dải Volume Profile (VAH / POC / VAL)', shortName: 'Volume Profile Bands',
    placement: 'overlay', category: 'volume', readsExchangeTimeZone: false,
    defaultConfig: defaults,
    defaultStyle: theme => ({ colors: inkOn(theme.background, '#fff', '#000') === '#fff' ? dark : light, lineWidths: [1.5] }),
    inputs: {
      period: { kind: 'int', label: 'Số nến tính Volume Profile', min: 2, max: 500 },
      rows: { kind: 'int', label: 'Số hàng giá', min: 2, max: 150 },
      valueArea: { kind: 'number', label: 'Tỷ lệ Value Area (%)', min: 1, max: 100, step: 1 },
      vahWidth: widthInput('VAH'),
      pocWidth: widthInput('POC'),
      valWidth: widthInput('VAL'),
      showFill: { kind: 'boolean', label: 'Hiện nền giữa VAH và VAL' },
      fillColor: { kind: 'color', label: 'Màu nền' },
    },
    plots,
  },
  calculate(data, config) {
    return recalculate(data, config, { values: new Map(), series: [], meta: { times: [] } }, 0);
  },
  update(data, config, output, from) {
    if (from > output.series.length || from > data.length) return null;
    return recalculate(data, config, output, from);
  },
  render(ctx, output, viewport, style) {
    const { widths, fillColor, showFill } = output.meta;
    const lineWidths = widths.map((width, i) => width || style.lineWidths[i] || style.lineWidths[0]);
    const fills = showFill ? [{ between: ['vah', 'val'], color: 3, opacity: .07 }] : [];
    const colors = [0, 1, 2].map(i => style.colors[i] ?? style.colors[0]).concat(fillColor);
    renderPlots(ctx, output, viewport, { ...style, colors, lineWidths }, plots, fills);
  },
};
