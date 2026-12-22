/* ---- moving tickets to the trash: one ticket (issue 100) or all done ones ---- */
/** The checkbox both dialogs share; returns () => checked. */
function withFilesBox(el) {
  const label = el.createEl('label', { cls: 'tk-clear-extra' });
  const box = label.createEl('input', { attr: { type: 'checkbox' } });
  box.checked = true;
  label.appendText(' Also screenshots and exported reports');
  return () => box.checked;
}

class DeleteTicketModal extends Modal {
  constructor(plugin, t) {
    super(plugin.app);
    this.plugin = plugin;
    this.t = t;
  }
  onOpen() {
    const { plugin: p, t, contentEl: c } = this;
    this.modalEl.addClass('nd-modal', 'tk-clear-modal');
    this.titleEl.setText('Delete ticket?');
    c.createEl('p', { text: `“${t.id ? t.id + ' · ' : ''}${t.title}” goes to the system trash (you can restore it from there). Time logged in Neon Time stays.` });
    const withFiles = withFilesBox(c);
    const row = c.createDiv('nd-modal-row');
    button(row, { text: 'Cancel', onClick: () => this.close() });
    button(row, {
      text: 'Delete ticket',
      cls: 'mod-warning',
      onClick: () => {
        const files = withFiles();
        this.close();
        runSafe(() => p.trashTickets([t], files), 'Could not delete the ticket');
      },
    });
  }
  onClose() {
    this.contentEl.empty();
  }
}

/** Clear done tickets: all of them, or only those finished before this month. They go to the system trash. */
class ClearDoneModal extends Modal {
  constructor(plugin, done) {
    super(plugin.app);
    this.plugin = plugin;
    this.done = done;
  }
  onOpen() {
    const p = this.plugin;
    this.modalEl.addClass('nd-modal', 'tk-clear-modal');
    this.titleEl.setText('Clear done tickets');
    const c = this.contentEl;
    const monthStart = moment().startOf('month');
    const finished = (t) => (t.completed ? t.completed : moment(t.file.stat.mtime));
    const sets = {
      before: this.done.filter((t) => finished(t).isBefore(monthStart)),
      all: this.done,
    };
    const what = c.createDiv('tk-field');
    what.createDiv({ cls: 'tk-label', text: 'Which tickets' });
    const choice = pills(
      what,
      [
        ['before', `Finished before ${monthStart.format('MMMM')} (${sets.before.length})`],
        ['all', `All done (${sets.all.length})`],
      ],
      sets.before.length ? 'before' : 'all',
      () => sync(),
      'tk-chips',
    );
    const withFiles = withFilesBox(c);
    const info = c.createEl('p', { cls: 'tk-faint' });
    const row = c.createDiv('nd-modal-row');
    button(row, { text: 'Cancel', onClick: () => this.close() });
    const go = button(row, {
      text: 'Move to trash',
      cls: 'mod-warning',
      onClick: async () => {
        const list = sets[choice.get()] || [];
        if (!list.length) return;
        this.close();
        await runSafe(() => p.trashTickets(list, withFiles()), 'Could not clear the tickets');
      },
    });
    const sync = () => {
      const n = (sets[choice.get()] || []).length;
      go.toggleClass('is-disabled', !n);
      info.setText(n ? `${n} ticket${n === 1 ? '' : 's'} go${n === 1 ? 'es' : ''} to the system trash (you can restore them from there). The “done in …” counter counts them no more; time logged in Neon Time stays.` : 'Nothing to clear for this choice.');
    };
    sync();
  }
  onClose() {
    this.contentEl.empty();
  }
}

Object.assign(NeonTickets.prototype, {
  /** Every exported report: { file, ticket: path of the ticket when it was exported }. */
  allReports() {
    const dir = normalizePath(`${this.ticketRoot()}/Exports`) + '/';
    const of = (f) => ((this.app.metadataCache.getFileCache(f) || {}).frontmatter || {}).ticket;
    return this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(dir) && of(f)).map((file) => ({ file, ticket: String(of(file)) }));
  },
  /** Reports of one ticket. It may have moved since (filed as done): then its file name must fit, and fit only it. */
  reportsOf(t, reports) {
    const base = (p) => p.split('/').pop();
    const only = this.collectTickets().filter((x) => x.file.name === t.file.name).length <= 1;
    return reports
      .filter((r) => r.ticket === t.file.path || (only && base(r.ticket) === t.file.name && !this.app.vault.getAbstractFileByPath(r.ticket)))
      .map((r) => r.file);
  },
  /** Move tickets (and optionally their screenshots and reports) to the system trash; tidy empty Done folders. */
  async trashTickets(list, withFiles) {
    const reports = withFiles ? this.allReports() : [];
    const files = new Set();
    for (const t of list) {
      if (withFiles) {
        const b = parseTicketBody(stripFrontmatter(await this.app.vault.cachedRead(t.file)));
        for (const shot of b.shots) {
          const f = this.app.metadataCache.getFirstLinkpathDest(shot.link, t.file.path);
          if (f) files.add(f);
        }
        for (const f of this.reportsOf(t, reports)) files.add(f);
      }
      files.add(t.file);
    }
    // a screenshot or report another note still links stays (only the cleared tickets' own files go)
    const from = list.map((t) => t.file.path);
    for (const f of [...files]) if (!from.includes(f.path) && this.linkedElsewhere(f, from)) files.delete(f);
    let n = 0;
    for (const f of files) {
      try {
        await this.app.vault.trash(f, true);
        n++;
      } catch (e) {
        console.error('Neon Tickets: could not trash', f.path, e);
      }
    }
    // empty month folders under Done/ go too
    const done = this.app.vault.getAbstractFileByPath(this.doneRoot());
    if (done && done.children) for (const d of [...done.children]) if (d.children && !d.children.length) await this.app.vault.trash(d, true);
    this.cache = null;
    this.emitSoon();
    new Notice(`Deleted ${list.length} ticket${list.length === 1 ? '' : 's'}${n > list.length ? ` and ${n - list.length} file${n - list.length === 1 ? '' : 's'}` : ''} (system trash)`);
  },
});
