Object.assign(NeonDeck.prototype, {
  /* pins & seen -------------------------------------------------------------- */
  async togglePin(path) {
    const pins = this.settings.pinnedFolders;
    const i = pins.indexOf(path);
    if (i >= 0) pins.splice(i, 1);
    else pins.push(path);
    await this.saveSettings();
    this.app.workspace.trigger('neon-deck:pins-changed');
  },
  /** Pinned notes of one folder were dragged into a new order (issue 80): theirs go first, other folders' keep theirs. */
  async setPinOrder(paths) {
    this.settings.pinOrder = [...paths, ...this.settings.pinOrder.filter((p) => !paths.includes(p))];
    await this.saveSettings();
    this.app.workspace.trigger('neon-deck:pins-changed');
  },
  /** A folder was renamed or moved: its pins and icon colours (and those of folders inside it) follow. */
  async renamePins(oldPath, newPath) {
    let hit = false;
    const move = (p) => (p === oldPath || p.startsWith(oldPath + '/') ? ((hit = true), newPath + p.slice(oldPath.length)) : p);
    this.settings.pinnedFolders = this.settings.pinnedFolders.map(move);
    this.settings.pinOrder = this.settings.pinOrder.map(move);
    this.settings.sideOpen = this.settings.sideOpen.map(move);
    const cols = this.settings.folderColors;
    for (const k of Object.keys(cols)) {
      const nk = move(k);
      if (nk !== k) ((cols[nk] = cols[k]), delete cols[k]);
    }
    if (!hit) return;
    await this.saveSettings();
    this.app.workspace.trigger('neon-deck:pins-changed');
  },
  /** A folder was deleted: a new one with the same name must not get its pins, colours or open state. */
  async dropFolder(path) {
    const s = this.settings;
    const gone = (p) => p === path || p.startsWith(path + '/');
    if (![...s.pinnedFolders, ...s.pinOrder, ...s.sideOpen, ...Object.keys(s.folderColors)].some(gone)) return;
    for (const k of ['pinnedFolders', 'pinOrder', 'sideOpen']) s[k] = s[k].filter((p) => !gone(p));
    for (const k of Object.keys(s.folderColors)) if (gone(k)) delete s.folderColors[k];
    await this.saveSettings();
    this.app.workspace.trigger('neon-deck:pins-changed');
  },
  /** Icon colour of one folder; null goes back to the category colour. */
  async setFolderColor(path, color) {
    if (color && FOLDER_COLOR_RE.test(color)) this.settings.folderColors[path] = color;
    else delete this.settings.folderColors[path];
    await this.saveSettings();
    this.app.workspace.trigger('neon-deck:pins-changed'); // cards views redraw on it
  },
  markSeen(path, quiet) {
    this.settings.seen[path] = Date.now();
    this.saveSoon();
    if (!quiet) this.app.workspace.trigger('neon-deck:seen-changed');
  },

  /** Excluded folders/files (settings + other Neon plugins). Cached briefly: isExcluded runs once per note in vault scans. */
  excludedPaths() {
    const now = Date.now();
    if (!this._ex || now - this._exAt > 2000) {
      const ex = this.settings.excludeFolders.split(',').map((x) => normalizePath(x.trim())).filter((x) => x && x !== '/');
      for (const fn of this.excludes.values()) {
        try {
          ex.push(...(fn() || []).map(normalizePath));
        } catch (e) {
          console.error('Neon Deck exclude', e);
        }
      }
      this._ex = ex;
      this._exAt = now;
    }
    return this._ex;
  },
  isExcluded(f) {
    return this.excludedPaths().some((p) => f.path === p || f.path.startsWith(p + '/'));
  },
  currentFolder() {
    const f = this.app.workspace.getActiveFile();
    return f && f.parent ? f.parent.path : '/';
  },

  bindFileMouse(el, file, hoverParent) {
    el.addEventListener('click', (e) => {
      if (e.button !== 0) return;
      const pop = !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && this.services.get('ticketClick');
      if (pop && pop(file)) return;
      openFile(this.app, file, e);
    });
    el.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        openFile(this.app, file, { ctrlKey: true });
      }
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.fileMenu(file, e);
    });
    if (hoverParent && !(hoverParent instanceof CardsView)) {
      el.addEventListener('mouseover', (e) => {
        this.app.workspace.trigger('hover-link', {
          event: e,
          source: hoverParent.getViewType ? hoverParent.getViewType() : VIEW_DASH,
          hoverParent,
          targetEl: el,
          linktext: file.path,
        });
      });
    }
    el.setAttr('draggable', 'true');
    el.addEventListener('dragstart', (e) => {
      this.dragging = file;
      this.setDragData(e, file);
    });
    el.addEventListener('dragend', () => (this.dragging = null));
  },
  /** Plain browser drag data: a link in the user's link style for files (a note inserts it as is), the path for folders.
   *  No text/uri-list: with one, the editor wraps the text in a [text](url) link. */
  setDragData(e, item) {
    const dt = e.dataTransfer;
    if (!dt) return;
    const active = this.app.workspace.getActiveFile();
    dt.setData('text/plain', item instanceof TFile ? this.app.fileManager.generateMarkdownLink(item, active ? active.path : '') : item.path);
    dt.effectAllowed = 'all';
  },
  /** A vault file or folder from a path, [[link]] or obsidian://open URL (as Obsidian's file list drags them), or null. */
  vaultItemOf(s) {
    s = (s || '').trim();
    const url = s.match(/^obsidian:\/\/open\?(.*)$/);
    if (url) s = new URLSearchParams(url[1]).get('file') || '';
    else s = s.replace(/^!?\[\[([^\]|#]+).*\]\]$/, '$1');
    if (!s) return null;
    const v = this.app.vault;
    return v.getAbstractFileByPath(normalizePath(s)) || v.getAbstractFileByPath(normalizePath(s + '.md')) || this.app.metadataCache.getFirstLinkpathDest(s, '') || null;
  },
  /** Vault items in a drop (only readable on drop, not while dragging over). */
  droppedItems(dt) {
    const raw = (dt && (dt.getData('text/uri-list') || dt.getData('text/plain'))) || '';
    const lines = raw.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
    const items = lines.map((l) => this.vaultItemOf(l));
    return lines.length && items.every(Boolean) ? items : [];
  },
  fileMenu(file, e, extra) {
    const menu = new Menu();
    if (file instanceof TFile) {
      menu.addItem((i) => i.setTitle('Open in new tab').setIcon('file-plus').onClick(() => openFile(this.app, file, { ctrlKey: true })));
      menu.addItem((i) => i.setTitle('Open to the right').setIcon('separator-vertical').onClick(() => openFile(this.app, file, { shiftKey: true })));
    }
    if (extra) extra(menu);
    menu.addSeparator();
    menu.addItem((i) => i.setTitle('Rename…').setIcon('pencil').onClick(() => this.promptRename(file)));
    menu.addItem((i) => {
      i.setTitle('Delete').setIcon('trash-2').onClick(() => this.confirmDelete(file));
      if (i.setWarning) i.setWarning(true);
    });
    menu.addSeparator();
    this.app.workspace.trigger('file-menu', menu, file, 'neon-deck');
    menu.showAtMouseEvent(e);
  },
  promptRename(file) {
    const base = file instanceof TFile ? file.basename : file.name;
    new PromptModal(this.app, {
      title: 'Rename',
      value: base,
      cta: 'Rename',
      onSubmit: async (v) => {
        const name = safeName(v);
        if (!name || name === base) return;
        const parent = file.parent && file.parent.path !== '/' ? file.parent.path + '/' : '';
        const np = normalizePath(parent + name + (file instanceof TFile ? `.${file.extension}` : ''));
        if (this.app.vault.getAbstractFileByPath(np)) return new Notice('Something with that name already exists');
        await this.app.fileManager.renameFile(file, np);
      },
    }).open();
  },
  confirmDelete(file) {
    new ConfirmModal(this.app, {
      title: 'Move to trash?',
      text: `“${file.name}”${file instanceof TFolder ? ' and everything inside it' : ''} will be moved to the trash.`,
      cta: 'Move to trash',
      onConfirm: () => this.app.fileManager.trashFile(file),
    }).open();
  },
  async moveTo(f, dest) {
    if (f instanceof TFolder && (dest === f.path || dest.startsWith(f.path + '/'))) return new Notice('A folder can’t be moved into itself');
    const np = normalizePath((dest === '/' ? '' : dest + '/') + f.name);
    if (this.app.vault.getAbstractFileByPath(np)) return new Notice('Something with that name already exists there');
    await this.app.fileManager.renameFile(f, np);
    new Notice(`Moved “${f.name}” → ${dest === '/' ? 'vault root' : dest}`);
  },
  /** Files dropped from the computer (PDF, DOCX, images, …): copied into dest; a taken name gets a number, nothing is overwritten. */
  async importFiles(dt, dest) {
    const where = dest === '/' ? 'vault root' : dest;
    // read entries now: the drop's data is gone after the first await
    const entries = Array.from(dt.items || []).filter((it) => it.kind === 'file').map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry());
    const files = Array.from(dt.files);
    let n = 0;
    const free = async (dir, name) => {
      const dot = name.lastIndexOf('.');
      const base = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : '';
      let np = normalizePath(dir + name);
      for (let k = 1; await this.app.vault.adapter.exists(np); k++) np = normalizePath(`${dir}${base} ${k}${ext}`);
      return np;
    };
    const addFile = async (f, dir, inFolder) => {
      try {
        const np = await free(dir, f.name);
        // files of a dropped folder stay where they are: Neon Write's image mover skips these paths
        if (inFolder) (this.placed || (this.placed = new Set())).add(np);
        await this.app.vault.createBinary(np, await f.arrayBuffer());
        n++;
      } catch (err) {
        console.error('Neon Deck: could not add', f.name, err);
        new Notice(`Could not add “${f.name}”`);
      }
    };
    // a dropped folder comes in with everything inside it (issue 55); an existing name gets a number
    const addDir = async (entry, dir) => {
      const path = await free(dir, entry.name);
      await this.app.vault.createFolder(path);
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const c of batch) {
          if (c.isDirectory) await addDir(c, path + '/');
          else await addFile(await new Promise((res, rej) => c.file(res, rej)), path + '/', true);
        }
      }
    };
    const dir = dest === '/' ? '' : dest + '/';
    for (const [i, f] of files.entries()) {
      try {
        if (entries[i] && entries[i].isDirectory) await addDir(entries[i], dir);
        else await addFile(f, dir);
      } catch (err) {
        console.error('Neon Deck: could not add', f.name, err);
        new Notice(`Could not add “${f.name}”`);
      }
    }
    if (n) new Notice(`Added ${n} file${n === 1 ? '' : 's'} → ${where}`);
  },

  /* file creation --------------------------------------------------------- */
  newNote(folder) {
    const svc = this.services.get('newNote');
    if (svc) return svc(folder || '/');
    new PromptModal(this.app, {
      title: 'New note',
      placeholder: 'Untitled',
      cta: 'Create',
      onSubmit: async (v) => {
        const f = await createUnique(this.app, folder, v || 'Untitled', '');
        await reusableLeaf(this.app).openFile(f, { active: true, state: { mode: 'source' } });
      },
    }).open();
  },
  newFolder(parent) {
    new PromptModal(this.app, {
      title: 'New folder',
      placeholder: 'Folder name',
      cta: 'Create',
      onSubmit: async (v) => {
        const name = safeName(v);
        if (!name) return;
        const p = normalizePath((parent && parent !== '/' ? parent + '/' : '') + name);
        if (this.app.vault.getAbstractFileByPath(p)) return new Notice('That folder already exists');
        await this.app.vault.createFolder(p);
      },
    }).open();
  },
  async openToday() {
    await runSafe(async () => openFile(this.app, await ensureToday(this.app)), 'Could not open today’s note');
  },

  /* vault data ------------------------------------------------------------- */
  collectVaultData() {
    const app = this.app;
    const md = app.vault.getMarkdownFiles().filter((f) => !this.isExcluded(f));
    const rl = app.metadataCache.resolvedLinks;
    const incoming = new Set();
    let links = 0;
    for (const src in rl)
      for (const dst in rl[src]) {
        links += rl[src][dst];
        incoming.add(dst);
      }
    const orphans = md.filter((f) => !incoming.has(f.path) && !(rl[f.path] && Object.keys(rl[f.path]).length));
    const startToday = moment().startOf('day').valueOf();
    const editedToday = md.filter((f) => f.stat.mtime >= startToday);
    return { md, links, orphans, editedToday };
  },
  async totalWords(md) {
    let total = 0;
    let reads = 0;
    for (const f of md) {
      if (this.app.vault.getAbstractFileByPath(f.path) !== f) continue; // deleted since the list was made
      const c = this.wordCache.get(f.path);
      if (c && c.mtime === f.stat.mtime) {
        total += c.words;
        continue;
      }
      const text = await this.app.vault.cachedRead(f).catch(() => null);
      if (text === null) continue;
      const words = countWords(text);
      this.wordCache.set(f.path, { mtime: f.stat.mtime, words });
      total += words;
      if (++reads % 500 === 0) await new Promise((r) => window.setTimeout(r)); // big vaults: let Obsidian breathe
    }
    return total;
  },
});
