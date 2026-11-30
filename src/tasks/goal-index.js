/* ---- Notes linked to a goal by tag: #goal/<slug> inline or in frontmatter tags (2.5.0 item 4) ---- */
/** Goal slugs a note is tagged with (lower-case; #Goal/x and #goal/x are the same goal). */
function goalSlugsOf(cache) {
  const out = new Set();
  for (const t of (cache && getAllTags(cache)) || []) {
    const l = t.toLowerCase();
    if (l.startsWith('#goal/') && l.length > 6) out.add(l.slice(6));
  }
  return out;
}

Object.assign(NeonTasks.prototype, {
  /** One full scan when Obsidian has read the vault; after that only the changed note is looked at. */
  goalIndexStart() {
    this.gIdx = { bySlug: new Map(), byPath: new Map() };
    const mc = this.app.metadataCache;
    const build = () => {
      this.gIdx = { bySlug: new Map(), byPath: new Map() };
      for (const f of this.app.vault.getMarkdownFiles()) this.goalIndexFile(f, mc.getFileCache(f), true);
      this.goalNotify();
    };
    build();
    // on a big vault the cache may still be filling at layout-ready: scan once more when it is complete
    const ref = mc.on('resolved', () => (mc.offref(ref), build()));
    this.registerEvent(ref);
    this.registerEvent(mc.on('changed', (f, _d, cache) => this.goalIndexFile(f, cache)));
    this.registerEvent(mc.on('deleted', (f) => this.goalIndexFile(f, null)));
    this.registerEvent(
      this.app.vault.on('rename', (f, old) => {
        const slugs = this.gIdx.byPath.get(old);
        if (!slugs) return;
        this.goalIndexSet(old, new Set());
        this.goalIndexSet(f.path, slugs);
        this.goalNotify();
      }),
    );
  },
  goalIndexFile(f, cache, quiet) {
    if (!this.gIdx || (f.extension && f.extension !== 'md')) return;
    const now = goalSlugsOf(cache);
    const was = this.gIdx.byPath.get(f.path) || new Set();
    if (now.size === was.size && [...now].every((s) => was.has(s))) return;
    this.goalIndexSet(f.path, now);
    if (!quiet) this.goalNotify();
  },
  goalIndexSet(path, slugs) {
    const { bySlug, byPath } = this.gIdx;
    for (const s of byPath.get(path) || []) {
      const set = bySlug.get(s);
      if (set && (set.delete(path), !set.size)) bySlug.delete(s);
    }
    if (slugs.size) byPath.set(path, slugs);
    else byPath.delete(path);
    for (const s of slugs) {
      if (!bySlug.has(s)) bySlug.set(s, new Set());
      bySlug.get(s).add(path);
    }
  },
  /** Notes tagged with this goal, newest first. */
  goalNotes(g) {
    const paths = (this.gIdx && this.gIdx.bySlug.get(String(g.slug).toLowerCase())) || [];
    const out = [];
    for (const p of paths) {
      const f = this.app.vault.getAbstractFileByPath(p);
      if (f instanceof TFile) out.push(f);
    }
    return out.sort((a, b) => b.stat.mtime - a.stat.mtime);
  },
  /** When a note was made: `created` property, else the file's creation time (same rule as the deck's cards). */
  noteCreated(f) {
    const fm = (this.app.metadataCache.getFileCache(f) || {}).frontmatter || {};
    const v = fm.created ?? fm.Created ?? fm['date created'] ?? fm.date_created;
    const m = v != null && v !== '' ? moment(String(v), [moment.ISO_8601, 'YYYY-MM-DD HH:mm', 'YYYY-MM-DD', 'DD.MM.YYYY'], true) : null;
    return m && m.isValid() ? m.valueOf() : f.stat.ctime;
  },
});
