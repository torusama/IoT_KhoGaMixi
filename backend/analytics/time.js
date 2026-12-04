'use strict';
const DAY = 86400000;
const OFFSET = 7 * 3600000;
const TIMEZONE = 'Asia/Ho_Chi_Minh';
const finite = Number.isFinite;
function dayKey(ms) { return finite(ms) ? new Date(ms + OFFSET).toISOString().slice(0, 10) : null; }
function dayStart(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(day + 'T00:00:00+07:00');
  return finite(ms) && dayKey(ms) === day ? ms : null;
}
function weekKey(ms) {
  const start = dayStart(dayKey(ms));
  const weekday = new Date(start + OFFSET).getUTCDay();
  return dayKey(start - ((weekday + 6) % 7) * DAY);
}
function splitDays(start, end) {
  const result = [];
  while (finite(start) && start < end) {
    const day = dayKey(start), next = Math.min(end, dayStart(day) + DAY);
    result.push({ day, start, end: next, ms: next - start }); start = next;
  }
  return result;
}
function period(query = {}, now = Date.now()) {
  const preset = query.preset || '7d', today = dayStart(dayKey(now));
  let from, to;
  if (preset === 'custom') { from = dayStart(query.from); const last = dayStart(query.to); to = last == null ? null : Math.min(now, last + DAY); }
  else if (preset === 'today') { from = today; to = now; }
  else if (preset === 'week') { from = dayStart(weekKey(now)); to = now; }
  else if (preset === 'lastweek') { to = dayStart(weekKey(now)); from = to - 7 * DAY; }
  else if (preset === '30d' || preset === '7d') { from = today - (preset === '30d' ? 29 : 6) * DAY; to = now; }
  else if (preset === 'all' || preset === 'session') { from = 0; to = now; }
  else throw new Error('Khoảng thời gian không hợp lệ.');
  if (!finite(from) || !finite(to) || from >= to || from < 0) throw new Error('Chọn ngày bắt đầu và kết thúc hợp lệ.');
  const span = to - from;
  // Calendar comparisons match the elapsed portion of an unfinished day/week.
  const shift = preset === 'today' ? DAY : preset === 'week' || preset === 'lastweek' ? 7 * DAY : preset === '7d' ? 7 * DAY : preset === '30d' ? 30 * DAY : span;
  return { preset, from, to, previousFrom: Math.max(0, from - shift), previousTo: to - shift, timezone: TIMEZONE,
    label: `${dayKey(from)} → ${dayKey(to - 1)}`, incomplete: !['custom','all','session','lastweek'].includes(preset) };
}
module.exports = { DAY, TIMEZONE, finite, dayKey, dayStart, weekKey, splitDays, period };
