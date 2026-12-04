import { profileDates } from './volume-profile-range.js';

export const profileFields = {
  mode: 'Vùng tính',
  bars: 'Số nến tính Volume Profile',
  source: 'Khung tính',
  days: 'Số ngày lùi',
  dates: 'Ngày hoặc khoảng ngày',
  time: 'Giờ bắt đầu (múi giờ chart)',
  fill: 'Hiện nền giữa VAH và VAL',
  fillColor: 'Màu nền',
};

function dateField(label) {
  const row = document.createElement('div');
  row.className = 'tcw-settings-row';
  const text = document.createElement('span');
  text.className = 'tcw-settings-label';
  text.textContent = label;
  const input = document.createElement('input');
  input.type = 'date';
  input.className = 'tcw-indi-input mt5-profile-date';
  input.setAttribute('aria-label', label);
  const controls = document.createElement('div');
  controls.className = 'mt5-profile-date-controls';
  controls.append(input);
  row.append(text, controls);
  return { row, input, controls };
}

function formatDate(iso) {
  const [year, month, day] = iso.split('-');
  return `${Number(day)}/${Number(month)}/${year}`;
}

function enhance(section) {
  const fields = new Map([...section.querySelectorAll(':scope > label.tcw-settings-row')].map(row =>
    [row.querySelector('.tcw-settings-label')?.textContent, row]));
  if (!Object.values(profileFields).every(label => fields.has(label))) return;
  const mode = fields.get(profileFields.mode)?.querySelector('select');
  const datesRow = fields.get(profileFields.dates);
  const storedDates = datesRow?.querySelector('input[type="text"]');
  const time = fields.get(profileFields.time)?.querySelector('input');
  if (!mode || !storedDates || !time) return;
  section.dataset.mt5ProfileSettings = '';
  const from = dateField('Từ ngày');
  const to = dateField('Đến ngày (không bắt buộc)');
  const clearEnd = document.createElement('button');
  clearEnd.type = 'button';
  clearEnd.className = 'tcw-btn';
  clearEnd.textContent = 'Xóa';
  clearEnd.setAttribute('aria-label', 'Bỏ ngày kết thúc');
  to.controls.append(clearEnd);
  datesRow.before(from.row, to.row);
  // Keep the original field and its handlers so existing layouts, Defaults,
  // OK and Cancel use the same stored value and settings lifecycle.
  datesRow.hidden = true;
  try {
    const { fromDate, toDate } = profileDates(storedDates.value);
    from.input.value = fromDate;
    to.input.value = toDate;
  } catch { /* Leave invalid saved dates empty for correction. */ }
  const savedTime = time.value;
  time.type = 'time';
  time.value = savedTime.padStart(5, '0');

  function updateDates() {
    to.input.min = from.input.value;
    clearEnd.hidden = !to.input.value;
    const value = from.input.value
      ? [from.input.value, to.input.value].filter(Boolean).map(formatDate).join(' - ')
      : '';
    if (storedDates.value !== value) {
      storedDates.value = value;
      storedDates.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  to.input.min = from.input.value;
  clearEnd.hidden = !to.input.value;
  from.input.addEventListener('change', updateDates);
  to.input.addEventListener('change', updateDates);
  clearEnd.addEventListener('click', () => {
    to.input.value = '';
    updateDates();
    to.input.focus();
  });

  const fill = fields.get(profileFields.fill).querySelector('[role="switch"]');
  function updateVisibility() {
    fields.get(profileFields.bars).hidden = mode.value !== 'bars';
    fields.get(profileFields.source).hidden = mode.value !== 'bars';
    fields.get(profileFields.days).hidden = mode.value !== 'days';
    fields.get(profileFields.time).hidden = mode.value === 'bars';
    from.row.hidden = to.row.hidden = mode.value !== 'dates';
    fields.get(profileFields.fillColor).hidden = fill.getAttribute('aria-checked') !== 'true';
  }
  mode.addEventListener('change', updateVisibility);
  fill.addEventListener('click', updateVisibility);
  updateVisibility();
}

export function installVolumeProfileSettings({ root, portal }) {
  const hosts = [root, portal];
  const observer = new MutationObserver(() => {
    for (const host of hosts) {
      for (const section of host.querySelectorAll('.tcw-indi .tcw-modal-body > .tcw-settings-section:not([data-mt5-profile-settings])')) {
        enhance(section);
      }
    }
  });
  for (const host of hosts) observer.observe(host, { childList: true, subtree: true });
  return () => observer.disconnect();
}
