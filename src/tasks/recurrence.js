/* ---- repeating tasks: `🔁 every week` (Tasks plugin format). Ticking one writes the next one above it ---- */
const TASK_DATE_RE = /(📅|⏳|🛫)(\s*)(\d{4}-\d{2}-\d{2})/gu;
const RULE_RE = /🔁\s*([^📅⏳🛫✅➕⏫🔼🔽🔺⏬🆔⛔🏁#[]*)/u;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** A repeat rule as { next(moment) -> moment, whenDone }; null when Neon can't read it. */
function parseRepeat(rule) {
  const whenDone = /\s*when done\s*$/i.test(rule);
  const r = rule.replace(/\s*when done\s*$/i, '').trim().toLowerCase().replace(/\s+/g, ' ');
  const unit = r.match(/^every (?:(\d{1,3}) )?(day|week|month|year)s?$/);
  if (unit) return Number(unit[1] || 1) ? { whenDone, next: (m) => m.clone().add(Number(unit[1] || 1), unit[2]) } : null;
  const names = r.match(/^every (?:week on )?(.+)$/);
  if (!names) return null;
  const days = names[1] === 'weekday' ? [1, 2, 3, 4, 5] : names[1].split(/\s*,\s*|\s+and\s+/).map((d) => WEEKDAYS.indexOf(d));
  if (!days.length || days.includes(-1)) return null;
  return {
    whenDone,
    next: (m) => {
      const n = m.clone().add(1, 'day');
      while (!days.includes(n.day())) n.add(1, 'day');
      return n;
    },
  };
}
/** The open task line that follows `line` when it is ticked on `today`: dates moved on, all else kept.
 *  '' = the line doesn't repeat; null = it does, by a rule Neon can't read. */
function nextRepeat(line, today) {
  const m = line.match(RULE_RE);
  if (!m) return '';
  const rule = parseRepeat(m[1]);
  if (!rule) return null;
  const dates = {};
  for (const [, k, , d] of line.matchAll(TASK_DATE_RE)) dates[k] = moment(d, 'YYYY-MM-DD', true);
  const ref = dates['📅'] || dates['⏳'] || dates['🛫'];
  if (!ref) return line;
  if (!ref.isValid()) return null;
  const to = rule.next(rule.whenDone ? today : ref);
  // the other dates keep their distance to the main one
  return line.replace(TASK_DATE_RE, (_, k, gap) => k + gap + to.clone().subtract(ref.diff(dates[k], 'days'), 'days').format('YYYY-MM-DD'));
}
