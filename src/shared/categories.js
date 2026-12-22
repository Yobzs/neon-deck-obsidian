/* ---- Time categories (2.5.0 item 8). One live list for every module: CATS, TIME_CATS, CAT_LABEL and CAT_SHORT
   are changed in place by setCats(), which only Neon Time calls (on load, on a settings change, and with null on
   unload = back to the four built-ins). Listen to 'neon:categories-changed' to redraw lists built once. ---- */
const CAT_BUILTIN = [
  { id: 'projects', label: 'Projects', short: 'Proj' },
  { id: 'school', label: 'School' },
  { id: 'admin', label: 'Admin' },
  { id: 'operations', label: 'Operations' },
];
const CATS = CAT_BUILTIN.map((c) => c.id);
const TIME_CATS = [...CATS, 'other'];
/** Old category names still read from notes and saved data. */
const CAT_ALIAS = { ops: 'operations' };
const normCat = (c) => (c == null ? c : CAT_ALIAS[String(c).toLowerCase()] || c);
const CAT_LABEL = { projects: 'Projects', school: 'School', admin: 'Admin', operations: 'Operations', other: 'Other', untracked: 'Untracked' };
const CAT_SHORT = { projects: 'Proj', school: 'School', admin: 'Admin', operations: 'Operations' };
/** A custom category without its own colour falls back to the "other" colour. */
const catColor = (c) => (CATS.includes(c) ? `var(--nd-cat-${c}, var(--nd-cat-other))` : 'var(--nd-cat-other)');
/** Where tickets and new time entries go when nothing else is set. */
const defaultCat = () => (CATS.includes('operations') ? 'operations' : CATS[0]);
const CAT_MAX = 12;
const CAT_ID_RE = /^[a-z][a-z0-9_-]{0,23}$/;
/** Ids a category can't take: special time buckets and note properties Neon already uses. */
const CAT_RESERVED = new Set([
  'other', 'untracked', 'break', 'over', 'overtime', 'total', 'target', 'synced', 'date', 'category', 'ops', 'tag', 'tags', 'cssclasses',
  'type', 'title', 'ticket', 'status', 'priority', 'aliases', 'created', 'due', 'remind', 'completed', 'waiting_on', 'follow_up',
  'waiting_since', 'jira', 'cover', 'goal', 'tasks', 'publish', 'permalink',
]);
/** Colours for new categories, picked in order (the first one no other category uses). */
const CAT_PALETTE = ['#3fb950', '#f778ba', '#ff8c42', '#2dd4bf', '#8b949e', '#a371f7', '#39a5c9', '#e5534b']; // built-ins' hues last
/** Id for a new category from its label: lower-case a-z, 0-9, '-', '_'; starts with a letter; never taken or reserved. */
function catIdFor(label, taken) {
  const base =
    String(label || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[^a-z]+/, '')
      .replace(/-+$/, '')
      .slice(0, 20) || 'cat';
  let id = base;
  for (let n = 2; taken.has(id) || CAT_RESERVED.has(id); n++) id = `${base}-${n}`;
  return id;
}
/** A saved list made safe (data.json can be edited by hand): bad, reserved and repeated ids dropped, at most CAT_MAX. */
function cleanCats(list) {
  const out = [];
  const seen = new Set();
  for (const c of Array.isArray(list) ? list : []) {
    const id = c && String(c.id || '').toLowerCase();
    if (!id || !CAT_ID_RE.test(id) || CAT_RESERVED.has(id) || seen.has(id) || out.length >= CAT_MAX) continue;
    seen.add(id);
    const label = String(c.label || '').trim() || id;
    out.push({ id, label: label.slice(0, 40), color: /^#[0-9a-f]{3,8}$/i.test(c.color || '') ? c.color : '' });
  }
  return out.length ? out : CAT_BUILTIN.map((c) => ({ id: c.id, label: c.label, color: '' }));
}
/** Make `list` the categories everywhere (null = the four built-ins). Returns the cleaned list. */
function setCats(list) {
  const L = cleanCats(list);
  for (const k of Object.keys(CAT_LABEL)) if (k !== 'other' && k !== 'untracked') delete CAT_LABEL[k];
  for (const k of Object.keys(CAT_SHORT)) delete CAT_SHORT[k];
  CATS.splice(0, CATS.length, ...L.map((c) => c.id));
  TIME_CATS.splice(0, TIME_CATS.length, ...CATS, 'other');
  for (const c of L) {
    const b = CAT_BUILTIN.find((x) => x.id === c.id && x.label === c.label);
    CAT_LABEL[c.id] = c.label;
    CAT_SHORT[c.id] = b && b.short ? b.short : c.label.length > 12 ? c.label.slice(0, 11) + '…' : c.label;
  }
  return L;
}
/**
 * Time category of a note: first checked checkbox property (one of cats(); old `ops` still counts),
 * else a short tag with the same name, else the default category for tickets.
 * Returns 'untracked' for `untracked: true`, or null when nothing is set.
 */
function noteCategory(cache) {
  const fm = (cache && cache.frontmatter) || {};
  const tags = cache ? (getAllTags(cache) || []).map((t) => normCat(t.slice(1).toLowerCase())) : [];
  if (isTrue(fm.untracked) || isTrue(fm.Untracked) || tags.includes('untracked')) return 'untracked';
  for (const c of CATS) if (isTrue(fm[c])) return c;
  for (const [old, c] of Object.entries(CAT_ALIAS)) if (isTrue(fm[old]) && CATS.includes(c)) return c;
  if (typeof fm.category === 'string') {
    const c = normCat(fm.category.toLowerCase());
    if (CATS.includes(c)) return c;
  }
  for (const c of CATS) if (tags.includes(c)) return c;
  if (isTicketCache(cache)) return defaultCat();
  return null;
}
function fileCategory(app, file) {
  return file instanceof TFile && file.extension === 'md' ? noteCategory(app.metadataCache.getFileCache(file)) : null;
}
