/* ---- Work report (de: Berichtsheft), 2.5.0 item 7: what got done, as short statements per day. No hours, all local. ---- */
const WR_STRINGS = {
  en: {
    title: 'Work report',
    today: 'Today',
    week: 'This week',
    last7: 'Last 7 days',
    copy: 'Copy',
    copied: 'Work report copied',
    nothing: 'Nothing recorded in this period.',
    hint: 'Built from the tasks and tickets you completed. Edit it before copying.',
    more: (n) => `+ ${n} more`,
    done: (t) => `Completed ticket ${t}`,
    waiting: (t) => `Ticket ${t} waiting for reply`,
    day: 'en-GB',
  },
  de: {
    title: 'Berichtsheft',
    today: 'Heute',
    week: 'Diese Woche',
    last7: 'Letzte 7 Tage',
    copy: 'Kopieren',
    copied: 'Berichtsheft kopiert',
    nothing: 'In diesem Zeitraum wurde nichts erfasst.',
    hint: 'Aus erledigten Aufgaben und Tickets. Vor dem Kopieren bearbeitbar.',
    more: (n) => `+ ${n} weitere`,
    done: (t) => `Ticket ${t} erledigt`,
    waiting: (t) => `Ticket ${t} wartet auf Rückmeldung`,
    day: 'de-DE',
  },
};
const WR_MAX_PER_DAY = 8;
/** Obsidian's own language (Settings → General), as a key of WR_STRINGS; anything else → English. */
function wrLang() {
  let l = '';
  try {
    l = typeof obsidian.getLanguage === 'function' ? obsidian.getLanguage() : window.localStorage.getItem('language') || '';
  } catch (e) {
    l = '';
  }
  l = String(l || 'en').toLowerCase().split(/[-_]/)[0];
  return WR_STRINGS[l] ? l : 'en';
}
/** A task or ticket title as plain text: no links, tags, emoji or Tasks-plugin dates. */
function wrClean(s) {
  return String(s || '')
    .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/!?\[\[([^\]]+)\]\]/g, (_, l) => l.split('#')[0].split('/').pop())
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(?:📅|⏳|🛫|✅|➕)\s*\d{4}-\d{2}-\d{2}/gu, '')
    .replace(/🔁[^📅⏳🛫✅➕]*/gu, '')
    .replace(/(^|\s)#[^\s#]+/gu, '$1')
    .replace(/\p{Extended_Pictographic}|️|‍/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s.;,:–-]+$/u, '')
    .trim();
}
/**
 * The report text. items: [{ t, kind: 'task'|'ticket', text, status?, from?: 'note' }], from/to: ms.
 * Repeats on one day merge ("… (3×)"); a task found in a note that the log already has counts once.
 */
function workReportText(items, { from, to, lang }) {
  const S = WR_STRINGS[lang] || WR_STRINGS.en;
  const dayOf = (t) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const days = new Map();
  const logged = new Set();
  const inRange = items.filter((x) => x && x.t >= from && x.t <= to && wrClean(x.text));
  for (const x of inRange) if (x.from !== 'note') logged.add(`${dayOf(x.t)}|${wrClean(x.text).toLowerCase()}`);
  for (const x of inRange.slice().sort((a, b) => a.t - b.t)) {
    const text = wrClean(x.text);
    const day = dayOf(x.t);
    if (x.from === 'note' && logged.has(`${day}|${text.toLowerCase()}`)) continue;
    let line = text.charAt(0).toUpperCase() + text.slice(1);
    if (x.kind === 'ticket') line = x.status === 'waiting' ? S.waiting(text) : S.done(text);
    if (!days.has(day)) days.set(day, new Map());
    const lines = days.get(day);
    const k = line.toLowerCase();
    lines.set(k, { line: (lines.get(k) || { line }).line, n: ((lines.get(k) || {}).n || 0) + 1 });
  }
  if (!days.size) return S.nothing;
  const fmt = new Intl.DateTimeFormat(S.day, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const out = [];
  for (const [day, lines] of [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    out.push(fmt.format(new Date(`${day}T12:00:00Z`)));
    const all = [...lines.values()].map((x) => `- ${x.line}${x.n > 1 ? ` (${x.n}×)` : ''}`);
    out.push(...all.slice(0, WR_MAX_PER_DAY));
    if (all.length > WR_MAX_PER_DAY) out.push(`- ${S.more(all.length - WR_MAX_PER_DAY)}`);
    out.push('');
  }
  return out.join('\n').trim();
}

/** Period picker, editable preview, Copy. The text is built only here, when the modal opens or the period changes. */
class WorkReportModal extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.lang = wrLang();
    this.S = WR_STRINGS[this.lang];
  }
  onOpen() {
    const S = this.S;
    this.modalEl.addClass('nd-root', 'nd-wr-modal');
    this.titleEl.setText(S.title);
    const c = this.contentEl;
    c.createDiv({ cls: 'nd-wr-hint', text: S.hint });
    this.period = 'today';
    pills(c, [['today', S.today], ['week', S.week], ['last7', S.last7]], this.period, (v) => v && ((this.period = v), this.fill()), 'nd-wr-period');
    this.area = c.createEl('textarea', { cls: 'nd-wr-text', attr: { rows: '14', spellcheck: 'true', 'aria-label': S.title } });
    const row = c.createDiv('modal-button-container');
    const copy = row.createEl('button', { cls: 'mod-cta', text: S.copy });
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(this.area.value);
        new Notice(S.copied);
        this.close();
      } catch (e) {
        console.error('Neon Deck: copy failed', e);
        new Notice('Could not copy');
      }
    });
    this.fill();
  }
  range() {
    const now = moment();
    const from = this.period === 'week' ? now.clone().startOf('isoWeek') : this.period === 'last7' ? now.clone().subtract(6, 'days').startOf('day') : now.clone().startOf('day');
    return { from: from.valueOf(), to: now.valueOf() };
  }
  async fill() {
    const my = (this.token = (this.token || 0) + 1);
    const { from, to } = this.range();
    const items = [];
    for (const [id, fn] of this.plugin.activity) {
      try {
        items.push(...(fn() || []));
      } catch (e) {
        console.error(`Neon Deck activity ${id}`, e);
      }
    }
    // tasks ticked right in a note (not in a Neon widget), from Neon Tasks
    const notes = this.plugin.services.get('doneTasks');
    if (notes) {
      try {
        items.push(...((await notes(from, to)) || []).map((x) => ({ ...x, from: 'note' })));
      } catch (e) {
        console.error('Neon Deck: done tasks', e);
      }
    }
    if (my !== this.token) return;
    this.area.value = workReportText(items, { from, to, lang: this.lang });
  }
  onClose() {
    this.contentEl.empty();
  }
}
