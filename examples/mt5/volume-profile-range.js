import { parseWallTime, wallTime } from './order-time.js';
import { candleEnd } from './fixed-range-profile-model.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MAX_REQUEST = 5000 * MINUTE;
const DATE = '(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}))?';
const DATE_RANGE = new RegExp(`^${DATE}(?:\\s*[-–—]\\s*${DATE})?$`);

function isoDate(day, month, year) {
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const time = Date.parse(iso + 'T00:00:00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== iso) {
    throw new Error('Ngày không hợp lệ.');
  }
  return iso;
}

function dateByDays(iso, days) {
  return new Date(Date.parse(iso + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);
}

export function profileDates(text) {
  if (!text?.trim()) return { fromDate: '', toDate: '' };
  const match = DATE_RANGE.exec(text.trim());
  if (!match) throw new Error('Nhập ngày theo dạng 5/11/2026 hoặc 5/11 - 6/11/2026.');
  const [, day, month, year, endDay, endMonth, endYear] = match;
  if (!year && !endYear) throw new Error('Nhập năm cho khoảng ngày.');
  return {
    fromDate: isoDate(day, month, year ?? endYear),
    toDate: endDay ? isoDate(endDay, endMonth, endYear ?? year) : '',
  };
}

export function profileDateRange(params, zone, now) {
  const time = (params.startTime ?? '00:00').trim();
  if (params.rangeMode === 'days') {
    const days = Number(params.daysBack ?? 5);
    if (!Number.isInteger(days) || days < 0 || days > 3650) throw new Error('Số ngày lùi phải từ 0 đến 3650.');
    const date = dateByDays(wallTime(now, zone).date, -days);
    return { from: parseWallTime(date, time, 'AM', zone), to: Infinity };
  }
  if (params.rangeMode !== 'dates') return null;
  const { fromDate: first, toDate } = profileDates(params.dates);
  if (!first) return null;
  const last = toDate || first;
  if (last < first) throw new Error('Ngày kết thúc phải từ ngày bắt đầu trở đi.');
  return {
    from: parseWallTime(first, time, 'AM', zone),
    to: parseWallTime(dateByDays(last, 1), time, 'AM', zone),
  };
}

export function createProfileDateSource(widget, context, instances, load) {
  const chart = widget.getChart();
  const jobs = new Map();
  const errors = new Map();
  let timer, running = false, disposed = false;

  function requested(params) {
    const last = chart.getData().at(-1);
    const replay = chart.isReplayActive();
    const now = replay && last ? last.time : Date.now();
    const range = profileDateRange(params, chart.getEffectiveTimeZone(), now);
    if (!range) return null;
    const { symbol, broker, frame } = context();
    const latest = last ? candleEnd(last.time, frame) : now;
    const to = Math.min(now, range.to, latest || now);
    const key = JSON.stringify([symbol, broker, range.from, range.to]);
    return { range, to, symbol, broker, key, live: !replay && now < range.to && now < latest };
  }

  function schedule(delay = 0) {
    if (disposed) return;
    clearTimeout(timer);
    timer = setTimeout(refresh, delay);
  }

  async function refresh() {
    const targets = new Map();
    for (const item of instances()) {
      try {
        const request = requested(item.params);
        if (request) {
          const target = targets.get(request.key) ?? { request, ids: [] };
          target.ids.push(item.instanceId);
          targets.set(request.key, target);
        }
        errors.delete(item.instanceId);
      } catch (error) {
        if (errors.get(item.instanceId) !== error.message) widget.toast(error.message, 'error');
        errors.set(item.instanceId, error.message);
      }
    }
    for (const [key, job] of jobs) {
      if (!targets.has(key)) {
        job.controller?.abort();
        jobs.delete(key);
      }
    }
    if (running) return;
    const now = Date.now();
    let next = Infinity;
    for (const [key, { request, ids }] of targets) {
      const { range, to, broker, symbol, live } = request;
      if (to <= range.from) {
        if (live) next = Math.min(next, range.from - now + 1000);
        continue;
      }
      const job = jobs.get(key) ?? { cursor: range.from, closed: [], samples: null, retryAt: 0, pollAt: 0 };
      jobs.set(key, job);
      if (job.cursor >= to) {
        job.samples ??= job.closed;
        continue;
      }
      const due = Math.max(job.retryAt, job.pollAt);
      if (now < due) {
        next = Math.min(next, due - now);
        continue;
      }
      running = true;
      const controller = job.controller = new AbortController();
      let delay = 0;
      try {
        const sealed = Math.floor(to / MINUTE) * MINUTE;
        const end = Math.min(to, job.cursor + MAX_REQUEST);
        const query = new URLSearchParams({ symbol, frame: '1m', from: job.cursor, to: end });
        const result = await load('/api/profile-bars?' + query, controller.signal);
        if (controller.signal.aborted || jobs.get(key) !== job) return;
        if (result.server !== broker) throw new Error('Volume Profile broker changed');
        const forming = [];
        for (const bar of result.bars) {
          if (bar.time < job.cursor || bar.time >= end) continue;
          if (bar.time < sealed) job.closed.push(bar);
          else forming.push(bar);
        }
        job.cursor = Math.min(end, sealed);
        if (end === to) {
          job.samples = job.closed.concat(forming);
          job.pollAt = live ? Date.now() + 1000 : 0;
          for (const item of instances()) {
            if (ids.includes(item.instanceId)) chart.updateIndicator(item.instanceId, {});
          }
          delay = live ? 1000 : 0;
        }
      } catch {
        if (!controller.signal.aborted) job.retryAt = Date.now() + 30_000;
      } finally {
        running = false;
        job.controller = null;
        schedule(delay);
      }
      return;
    }
    if (Number.isFinite(next)) schedule(next);
  }

  const setTimeZone = chart.setTimeZone.bind(chart);
  chart.setTimeZone = zone => {
    setTimeZone(zone);
    schedule();
  };
  return {
    schedule,
    read(params) {
      try {
        const request = requested(params);
        const samples = request && jobs.get(request.key)?.samples;
        return samples ? { range: { from: request.range.from, to: request.to }, samples } : null;
      } catch { return null; }
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      for (const job of jobs.values()) job.controller?.abort();
      jobs.clear();
      chart.setTimeZone = setTimeZone;
    },
  };
}
