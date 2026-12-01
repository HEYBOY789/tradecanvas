// SPDX-License-Identifier: CC-BY-NC-SA-4.0
// Adapted from Auto Chart Patterns [Trendoscope®], © Trendoscope Pty Ltd.
// https://www.tradingview.com/script/WZ8B1FIW-Auto-Chart-Patterns-Trendoscope/
// https://creativecommons.org/licenses/by-nc-sa/4.0/

export const patternTypes = [
  ['ascendingChannel', 'Kênh tăng', 'channels', 'rising', 'parallel', 'both'],
  ['descendingChannel', 'Kênh giảm', 'channels', 'falling', 'parallel', 'both'],
  ['rangingChannel', 'Kênh ngang', 'channels', 'neutral', 'parallel', 'both'],
  ['risingWedgeExpanding', 'Nêm tăng mở rộng', 'wedges', 'rising', 'expanding', 'down'],
  ['fallingWedgeExpanding', 'Nêm giảm mở rộng', 'wedges', 'falling', 'expanding', 'up'],
  ['divergingTriangle', 'Tam giác mở rộng', 'triangles', 'neutral', 'expanding', 'both'],
  ['ascendingTriangleExpanding', 'Tam giác tăng mở rộng', 'triangles', 'rising', 'expanding', 'up'],
  ['descendingTriangleExpanding', 'Tam giác giảm mở rộng', 'triangles', 'falling', 'expanding', 'down'],
  ['risingWedgeContracting', 'Nêm tăng thu hẹp', 'wedges', 'rising', 'contracting', 'down'],
  ['fallingWedgeContracting', 'Nêm giảm thu hẹp', 'wedges', 'falling', 'contracting', 'up'],
  ['convergingTriangle', 'Tam giác hội tụ', 'triangles', 'neutral', 'contracting', 'both'],
  ['ascendingTriangleContracting', 'Tam giác tăng thu hẹp', 'triangles', 'rising', 'contracting', 'up'],
  ['descendingTriangleContracting', 'Tam giác giảm thu hẹp', 'triangles', 'falling', 'contracting', 'down'],
].map(([id, label, shape, direction, formation, last], color) => ({ id, label, shape, direction, formation, last, color }));

const HISTORY = 5000;
const MAX_VISIBLE_PATTERNS = 80;

export function classifyPattern(upper, lower, width, error, flat) {
  const flatLimit = width * flat;
  const direction = change => Math.abs(change) <= flatLimit ? 0 : Math.sign(change);
  const high = direction(upper), low = direction(lower);
  const slope = Math.max(Math.abs(upper), Math.abs(lower));
  const difference = upper - lower;
  if (!high && !low) return 'rangingChannel';
  if (high === low && Math.abs(difference) <= slope * error) return high > 0 ? 'ascendingChannel' : 'descendingChannel';
  const expansion = difference > 0 ? 'Expanding' : 'Contracting';
  if (high === low) return (high > 0 ? 'risingWedge' : 'fallingWedge') + expansion;
  if (!high || !low) return (high + low > 0 ? 'ascendingTriangle' : 'descendingTriangle') + expansion;
  return difference > 0 ? 'divergingTriangle' : 'convergingTriangle';
}

function priceAt(line, index) {
  return line.first.price + (index - line.first.index) * line.slope;
}

function fitLine(points, start, end) {
  const first = points[0], last = points.at(-1);
  const line = { first, slope: (last.price - first.price) / (last.index - first.index) };
  return {
    left: priceAt(line, start), right: priceAt(line, end),
    error: Math.max(...points.map(point => Math.abs(priceAt(line, point.index) - point.price))),
  };
}

function fitPattern(points, candles, settings) {
  const start = points[0].index, end = points.at(-1).index;
  if (settings.checkBarRatio) {
    const intervals = points.slice(1).map((point, i) => point.index - points[i].index);
    if (Math.min(...intervals) < settings.barRatio * Math.max(...intervals)) return null;
  }
  const upper = fitLine(points.filter(point => point.direction > 0), start, end);
  const lower = fitLine(points.filter(point => point.direction < 0), start, end);
  const left = upper.left - lower.left, right = upper.right - lower.right;
  if (left <= 0 || right <= 0) return null;
  const width = (left + right) / 2, tolerance = width * settings.error;
  if (Math.max(upper.error, lower.error) > tolerance) return null;
  for (let i = start; i <= end; i++) {
    const fraction = (i - start) / (end - start);
    const high = upper.left + fraction * (upper.right - upper.left);
    const low = lower.left + fraction * (lower.right - lower.left);
    const { open, close } = candles[i];
    if (Math.max(open, close) > high + tolerance || Math.min(open, close) < low - tolerance) return null;
  }
  const id = classifyPattern(upper.right - upper.left, lower.right - lower.left, width, settings.error, settings.flat);
  return settings.accepts(id, points.at(-1).direction) ? { id, start, end, upper, lower, points } : null;
}

function newLevel(depth) {
  return { depth, points: [], higher: null, lastPatternEnd: -1 };
}

function windowPivot(bars, index, length, previous) {
  let high = true, low = true;
  const bar = bars[index];
  for (let i = index - length; i <= index + length && (high || low); i++) {
    if (i === index) continue;
    // Select one edge of a plateau, so identical bars do not create pivots.
    high &&= i < index ? bars[i].high < bar.high : bars[i].high <= bar.high;
    low &&= i < index ? bars[i].low > bar.low : bars[i].low >= bar.low;
  }
  if (!high && !low) return null;
  const direction = high && low ? -(previous?.direction ?? -1) : high ? 1 : -1;
  return { index, direction, price: direction > 0 ? bar.high : bar.low };
}

function addPivot(layer, point, emit) {
  const { points } = layer, tail = points.at(-1);
  if (tail?.direction === point.direction) {
    if ((point.price - tail.price) * point.direction <= 0) return;
    points[points.length - 1] = point;
  } else {
    points.push(point);
    if (points.length > layer.depth) points.shift();
  }
  emit(layer, point);
  if (points.length < 6 || layer.depth < 12) return;
  const [older, middle, newer] = [points.at(-6), points.at(-4), points.at(-2)];
  if (middle.direction * (middle.price - older.price) <= 0 ||
      middle.direction * (middle.price - newer.price) < 0) return;
  layer.higher ??= newLevel(Math.floor(layer.depth / 2));
  if (layer.higher.points.at(-1)?.index === middle.index) return;
  addPivot(layer.higher, middle, emit);
}

export function scanChartPatterns(data, settings) {
  const limit = data.length - (settings.repaint ? 0 : 1);
  const start = Math.max(0, limit - HISTORY);
  const layers = settings.zigzags.map(({ length, depth }) => ({ length, layer: newLevel(depth) }));
  const patterns = [], seen = new Set();
  for (let bar = start; bar < limit; bar++) {
    for (const { length, layer } of layers) {
      if (bar < start + length * 2) continue;
      const point = windowPivot(data, bar - length, length, layer.points.at(-1));
      if (!point) continue;
      addPivot(layer, point, (level, pivot) => {
        if (level.points.length < settings.pivots || pivot.index <= level.lastPatternEnd) return;
        const points = level.points.slice(-settings.pivots);
        if (settings.avoidOverlap && patterns.some(pattern => points[0].index <= pattern.end && pivot.index >= pattern.start)) return;
        const pattern = fitPattern(points, data, settings);
        if (!pattern) return;
        const key = pattern.id + ':' + points.map(p => p.index).join(',');
        if (seen.has(key)) return;
        seen.add(key);
        level.lastPatternEnd = pivot.index;
        patterns.push({ ...pattern, confirmedAt: bar });
      });
    }
  }
  return patterns.slice(-Math.min(MAX_VISIBLE_PATTERNS, settings.maxPatterns));
}
