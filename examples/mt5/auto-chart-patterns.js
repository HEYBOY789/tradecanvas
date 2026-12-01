// SPDX-License-Identifier: CC-BY-NC-SA-4.0
// TradeCanvas port of Auto Chart Patterns [Trendoscope®], © Trendoscope Pty Ltd.
// https://www.tradingview.com/script/WZ8B1FIW-Auto-Chart-Patterns-Trendoscope/
// https://creativecommons.org/licenses/by-nc-sa/4.0/
import { inkOn, isPriceSource, PRICE_SOURCES, sourcePrice } from '@tradecanvas/commons';
import { barIndexToX, priceToYMapper } from '@tradecanvas/core';
import { patternTypes, scanChartPatterns } from './auto-chart-patterns-model.js';

export const AUTO_PATTERNS_ID = 'auto-chart-patterns-trendoscope';
const sources = ['open', 'high', 'low', 'close'];
const sizes = { tiny: 9, small: 11, normal: 13, large: 16, huge: 19 };
const dark = ['#fbf46d', '#8dba51', '#4a9ff5', '#ff998c', '#ff9500', '#00ead3', '#a799b7', '#ffd271',
  '#77d970', '#5f81e4', '#eb92be', '#c68b59', '#c89595'];
const light = ['#7d630e', '#476c2d', '#174da6', '#9c4139', '#944500', '#126f68', '#624778', '#77441a',
  '#265e25', '#454682', '#8f3d74', '#784018', '#9c3c3c'];
const byId = new Map(patternTypes.map(type => [type.id, type]));
const zigzagDefaults = [[8, 55], [13, 34], [21, 21], [34, 13]];
const MAX_HISTORY_PATTERNS = 80;
const directions = [['both', 'Cả hai'], ['up', 'Đỉnh'], ['down', 'Đáy']];
const groups = [
  ['channels', 'Kênh giá'], ['wedges', 'Nêm'], ['triangles', 'Tam giác'],
  ['rising', 'Hướng tăng'], ['falling', 'Hướng giảm'], ['neutral', 'Ngang / hai hướng'],
  ['parallel', 'Song song'], ['expanding', 'Mở rộng'], ['contracting', 'Thu hẹp'],
];
const choice = (label, entries) => ({ kind: 'choice', label, options: entries.map(([value, label]) => ({ value, label })) });
const toggle = label => ({ kind: 'boolean', label });
const integer = (label, min, max) => ({ kind: 'int', label, min, max });
const color = label => ({ kind: 'color', label });

const defaults = {};
const inputs = {};
for (const [index, [length, depth]] of zigzagDefaults.entries()) {
  const n = index + 1;
  defaults['useZigzag' + n] = index === 0;
  defaults['length' + n] = length;
  defaults['depth' + n] = depth;
  inputs['useZigzag' + n] = toggle('Bật ZigZag ' + n);
  inputs['length' + n] = integer('Độ dài ZigZag ' + n, 1, 500);
  inputs['depth' + n] = integer('Độ sâu ZigZag ' + n, 5, 500);
}
Object.assign(defaults, {
  pivots: 5, error: 20, flat: 20, lastPivot: 'both', checkBarRatio: true, barRatio: .382,
  avoidOverlap: true, repaint: false,
});
Object.assign(inputs, {
  pivots: choice('Số pivot mỗi mẫu', [[5, '5'], [6, '6']]),
  error: integer('Sai số đường xu hướng (%)', 0, 100),
  flat: integer('Ngưỡng coi là ngang (%)', 0, 30),
  lastPivot: choice('Hướng pivot cuối', [...directions, ['custom', 'Theo từng mẫu']]),
  checkBarRatio: toggle('Kiểm tra khoảng cách giữa các pivot'),
  barRatio: { kind: 'number', label: 'Tỷ lệ khoảng cách tối thiểu', min: 0, max: 1, step: .001 },
  avoidOverlap: toggle('Tránh mẫu chồng nhau'),
  repaint: toggle('Tính cả nến đang chạy (repaint)'),
});
for (const [id, label] of groups) {
  defaults[id] = true;
  inputs[id] = toggle(label);
}
for (const type of patternTypes) {
  defaults[type.id] = true;
  defaults[type.id + 'Pivot'] = type.last;
  inputs[type.id] = toggle(type.label);
  inputs[type.id + 'Pivot'] = choice('Pivot cuối · ' + type.label, directions);
}
Object.assign(defaults, {
  displayTheme: 'auto', lineWidth: 2, showPatternLabel: true, patternLabelSize: 'normal',
  showPivotLabels: true, pivotLabelSize: 'normal', showZigzag: true, zigzagColor: '#2962ff',
  keepHistory: false, maxPatterns: 20, customColors: false,
});
Object.assign(inputs, {
  displayTheme: choice('Bảng màu', [['auto', 'Theo chart'], ['dark', 'Chart tối'], ['light', 'Chart sáng']]),
  lineWidth: integer('Độ dày đường xu hướng', 1, 6),
  showPatternLabel: toggle('Hiện tên mẫu'),
  patternLabelSize: { kind: 'choice', label: 'Cỡ tên mẫu', options: Object.keys(sizes) },
  showPivotLabels: toggle('Đánh số pivot'),
  pivotLabelSize: { kind: 'choice', label: 'Cỡ số pivot', options: Object.keys(sizes) },
  showZigzag: toggle('Hiện ZigZag trong mẫu'),
  zigzagColor: color('Màu ZigZag'),
  keepHistory: toggle('Giữ thêm mẫu cũ (tối đa 80)'),
  maxPatterns: integer('Số mẫu gần nhất', 1, MAX_HISTORY_PATTERNS),
  customColors: toggle('Bật màu riêng cho từng mẫu'),
});
for (const type of patternTypes) {
  defaults[type.id + 'Color'] = dark[type.color];
  inputs[type.id + 'Color'] = color('Màu · ' + type.label);
}
for (const [field, label] of [['open', 'Mở'], ['high', 'Cao'], ['low', 'Thấp'], ['close', 'Đóng']]) {
  defaults[field + 'Source'] = field;
  inputs[field + 'Source'] = { kind: 'choice', label: 'Nguồn giá ' + label, options: PRICE_SOURCES };
}

function calculate(data, config) {
  const s = { ...defaults, ...config.params };
  const zigzags = zigzagDefaults.flatMap((_, i) => s['useZigzag' + (i + 1)]
    ? [{ length: Math.max(1, Math.round(s['length' + (i + 1)])), depth: s['depth' + (i + 1)] }] : []);
  const input = sources.some(field => s[field + 'Source'] !== field)
    ? data.map(bar => Object.fromEntries(sources.map(field => {
      const source = s[field + 'Source'];
      return [field, sourcePrice(bar, isPriceSource(source) ? source : field)];
    }))) : data;
  const patterns = scanChartPatterns(input, {
    zigzags, pivots: Number(s.pivots), error: s.error / 100, flat: s.flat / 100,
    checkBarRatio: s.checkBarRatio, barRatio: s.barRatio, avoidOverlap: s.avoidOverlap,
    repaint: s.repaint, maxPatterns: s.keepHistory ? MAX_HISTORY_PATTERNS : s.maxPatterns,
    accepts(id, pivotDirection) {
      const type = byId.get(id);
      const direction = s.lastPivot === 'custom' ? s[id + 'Pivot'] : s.lastPivot;
      return s[id] && s[type.shape] && s[type.direction] && s[type.formation]
        && (direction === 'both' || (direction === 'up') === (pivotDirection > 0));
    },
  });
  const series = Array(data.length).fill(null), values = new Map();
  const events = new Set(patterns.map(pattern => pattern.confirmedAt + 1));
  // The alert event is available on the first bar after confirmation.
  for (let i = Math.max(0, data.length - 5001); i < data.length; i++) {
    const value = { patternDetected: events.has(i) ? 1 : 0 };
    series[i] = value;
    values.set(data[i].time, value);
  }
  return { values, series, meta: { patterns, s, lastTime: data.at(-1)?.time } };
}

function path(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (const [x, y] of points.slice(1)) ctx.lineTo(x, y);
  ctx.stroke();
}

function label(ctx, text, x, y, size, color, theme) {
  ctx.font = `600 ${size}px ${theme.font.family}`;
  ctx.strokeStyle = theme.background;
  ctx.lineWidth = 3;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export const autoChartPatterns = {
  descriptor: {
    id: AUTO_PATTERNS_ID, name: 'Auto Chart Patterns [Trendoscope]', shortName: 'ACP · Trendoscope',
    placement: 'overlay', category: 'patterns', defaultConfig: defaults, inputs, plots: [], readsExchangeTimeZone: false,
  },
  calculate,
  update(data, config, previous, from) {
    const { meta, series } = previous;
    if (!meta.s.repaint && data.length === series.length && from >= data.length - 1
        && data.at(-1)?.time === meta.lastTime) return previous;
    return calculate(data, config);
  },
  render(ctx, { meta }, viewport, style, { theme }) {
    const { patterns, s } = meta;
    const { chartRect: rect, visibleRange } = viewport;
    const darkChart = s.displayTheme === 'auto' ? inkOn(theme.background, '#fff', '#000') === '#fff' : s.displayTheme === 'dark';
    const palette = darkChart ? dark : light;
    const x = index => barIndexToX(index, viewport);
    const y = priceToYMapper(viewport);
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    ctx.globalAlpha = style.opacity;
    ctx.lineJoin = 'round';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const pattern of patterns) {
      if (pattern.end < visibleRange.from || pattern.start > visibleRange.to) continue;
      const type = byId.get(pattern.id);
      const tint = s.customColors ? s[type.id + 'Color'] : palette[type.color];
      const left = x(pattern.start), right = x(pattern.end);
      ctx.strokeStyle = tint;
      ctx.lineWidth = s.lineWidth;
      for (const line of [pattern.upper, pattern.lower]) path(ctx, [[left, y(line.left)], [right, y(line.right)]]);
      if (s.showZigzag) {
        ctx.strokeStyle = s.zigzagColor;
        ctx.lineWidth = 1;
        path(ctx, pattern.points.map(point => [x(point.index), y(point.price)]));
      }
      if (s.showPivotLabels) pattern.points.forEach((point, index) => {
        const size = sizes[s.pivotLabelSize];
        label(ctx, String(index + 1), x(point.index), y(point.price) - point.direction * (size / 2 + 4), size, tint, theme);
      });
      if (s.showPatternLabel) {
        const size = sizes[s.patternLabelSize];
        label(ctx, type.label, (left + right) / 2, y((pattern.upper.left + pattern.upper.right) / 2) - size - 5, size, tint, theme);
      }
    }
    ctx.restore();
  },
};

export function autoPatternAlertItems(widget, { indicatorId, instanceId }) {
  if (indicatorId !== AUTO_PATTERNS_ID || !widget) return [];
  const chart = widget.getChart();
  if (!chart.getFeatures().alerts) return [];
  const channel = instanceId + ':patternDetected', title = 'Mẫu giá mới';
  const exists = chart.getAlerts().find(alert => alert.channel === channel && alert.label === title);
  return [{ label: 'Cảnh báo mẫu giá mới (một lần)', icon: 'bell', checked: Boolean(exists && !exists.triggered), onSelect() {
    if (exists) chart.removeAlert(exists.id);
    if (!exists || exists.triggered) chart.addAlert(.5, 'greaterThan', title, channel, title);
  } }];
}
