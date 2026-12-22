
/* ------------------------------------------------------------------ */
/* Neon Tasks                                                          */
/* ------------------------------------------------------------------ */

const TASKS_DEFAULTS = {
  quickTasksPath: 'Core/Quick tasks.md',
  backupPath: 'Core/Neon/Global tasks backup.md',
  askOnCreate: true,
  stampDone: true,
  carryDays: 14,
  showNoCategoryBar: true,
  installedAt: 0,
  globalTasks: [],
  goals: [],
  doneLog: [],
  lastBackup: '',
};
const SYSTEM_FOLDERS = ['Time Log', 'Neon', 'Templates', 'Core/Time Log', 'Core/Neon', 'Core/Templates'];
const PROP_ORDER = [
  'type', 'title', 'ticket', 'status', 'priority', 'tags', 'aliases',
  'untracked', // the time categories (cats) go right before this one
  'created', 'due', 'remind', 'completed', 'waiting_on', 'follow_up', 'waiting_since', 'jira', 'cover',
];
const TASK_LINE_RE = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[ \]\s+(.*)$/;

/** A task line without the Tasks-plugin emoji (dates, recurrence, priority); links and other text kept. */
function taskMetaless(raw) {
  return raw
    .replace(/(?:📅|⏳|🛫|✅|➕)\s*\d{4}-\d{2}-\d{2}/gu, '')
    .replace(new RegExp(RULE_RE.source, 'gu'), '')
    .replace(/(?:🆔|⛔)\s*[\w-]+(?:\s*,\s*[\w-]+)*|🏁\s*\w+/gu, '')
    .replace(/[⏫🔼🔽🔺⏬]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}
/** Clean display text of a task line (Tasks-plugin emoji stripped). */
function taskDisplay(raw) {
  return excerptOf(taskMetaless(raw), 140);
}
const VIEW_GOALS = 'neon-goals';
const VIEW_GOAL = 'neon-goal';
/** A Progress item (2.3.0) as a goal: its percent becomes the first check-in, 100% means done (issue 85). */
function fromProgress(p, today, now) {
  const pct = Number(p.pct) || 0;
  return {
    id: p.id || now.toString(36),
    text: String(p.text || ''),
    due: p.due || '',
    created: p.created || now,
    done: pct >= 100 ? now : null,
    log: pct > 0 ? [{ d: today, note: `${pct}% (from Progress)` }] : [],
  };
}
const TASK_LINK_RE = /(!?)\[\[([^\]|#^]+)(?:[#^][^\]|]*)?(?:\|([^\]]+))?\]\]|(!?)\[([^\]]+)\]\(([^)\s]+)\)/g;
/** Task text as plain and link parts: [[note]], [[note#h|alias]], [text](note.md). Embeds and web links stay text. */
function taskParts(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(TASK_LINK_RE)) {
    if (m[1] || m[4] || (m[6] && /^[a-z][a-z0-9+.-]*:/i.test(m[6]))) continue;
    let link = m[2];
    if (m[6]) {
      try {
        link = decodeURI(m[6]);
      } catch (_) {
        link = m[6];
      }
    }
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: (m[3] || m[5] || m[2]).trim(), link: link.trim() });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Group of a task: by its 📅 date, else Today for a daily note, else Later. */
function taskGroup(raw, daily, todayKey) {
  const due = (raw.match(/📅\s*(\d{4}-\d{2}-\d{2})/u) || [])[1] || null;
  return { due, group: due ? (due < todayKey ? 'overdue' : due === todayKey ? 'today' : 'later') : daily ? 'today' : 'later' };
}
/** Whole days between two 'YYYY-MM-DD' keys (UTC dates: no DST drift). */
const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 864e5);
/** The dashboard widget keeps carried tasks for carryDays days; the Today tab keeps them until done. */
const inCarryWindow = (t, todayKey, days) => !t.carriedKey || daysBetween(t.carriedKey, todayKey) <= days;
/** Tasks the Today tab shows: due today or earlier, today's daily note, carried from earlier days, Quick tasks. */
const forToday = (t) => t.group !== 'later' || !!t.carriedKey || !!t.quick;
/** Restart a one-shot animation class, e.g. is-sent when an add box submits. */
function replay(el, cls) {
  el.removeClass(cls);
  void el.offsetWidth; // restart the animation
  el.addClass(cls);
}
/** Quick shake, e.g. Enter on an empty add box. */
const shake = (el) => replay(el, 'is-shake');
/** True while the user types in an edit field inside `list`: don't touch the list then. */
const editingIn = (list) => {
  const a = list.ownerDocument.activeElement; // the list's own window (popouts)
  return !!(a && a.matches('.nt-edit') && list.contains(a));
};
/** Typed or pasted text as task texts: one per line, list marks off. */
const taskLines = (text) =>
  String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-*+]\s+(\[.\]\s+)?/, '').trim())
    .filter(Boolean);
/** Collapse a row out of its list, then remove it. */
function leaveRow(el) {
  if (prefersReducedMotion() || !el.matches('.nt-task, .ng-row, .ng-item, .ng-log')) return el.remove();
  el.style.height = `${el.offsetHeight}px`;
  void el.offsetHeight; // start the collapse from the current height
  el.addClass('is-leaving');
  window.setTimeout(() => el.remove(), 260);
}
/**
 * Make `list` show `want` (elements, in order) without redrawing: kept rows stay, new ones are
 * inserted, the rest collapse out, and rows that move glide to their new place.
 */
function patchList(list, want) {
  const keep = new Set(want);
  const top = new Map([...list.children].map((el) => [el, el.getBoundingClientRect().top]));
  for (const el of [...list.children]) if (!keep.has(el) && !el.hasClass('is-leaving')) leaveRow(el);
  let cur = list.firstChild;
  for (const el of want) {
    while (cur && cur !== el && cur.hasClass('is-leaving')) cur = cur.nextSibling;
    if (cur === el) cur = cur.nextSibling;
    else list.insertBefore(el, cur);
  }
  if (prefersReducedMotion()) return;
  for (const el of want) {
    const t0 = top.get(el);
    const dy = t0 == null ? 0 : t0 - el.getBoundingClientRect().top;
    if (Math.abs(dy) >= 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  }
}

/**
 * Keyed list update: one element per item, rebuilt only when its signature changed; then patchList().
 * build(item, i) returns a fresh element. New rows get `is-new` unless `first` is true.
 */
function patchKeyed(list, items, keyOf, sigOf, build, first) {
  const old = new Map([...list.children].filter((el) => el.dataset.key && !el.hasClass('is-leaving')).map((el) => [el.dataset.key, el]));
  const want = items.map((it, i) => {
    const key = keyOf(it);
    const sig = sigOf(it);
    let el = old.get(key);
    if (el && el.dataset.sig === sig) return el;
    const fresh = build(it, i);
    fresh.dataset.key = key;
    fresh.dataset.sig = sig;
    if (el) el.replaceWith(fresh);
    else if (!first) fresh.addClass('is-new');
    return fresh;
  });
  patchList(list, want);
  return want;
}

class NewNoteModal extends Modal {
  /** opts: { folder, file (existing empty note), name } */
  constructor(plugin, opts = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.opts = opts;
  }
  onOpen() {
    const { file } = this.opts;
    this.modalEl.addClass('nd-modal', 'nt-newnote');
    this.titleEl.setText(file ? 'New note · a few questions' : 'New note');
    const c = this.contentEl;
    const field = (label, hint) => {
      const f = c.createDiv('nt-field');
      const l = f.createDiv('nt-label');
      l.createSpan({ text: label });
      if (hint) l.createSpan({ cls: 'nt-hint', text: hint });
      return f;
    };
    const name = field('Name').createEl('input', { cls: 'nd-input', attr: { type: 'text', placeholder: 'Untitled' } });
    name.value = file ? file.basename : this.opts.name || '';
    const kinds = [['note', 'Note'], ['tasks', 'Task list']];
    if (this.plugin.ticketService()) kinds.push(['ticket', 'Ticket']);
    this.kind = pills(field('Kind'), kinds, 'note', (v) => sync());
    this.cat = pills(
      field('Category', 'for the time tracker · optional'),
      [...CATS.map((k) => [k, CAT_LABEL[k]]), ['untracked', 'Untracked']],
      null,
      null,
      'can-clear nt-cats',
    );
    for (const k of CATS) this.cat.btns.get(k).style.setProperty('--pill-accent', catColor(k));
    this.cat.btns.get('untracked').style.setProperty('--pill-accent', 'var(--nd-muted)');
    const folderField = field('Folder');
    const folder = folderField.createEl('input', { cls: 'nd-input', attr: { type: 'text', list: 'nt-folders', placeholder: '/ (vault root)' } });
    const dl = folderField.createEl('datalist', { attr: { id: 'nt-folders' } });
    for (const f of this.app.vault.getAllLoadedFiles()) if (f instanceof TFolder && f.path !== '/') dl.createEl('option', { value: f.path });
    folder.value = file ? (file.parent && file.parent.path !== '/' ? file.parent.path : '') : this.opts.folder && this.opts.folder !== '/' ? this.opts.folder : '';
    const note = c.createDiv({ cls: 'nt-note', text: 'You can close this and just type — the note keeps a small “No category yet” reminder.' });
    const row = c.createDiv('nd-modal-row');
    row.createDiv({ cls: 'nt-keys', text: 'Enter / Ctrl+Enter creates · Esc skips' });
    button(row, { text: file ? 'Skip' : 'Cancel', onClick: () => this.close() });
    const go = button(row, { text: file ? 'Save' : 'Create', cls: 'mod-cta', onClick: () => this.submit(name.value, folder.value) });
    const sync = () => {
      const t = this.kind.get() === 'ticket';
      folderField.toggle(!t);
      note.setText(t ? 'Opens the New ticket form with this name as the title.' : 'You can close this and just type — the note keeps a small “No category yet” reminder.');
      go.querySelector('.nd-btn-label').setText(t ? 'Continue' : file ? 'Save' : 'Create');
    };
    c.addEventListener('keydown', (e) => {
      // Enter creates from anywhere in the card (also right after clicking a category pill)
      // (Enter on a focused Skip / Cancel / Create button keeps that button's own action)
      const inFooter = e.target instanceof HTMLElement && e.target.closest('.nd-modal-row');
      if (e.key === 'Enter' && !e.isComposing && !inFooter) {
        e.preventDefault();
        this.submit(name.value, folder.value);
      }
    });
    sync();
    window.setTimeout(() => {
      name.focus();
      name.select();
    }, 20);
  }
  async submit(nameRaw, folderRaw) {
    const name = safeName(nameRaw) || 'Untitled';
    const kind = this.kind.get();
    const cat = this.cat.get();
    this.close();
    const { file } = this.opts;
    if (kind === 'ticket') {
      if (file && !(await this.app.vault.read(file)).trim()) await this.app.fileManager.trashFile(file);
      return this.plugin.ticketService()({ title: name, category: CATS.includes(cat) ? cat : null });
    }
    const props = (fm) => {
      if (kind === 'tasks') fm.tags = [...new Set([...fmTags(fm), 'tasks'])];
      if (CATS.includes(cat)) fm[cat] = true;
      if (cat === 'untracked') fm.untracked = true;
      if (!fm.created) fm.created = dayKey();
    };
    let target = file;
    if (target) {
      const dest = normalizePath(`${folderRaw.trim() && folderRaw.trim() !== '/' ? folderRaw.trim() + '/' : ''}${name}.md`);
      if (dest !== target.path) {
        if (this.app.vault.getAbstractFileByPath(dest)) new Notice('A note with that name already exists — kept the old name');
        else {
          await ensureFolder(this.app, dest.split('/').slice(0, -1).join('/'));
          await this.app.fileManager.renameFile(target, dest);
        }
      }
    } else {
      this.plugin.selfCreated.add('pending');
      try {
        target = await createUnique(this.app, folderRaw.trim() || '/', name, kind === 'tasks' ? '\n- [ ] ' : '\n');
      } finally {
        this.plugin.selfCreated.delete('pending');
      }
    }
    await this.app.fileManager.processFrontMatter(target, (fm) => {
      props(fm);
      reorderProps(fm);
    });
    if (!file) await reusableLeaf(this.app).openFile(target, { active: true, state: { mode: 'source' } });
  }
  onClose() {
    this.contentEl.empty();
  }
}

/** Put known properties in a fixed order; others keep their order after them. */
function reorderProps(fm) {
  const entries = Object.entries(fm);
  for (const [k] of entries) delete fm[k];
  const u = PROP_ORDER.indexOf('untracked');
  const order = [...PROP_ORDER.slice(0, u), ...CATS, ...PROP_ORDER.slice(u)];
  const rank = (k) => {
    const i = order.indexOf(k);
    return i < 0 ? order.length : i;
  };
  entries
    .map((e, i) => [e, i])
    .sort((a, b) => rank(a[0][0]) - rank(b[0][0]) || a[1] - b[1])
    .forEach(([[k, v]]) => (fm[k] = v));
}

class UncategorisedModal extends SuggestModal {
  constructor(plugin, files) {
    super(plugin.app);
    this.files = files;
    this.setPlaceholder('Notes without a category — pick one to open it');
    this.modalEl.addClass('nd-modal');
  }
  getSuggestions(q) {
    q = q.toLowerCase();
    return this.files.filter((f) => f.path.toLowerCase().includes(q));
  }
  renderSuggestion(f, el) {
    el.createDiv({ cls: 'nd-suggest-title', text: f.basename });
    el.createDiv({ cls: 'nd-suggest-meta', text: `${f.parent && f.parent.path !== '/' ? f.parent.path + ' · ' : ''}created ${moment(f.stat.ctime).fromNow()}` });
  }
  onChooseSuggestion(f, evt) {
    openFile(this.app, f, evt);
  }
}

