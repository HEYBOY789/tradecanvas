import { timeParts, timeframeToMs, wallToUtc, withAlpha } from '@tradecanvas/commons';
import { barIndexToX, getIntParam, priceToYMapper } from '@tradecanvas/core';
import { buildVolumeProfile } from './fixed-range-profile-model.js';
import { renderProfileHistogram } from './fixed-range-profile.js';

const ID = 'daily-volume-profile';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CLOCK_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const empty = new Map();
const levels = [
  ['poc', 'POC', 'pocPrice', '#f2a93b', true],
  ['vah', 'VAH', 'vah', '#4aae8a', true],
  ['val', 'VAL', 'val', '#d68b9a', true],
  ['dh', 'DH', 'high', '#80a9e9', false],
  ['dl', 'DL', 'low', '#b6a0e0', false],
];
const choice = (label, values) => ({ kind: 'choice', label, options: values.map(([value, label]) => ({ value, label })) });
const boolean = label => ({ kind: 'boolean', label });
const integer = (label, min, max) => ({ kind: 'int', label, min, max });
const color = label => ({ kind: 'color', label });
const defaults = {
  dayStart: '00:00', daySelection: 'recent', dayCount: 10, fromDate: '', toDate: '', rowSize: 40, valueArea: 70,
  showProfile: true, volumeMode: 'total', profileSide: 'left', profileWidth: 33,
  profileOpacity: 35, vaOpacity: 65,
  upColor: '#4f91df', downColor: '#e2706b', vaUpColor: '#38b8c8', vaDownColor: '#ef6461',
  showPercentages: false, valueColor: '#e3e8f2', showBorder: false,
  showLabels: true, showCurrentDayHighLow: true,
};
const inputs = {
  dayStart: { kind: 'text', label: 'Giờ bắt đầu ngày (múi giờ chart)' },
  daySelection: choice('Ngày hiển thị', [['recent', 'Ngày gần nhất'], ['dates', 'Ngày hoặc khoảng ngày'],
    ['both', 'Ngày gần nhất và khoảng ngày'], ['none', 'Không hiện']]),
  dayCount: integer('Số ngày hiển thị (tối đa)', 1, 30),
  fromDate: { kind: 'text', label: 'Từ ngày' },
  toDate: { kind: 'text', label: 'Đến ngày (không bắt buộc)' },
  rowSize: integer('Số hàng giá', 2, 150),
  valueArea: integer('Value Area (%)', 1, 100),
  showProfile: boolean('Hiện histogram'),
  volumeMode: choice('Hiển thị volume', [['total', 'Tổng'], ['split', 'Tăng / Giảm'], ['delta', 'Delta']]),
  profileSide: choice('Vị trí histogram', [['left', 'Trái'], ['right', 'Phải']]),
  profileWidth: integer('Độ rộng histogram (%)', 1, 100),
  profileOpacity: integer('Độ đậm ngoài Value Area (%)', 0, 100),
  vaOpacity: integer('Độ đậm trong Value Area (%)', 0, 100),
  upColor: color('Màu tăng / tổng'), downColor: color('Màu giảm'),
  vaUpColor: color('Màu tăng / tổng trong Value Area'), vaDownColor: color('Màu giảm trong Value Area'),
  showPercentages: boolean('Hiện % Tăng/Giảm'), valueColor: color('Màu chữ %'),
  showBorder: boolean('Hiện viền ngoài'),
  showLabels: boolean('Hiện tên và giá của mức'),
  showCurrentDayHighLow: boolean('Hiện DH/DL của ngày đang chạy'),
};
for (const [key, label, , ink, visible] of levels) {
  Object.assign(defaults, { [key + 'Show']: visible, [key + 'Extend']: 'none', [key + 'Color']: ink });
  inputs[key + 'Show'] = boolean('Hiện ' + label);
  inputs[key + 'Extend'] = choice('Kéo dài ' + label, [
    ['none', 'Không'], ['last', 'Đến nến cuối'], ['cross', 'Đến khi giá đóng cắt qua'], ['touch', 'Đến khi nến chạm'],
  ]);
  inputs[key + 'Color'] = color('Màu ' + label);
}

function dayBounds(at, zone, minute) {
  const { year, month, day } = timeParts(at, zone);
  let wall = Date.UTC(year, month - 1, day) + minute * MINUTE;
  let from = wallToUtc(wall, zone);
  if (at < from) {
    wall -= DAY;
    from = wallToUtc(wall, zone);
  }
  return { from, to: wallToUtc(wall + DAY, zone) };
}

export function dailyRanges(data, frame, zone, start, count) {
  const duration = timeframeToMs(frame);
  if (!(duration > 0 && duration < DAY) || !data.length) return [];
  const time = CLOCK_PATTERN.exec(start || defaults.dayStart);
  if (!time) return [];
  const minute = Number(time[1]) * 60 + Number(time[2]);
  const ranges = [];
  let day;
  for (let i = data.length - 1; i >= 0; i--) {
    const bar = data[i];
    const end = Math.min(bar.time + duration, data[i + 1]?.time ?? Infinity);
    if (!day || bar.time < day.from) {
      if (!day) day = { ...dayBounds(end - 1, zone, minute), first: i, last: i };
      if (ranges.at(-1) !== day) ranges.push(day);
      if (bar.time < day.from) {
        if (end > day.from) day.first = i;
        if (ranges.length >= count) break;
        day = { ...dayBounds(bar.time, zone, minute), first: i, last: i };
        ranges.push(day);
      }
    }
    day.first = i;
  }
  return ranges.reverse();
}

function calendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const wall = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(wall) && new Date(wall).toISOString().slice(0, 10) === value ? wall : NaN;
}

function barAtOrAfter(data, time) {
  let low = 0, high = data.length;
  while (low < high) {
    const index = Math.floor((low + high) / 2);
    if (data[index].time < time) low = index + 1;
    else high = index;
  }
  return low;
}

export function selectedDailyRanges(data, frame, zone, params, until) {
  const step = timeframeToMs(frame);
  const start = calendarDate(params.fromDate), end = calendarDate(params.toDate || params.fromDate);
  const clock = CLOCK_PATTERN.exec(params.dayStart || defaults.dayStart);
  if (!(step > 0 && step < DAY && start <= end) || !clock) return [];
  const minute = Number(clock[1]) * 60 + Number(clock[2]);
  const ranges = [];
  for (let wall = start; wall <= end; wall += DAY) {
    // The selected date is the day containing the profile's daytime hours.
    // A 23:00 rollover belongs to the following trading date.
    const { from, to } = dayBounds(wallToUtc(wall + DAY / 2, zone), zone, minute);
    if (from >= until) break;
    let first = barAtOrAfter(data, from);
    if (first > 0 && data[first - 1].time + step > from) first--;
    const last = barAtOrAfter(data, to) - 1;
    ranges.push({ from, to, first: first <= last ? first : -1, last: first <= last ? last : -1 });
  }
  return ranges;
}

const includesRecentDays = mode => mode === 'recent' || mode === 'both';
const includesSelectedDates = mode => mode === 'dates' || mode === 'both';

export function displayedDailyRanges(data, { frame, zone }, params, until) {
  const mode = params.daySelection ?? defaults.daySelection;
  const recent = includesRecentDays(mode)
    ? dailyRanges(data, frame, zone, params.dayStart, Math.min(30, getIntParam({ params }, 'dayCount', defaults.dayCount)))
    : [];
  if (!includesSelectedDates(mode)) return recent;
  const byStart = new Map(recent.map(range => [range.from, range]));
  for (const range of selectedDailyRanges(data, frame, zone, params, until)) {
    byStart.set(range.from, { ...range, selected: true });
  }
  return [...byStart.values()].sort((a, b) => a.from - b.from);
}

export function buildDay(data, range, minutes, frame, minTick, options) {
  const duration = timeframeToMs(frame);
  // Use chart candles as a temporary fallback only when they fit wholly inside
  // the day. A candle spanning the custom boundary needs minute data.
  const samples = minutes
    ? minutes.filter(bar => bar.time >= range.from && bar.time < range.to)
    : range.first < 0 ? [] : data.slice(range.first, range.last + 1)
      .filter(bar => bar.time >= range.from && bar.time + duration <= range.to);
  const profile = buildVolumeProfile(samples, empty, minTick, options);
  if (!profile) return null;
  return { ...range, profile, close: samples.at(-1).close };
}

export function extensionIndex(data, after, price, mode, origin = data[after]?.close) {
  if (mode === 'none') return after;
  if (mode === 'last') return data.length - 1;
  let previous = origin;
  const end = mode === 'cross' ? data.length - 1 : data.length;
  for (let i = after + 1; i < end; i++) {
    const bar = data[i];
    if (mode === 'touch' ? bar.low <= price && bar.high >= price
      : bar.close === price || (previous !== price && (previous < price) !== (bar.close < price))) return i;
    previous = bar.close;
  }
  return -1;
}

export function renderDayProfiles(ctx, { meta }, viewport, style, { theme }, chart) {
  const { profiles, settings, data, frame } = meta;
  if (!profiles.length) return;
  const toY = priceToYMapper(viewport);
  const toX = index => barIndexToX(index, viewport);
  const rect = viewport.chartRect;
  const right = rect.x + rect.width;
  const unit = viewport.barWidth + viewport.barSpacing;
  const step = timeframeToMs(frame);
  const point = (time, index) => toX(index) + ((time - data[index].time) / step - .5) * unit;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  const painted = [];
  for (const day of profiles) {
    if (day.first < 0) {
      if (data.length && day.to <= data[0].time) {
        painted.push({ day, p: day.profile, left: rect.x, edge: rect.x });
      }
      continue;
    }
    const left = point(Math.max(day.from, data[day.first].time), day.first);
    const edge = point(Math.min(day.to, data[day.last].time + step), day.last);
    if (left >= right) continue;
    const p = { ...day.profile, left, right: edge, y: toY };
    if (edge > rect.x && edge > left) {
      if (settings.showProfile) {
        renderProfileHistogram(ctx, p, rect, key => settings[key], theme.background);
        ctx.globalAlpha = 1;
      }
      if (settings.showBorder) {
        const top = toY(p.high), bottom = toY(p.low);
        ctx.lineWidth = 1;
        ctx.strokeStyle = withAlpha(settings.upColor, .6);
        ctx.strokeRect(left, Math.min(top, bottom), edge - left, Math.abs(bottom - top));
      }
    }
    painted.push({ day, p, left, edge });
  }
  const labels = [];
  const now = chart.isReplayActive() ? chart.getReplayProgress().until ?? data.at(-1).time : Date.now();
  for (const { day, p, left, edge } of painted) {
    const hideHighLow = settings.showCurrentDayHighLow === false && day.from <= now && now < day.to;
    for (const [key, label, field] of levels) {
      if (!settings[key + 'Show']) continue;
      if (hideHighLow && (key === 'dh' || key === 'dl')) continue;
      const price = p[field], y = toY(price);
      if (y < rect.y || y > rect.y + rect.height) continue;
      const end = day.stops[key];
      const color = settings[key + 'Color'];
      ctx.lineWidth = style.lineWidths[0] ?? 1;
      ctx.strokeStyle = color;
      function line(from, to, dashed) {
        if (to <= from) return;
        ctx.setLineDash(dashed ? [4, 4] : []);
        ctx.beginPath(); ctx.moveTo(from, y); ctx.lineTo(to, y); ctx.stroke();
      }
      line(Math.max(rect.x, left), Math.min(right, edge), false);
      const stop = end === undefined ? edge : toX(end < 0 ? data.length - 1 : end);
      line(Math.max(rect.x, edge), Math.min(right, stop), true);
      if (settings.showLabels && stop >= rect.x && left < right) labels.push({ y, stop, color, text: label + ' ' + chart.formatPrice(price) });
    }
  }
  ctx.font = `11px ${theme.font.family}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = theme.background;
  const seen = [];
  for (const { y, stop, color, text } of labels.reverse()) {
    const x = Math.min(right - 3, stop - 3);
    const left = x - ctx.measureText(text).width;
    if (left < rect.x || seen.some(item => Math.abs(item.y - y) < 11 && left < item.right && x > item.left)) continue;
    ctx.fillStyle = color;
    ctx.strokeText(text, x, y - 2);
    ctx.fillText(text, x, y - 2);
    seen.push({ left, right: x, y });
  }
  ctx.restore();
}

function clockSelect(label, count, selected) {
  const select = document.createElement('select');
  select.className = 'tcw-indi-input tcw-indi-select';
  select.setAttribute('aria-label', label);
  for (let i = 0; i < count; i++) {
    const value = String(i).padStart(2, '0');
    select.add(new Option(value, value, false, i === selected));
  }
  return select;
}

function installDateFields(section, chart, goTo) {
  const fields = [...section.querySelectorAll(':scope > label.tcw-settings-row')];
  const row = key => fields.find(field => field.querySelector('.tcw-settings-label')?.textContent === inputs[key].label);
  const mode = row('daySelection')?.querySelector('select');
  const count = row('dayCount');
  const startRow = row('fromDate'), endRow = row('toDate');
  const startValue = startRow?.querySelector('input'), endValue = endRow?.querySelector('input');
  if (!mode || !count || !startValue || !endValue) return;
  section.dataset.mt5DailyDates = '';
  const modeRow = row('daySelection');
  function switchRow(label, toggle) {
    const line = document.createElement('label');
    line.className = 'tcw-settings-row';
    const caption = document.createElement('span');
    caption.className = 'tcw-settings-label';
    caption.textContent = label;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tcw-toggle';
    button.setAttribute('role', 'switch');
    button.addEventListener('click', toggle);
    line.append(caption, button);
    return { line, button };
  }
  function setSelection(recent, dates) {
    mode.value = recent ? (dates ? 'both' : 'recent') : (dates ? 'dates' : 'none');
    mode.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const recent = switchRow('Hiện ngày gần nhất', () => setSelection(!includesRecentDays(mode.value), includesSelectedDates(mode.value)));
  const dates = switchRow('Hiện ngày hoặc khoảng ngày', () => setSelection(includesRecentDays(mode.value), !includesSelectedDates(mode.value)));
  modeRow.hidden = true;
  count.before(recent.line);
  startRow.before(dates.line);
  function picker(stored) {
    const field = stored.cloneNode();
    field.type = 'date';
    field.value = stored.value;
    field.setAttribute('aria-label', stored.previousElementSibling.textContent);
    stored.type = 'hidden';
    stored.after(field);
    const commit = () => {
      if (stored.value === field.value) return;
      stored.value = field.value;
      stored.dispatchEvent(new Event('change', { bubbles: true }));
    };
    field.addEventListener('input', commit);
    field.addEventListener('change', commit);
    return { field, commit };
  }
  const fromPicker = picker(startValue), toPicker = picker(endValue);
  const { field: start } = fromPicker, { field: end } = toPicker;
  section.addEventListener('mt5DailyCalendarPick', () => {
    fromPicker.commit();
    toPicker.commit();
    refresh();
  });
  const actions = document.createElement('div');
  actions.className = 'tcw-settings-row mt5-daily-date-actions';
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'tcw-btn';
  clear.textContent = 'Bỏ ngày kết thúc';
  clear.addEventListener('click', () => {
    end.value = '';
    end.dispatchEvent(new Event('change', { bubbles: true }));
    end.focus({ preventScroll: true });
  });
  const locate = document.createElement('button');
  locate.type = 'button';
  locate.className = 'tcw-btn';
  locate.textContent = 'Đi tới khoảng đã chọn';
  let busy = false;
  const dialog = section.closest('.tcw-indi');
  const timeFields = section.querySelectorAll('.mt5-daily-profile-clock select');
  const settings = () => ({ dayStart: Array.from(timeFields, field => field.value).join(':'),
    fromDate: start.value, toDate: end.value });
  locate.addEventListener('click', async () => {
    const values = settings();
    const stay = () => section.isConnected && dialog.getClientRects().length > 0 &&
      includesSelectedDates(mode.value) && Object.entries(settings()).every(([key, value]) => values[key] === value);
    busy = true;
    refresh();
    try {
      if (await goTo(values, stay) && stay()) dialog.querySelector('[data-act="ok"]')?.click();
    } finally {
      busy = false;
      refresh();
    }
  });
  actions.append(clear, locate);
  endRow.after(actions);

  function refresh() {
    const selected = includesSelectedDates(mode.value);
    const showRecent = includesRecentDays(mode.value);
    recent.button.setAttribute('aria-checked', String(showRecent));
    recent.button.classList.toggle('tcw-on', showRecent);
    dates.button.setAttribute('aria-checked', String(selected));
    dates.button.classList.toggle('tcw-on', selected);
    count.hidden = !showRecent;
    startRow.hidden = endRow.hidden = actions.hidden = !selected;
    clear.hidden = !end.value;
    end.min = start.value;
    const { year, month, day } = timeParts(Date.now(), chart.getEffectiveTimeZone());
    start.max = end.max = new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
    start.setCustomValidity('');
    end.setCustomValidity(end.value && end.value < start.value ? 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' : '');
    locate.disabled = busy || !start.value || !start.validity.valid || !end.validity.valid;
    locate.textContent = busy ? 'Đang tải lịch sử…' : 'Đi tới khoảng đã chọn';
  }
  for (const field of [mode, start, end]) field.addEventListener('change', refresh);
  refresh();
}

function installDaySettings(widget, goTo) {
  const hosts = [widget.root, widget.portal];
  const sections = '.tcw-indi .tcw-modal-body > .tcw-settings-section';
  const onCalendarClick = event => {
    const calendar = event.target.closest?.('.tcw-calendar');
    if (!calendar || ![inputs.fromDate.label, inputs.toDate.label].includes(calendar.getAttribute('aria-label'))) return;
    // Read the picked date after the widget's calendar handles the click.
    requestAnimationFrame(() => {
      for (const host of hosts) {
        for (const section of host.querySelectorAll(sections + '[data-mt5-daily-dates]')) {
          if (section.getClientRects().length) section.dispatchEvent(new Event('mt5DailyCalendarPick'));
        }
      }
    });
  };
  const observer = new MutationObserver(() => {
    for (const host of hosts) {
      for (const field of host.querySelectorAll('.tcw-indi label > input[type="text"]')) {
        const caption = field.previousElementSibling;
        if (caption?.textContent !== inputs.dayStart.label) continue;
        const original = field.parentElement;
        const row = document.createElement('div');
        row.className = original.className;
        const group = document.createElement('div');
        group.className = 'mt5-daily-profile-clock';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', inputs.dayStart.label);
        const parsed = CLOCK_PATTERN.exec(field.value);
        const hours = clockSelect('Giờ bắt đầu (24 giờ)', 24, Number(parsed?.[1] ?? 0));
        const minutes = clockSelect('Phút bắt đầu', 60, Number(parsed?.[2] ?? 0));
        const separator = document.createElement('span');
        separator.textContent = ':';
        separator.setAttribute('aria-hidden', 'true');
        group.append(hours, separator, minutes);
        row.append(caption.cloneNode(true), group);
        const change = () => {
          const value = hours.value + ':' + minutes.value;
          if (field.value === value) return;
          field.value = value;
          field.dispatchEvent(new Event('change', { bubbles: true }));
        };
        hours.addEventListener('change', change);
        minutes.addEventListener('change', change);
        const focused = document.activeElement === field;
        // Let the original widget field own the setting and its OK/Cancel lifecycle.
        field.type = 'hidden';
        original.hidden = true;
        original.after(row);
        if (focused) hours.focus({ preventScroll: true });
      }
      for (const section of host.querySelectorAll(sections + ':not([data-mt5-daily-dates])')) {
        installDateFields(section, widget.getChart(), goTo);
      }
    }
  });
  for (const host of hosts) {
    observer.observe(host, { childList: true, subtree: true });
    host.addEventListener('click', onCalendarClick, true);
  }
  return () => {
    observer.disconnect();
    for (const host of hosts) host.removeEventListener('click', onCalendarClick, true);
  };
}

export function installDailyVolumeProfile(widget, config, load) {
  const chart = widget.getChart();
  const closeSettings = installDaySettings(widget, goTo);
  const instances = () => chart.getActiveIndicators().filter(item => item.id === ID && item.visible);
  const history = new Map();
  let series, timer, inflight, disposed = false;
  function context() {
    const symbol = widget.getSymbol(), frame = widget.getTimeframe();
    const resolved = chart.getSymbolInfo();
    const info = resolved?.symbol?.toUpperCase() === symbol.toUpperCase() ? resolved : {};
    const broker = info.exchange || config.server;
    return { frame, broker, symbol: info.symbol || symbol, zone: chart.getEffectiveTimeZone(),
      key: JSON.stringify([symbol, broker, frame]), minTick: info.minTick > 0 ? info.minTick : 10 ** -(info.pricePrecision ?? 2) };
  }
  function goToBounds(params, source) {
    const range = selectedDailyRanges([], source.frame, source.zone, params, Date.now());
    return range.length ? { from: range[0].from, to: Math.min(Date.now(), range.at(-1).to) } : null;
  }
  async function goTo(params, stay) {
    const source = context();
    const bounds = goToBounds(params, source);
    if (!bounds) { widget.toast('Chọn khoảng ngày hợp lệ trên khung intraday.', 'error'); return false; }
    const current = () => !disposed && stay() && source.key === context().key && source.zone === context().zone;
    try {
      while (current() && chart.getData()[0]?.time > bounds.from && chart.hasMoreHistory()) {
        if (!await chart.loadMoreHistory()) break;
      }
      if (!current()) return false;
      const data = chart.getData();
      const first = barAtOrAfter(data, bounds.from);
      if (data[first] && data[first].time < bounds.to) {
        chart.setVisibleRange(bounds.from, bounds.to);
        return true;
      }
    } catch {
      if (!current()) return false;
    }
    widget.toast('MT5 chưa có nến chart cho khoảng ngày đã chọn.', 'error');
    return false;
  }
  chart.registerIndicator({
    descriptor: { id: ID, name: 'Volume Profile theo ngày', shortName: 'Daily Volume Profile',
      placement: 'overlay', category: 'volume', defaultConfig: defaults, inputs, plots: [],
      defaultStyle: { lineWidths: [1] }, readsExchangeTimeZone: false },
    calculate(data, { params }) {
      const settings = { ...defaults, ...params };
      const source = context();
      const profiles = [];
      const replay = chart.isReplayActive();
      const until = replay ? chart.getReplayProgress().until ?? data.at(-1)?.time ?? 0 : Date.now();
      for (const range of displayedDailyRanges(data, source, settings, until)) {
        const cached = source.key === series && !replay ? history.get(range.from)?.samples : undefined;
        const day = buildDay(data, range, cached?.length ? cached : null, source.frame, source.minTick, settings);
        if (!day) continue;
        day.stops = {};
        if (range.to <= data.at(-1).time) {
          for (const [key, , field] of levels) {
            const mode = settings[key + 'Extend'];
            if (settings[key + 'Show'] && mode !== 'none' && (mode === 'last' || range.to >= data[0].time)) {
              day.stops[key] = extensionIndex(data, range.last, day.profile[field], mode, day.close);
            }
          }
        }
        profiles.push(day);
      }
      return { values: empty, meta: { profiles, settings, data, frame: source.frame } };
    },
    render(ctx, result, viewport, style, options) {
      renderDayProfiles(ctx, result, viewport, style, options, chart);
    },
  });

  function schedule(delay = 0) {
    if (disposed) return;
    clearTimeout(timer);
    timer = setTimeout(hydrate, delay);
  }
  async function hydrate() {
    const source = context();
    if (series !== source.key) {
      series = source.key;
      inflight?.abort();
      history.clear();
    }
    const indicators = instances();
    if (!indicators.length || chart.isReplayActive()) { inflight?.abort(); return; }
    if (inflight) return;
    const data = chart.getData();
    const step = timeframeToMs(source.frame);
    const last = data.at(-1);
    if (!last || !(step < DAY)) return;
    const now = Date.now(), latest = Math.min(now, last.time + step);
    const ranges = new Map();
    for (const item of indicators) {
      for (const range of displayedDailyRanges(data, source, item.params, now)) {
        const end = Math.min(range.to, range.selected ? now : latest);
        if (end > (ranges.get(range.from)?.end ?? -Infinity)) ranges.set(range.from, { ...range, end });
      }
    }
    for (const from of history.keys()) if (!ranges.has(from)) history.delete(from);
    let next = Infinity;
    for (const range of [...ranges.values()].sort((a, b) => b.from - a.from)) {
      const { end } = range;
      if (end <= range.from) continue;
      const entry = history.get(range.from) ?? { closed: [], cursor: range.from, next: 0 };
      history.set(range.from, entry);
      if (entry.cursor >= end) continue;
      if (entry.next > now) { next = Math.min(next, entry.next); continue; }
      const controller = inflight = new AbortController();
      try {
        const query = new URLSearchParams({ symbol: source.symbol, frame: '1m', from: entry.cursor, to: end });
        const result = await load('/api/profile-bars?' + query, controller.signal);
        if (controller.signal.aborted || context().key !== source.key) return;
        if (result.server !== source.broker) throw new Error('Volume Profile broker changed');
        const closedBefore = Math.floor(end / MINUTE) * MINUTE;
        const open = [];
        for (const bar of result.bars) {
          if (bar.time < entry.cursor || bar.time >= end) continue;
          if (bar.time < closedBefore) entry.closed.push(bar);
          else open.push(bar);
        }
        entry.cursor = closedBefore;
        entry.samples = entry.closed.concat(open);
        entry.next = Date.now() + 1000;
        for (const item of instances()) chart.updateIndicator(item.instanceId, {});
      } catch {
        entry.next = Date.now() + 30_000;
      } finally {
        inflight = null;
        schedule();
      }
      return;
    }
    if (Number.isFinite(next)) schedule(Math.max(0, next - Date.now()));
  }
  const events = ['indicatorAdd', 'indicatorRemove', 'indicatorChange', 'dataUpdate', 'historyLoad',
    'symbolChange', 'symbolInfoChange', 'timeframeChange', 'replayState'];
  const changed = () => schedule();
  for (const event of events) chart.on(event, changed);
  const setTimeZone = chart.setTimeZone.bind(chart);
  chart.setTimeZone = zone => {
    setTimeZone(zone);
    for (const item of instances()) chart.updateIndicator(item.instanceId, {});
  };
  return () => {
    disposed = true;
    clearTimeout(timer);
    inflight?.abort();
    closeSettings();
    for (const event of events) chart.off(event, changed);
    chart.setTimeZone = setTimeZone;
  };
}
