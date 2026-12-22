/* ---- ticket templates: one note each in <ticket folder>/Templates; the note is the template (issues 49, 51) ---- */
Object.assign(NeonTickets.prototype, {
  /* ---- ticket templates: one note each in <ticket folder>/Templates; the note is the template (issues 49, 51) ---- */
  templateDir() {
    return normalizePath(`${this.ticketRoot()}/Templates`);
  },
  /** New ticket folder (settings): the template notes come along; tickets stay where they are. */
  async setTicketFolder(folder) {
    if (folder === this.settings.ticketFolder) return;
    const notes = (this.templates || []).map((t) => this.templateFile(t)).filter(Boolean);
    this.settings.ticketFolder = folder;
    await this.saveSettings();
    for (const f of notes) await this.moveTo(f, this.templateDir());
    await ensureFolder(this.app, this.templateDir());
    await this.loadTemplates();
  },
  templateFile(tpl) {
    const f = tpl && tpl.path && this.app.vault.getAbstractFileByPath(tpl.path);
    return f instanceof TFile ? f : null;
  },
  /** Read every template note in the folder into this.templates (sorted by name). */
  async loadTemplates() {
    const dir = this.templateDir() + '/';
    const out = [];
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(dir)) continue;
      const tpl = parseTemplateNote(f.basename, await this.app.vault.cachedRead(f));
      if (tpl) out.push({ ...tpl, id: tpl.id || f.path, path: f.path });
    }
    this.templates = out.sort((x, y) => x.name.localeCompare(y.name));
    if (this.tplReady) await this.keepTemplates();
    this.emitSoon();
    return this.templates;
  },
  /* a copy of the template notes outside the vault notes, so notes lost while Neon was not running come back (#94) */
  tplKeepPath() {
    return normalizePath(`${this.app.vault.configDir}/neon-deck-data/neon-tickets-templates.json`);
  },
  async keepTemplates() {
    // an empty folder counts only when the notes were deleted in Obsidian; after a moved or renamed folder it says nothing
    if (!this.templates.length && !this.tplDeleted) return;
    const text = JSON.stringify(this.templates.map(({ path, ...t }) => t));
    if (text === this.tplKept) return;
    const fs = this.app.vault.adapter;
    try {
      const dir = normalizePath(`${this.app.vault.configDir}/neon-deck-data`);
      if (!(await fs.exists(dir))) await fs.mkdir(dir);
      await fs.write(this.tplKeepPath(), text);
      this.tplKept = text;
    } catch (e) {
      console.error('Neon Tickets: could not keep a copy of the templates', e);
    }
  },
  async readKeptTemplates() {
    try {
      const list = JSON.parse(await this.app.vault.adapter.read(this.tplKeepPath()));
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  },
  /** Startup: make the folder (fresh vault), move templates from plugin data into notes once, then read them. */
  async initTemplates() {
    await ensureFolder(this.app, this.templateDir());
    if (!this.settings.templatesMigrated) {
      const have = new Set((await this.loadTemplates()).map((t) => t.id));
      for (const t of this.settings.templates) if (!have.has(t.id)) await this.writeTemplateNote(t);
      // settings.templates stays as it was, as a backup
      this.settings.templatesMigrated = true;
      await this.saveSettings();
    }
    const lost = templatesToRestore(await this.loadTemplates(), await this.readKeptTemplates());
    for (const t of lost) await this.writeTemplateNote({ ...t, steps: [...(t.steps || [])], path: '' });
    if (lost.length) new Notice(`Neon Tickets: ${lost.length} ticket template${lost.length === 1 ? ' was' : 's were'} missing from ${this.templateDir()} and ${lost.length === 1 ? 'was' : 'were'} restored.`);
    this.tplReady = true;
    await this.loadTemplates();
  },
  /** Write a template's note: its own note, or a new one (an old export snapshot with that name is replaced). */
  async writeTemplateNote(tpl) {
    const dir = this.templateDir();
    const md = templateMarkdown(tpl);
    let f = this.templateFile(tpl);
    // an existing note is renamed where it is (its folder may differ from a changed ticket folder)
    const want = normalizePath(`${f ? f.parent.path : dir}/${safeName(tpl.name) || 'Ticket template'}.md`);
    if (f && f.path !== want) {
      if (this.app.vault.getAbstractFileByPath(want)) new Notice(`A template named “${tpl.name}” already exists; the old name was kept.`);
      else await this.app.fileManager.renameFile(f, want);
    }
    if (!f) {
      const old = this.app.vault.getAbstractFileByPath(want);
      if (old instanceof TFile && /^type:\s*ticket-template-export\s*$/m.test(await this.app.vault.read(old))) f = old;
    }
    if (f) await writeNote(this.app, f, (old) => mergeTemplateNote(old, tpl)); // hand edits in the note stay
    else f = await createUnique(this.app, dir, safeName(tpl.name) || 'Ticket template', md);
    return f;
  },
  async saveTemplate(tpl) {
    const f = await this.writeTemplateNote(tpl);
    // use what was just saved: an open note is written to its editor first, so the file on disk lags behind;
    // the folder watcher reloads from disk once Obsidian has saved it
    const list = (this.templates || []).filter((x) => x.id !== tpl.id);
    list.push({ ...tpl, steps: [...tpl.steps], name: f.basename, path: f.path });
    this.templates = list.sort((x, y) => x.name.localeCompare(y.name));
    this.emitSoon();
  },
  async deleteTemplate(id) {
    const f = this.templateFile((this.templates || []).find((x) => x.id === id));
    if (f) await this.app.fileManager.trashFile(f);
    await this.loadTemplates();
  },
  async duplicateTemplate(id) {
    const tpl = (this.templates || []).find((x) => x.id === id);
    if (tpl) await this.saveTemplate({ ...tpl, steps: [...tpl.steps], id: newTemplateId(), name: `${tpl.name} copy`, path: '' });
  },
  /** A ticket's steps, description and priority as a new template, opened for editing first (issue 50). */
  async templateFromTicket(t) {
    const text = await this.app.vault.read(t.file);
    const lines = stripFrontmatter(text).split('\n');
    const d = findSection(lines, 'description');
    const dueDays = t.due && t.created ? Math.max(0, t.due.clone().startOf('day').diff(t.created.clone().startOf('day'), 'days')) : null;
    new TemplateModal(this, {
      id: newTemplateId(),
      name: t.title.replace(/^.*? · /, ''),
      steps: parseTicketBody(lines.join('\n')).steps.map((s) => s.text),
      description: d ? lines.slice(d[0] + 1, d[1]).join('\n').trim() : '',
      priority: t.priority || 'normal',
      dueDays,
    }, true).open();
  },
});
