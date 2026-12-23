/* ---- plugin ------------------------------------------------------------- */
class NeonWrite extends Plugin {
  async onload() {
    this.settings = Object.assign({}, NW_DEFAULTS, (await this.loadData()) || {});
    this.registerEditorSuggest(new SlashSuggest(this));
    // tell other Neon plugins they can add slash items now (they also check on their own load)
    this.addCommand({ id: 'insert-table', name: 'Insert table…', editorCallback: (ed) => this.openTablePicker(ed) });
    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor) => {
        menu.addItem((i) => i.setTitle('Insert table…').setIcon('table').onClick(() => this.openTablePicker(editor)));
      }),
    );

    this.toolbar = new SelectionToolbar(this);
    this.register(() => this.toolbar.destroy());
    const later = () => window.setTimeout(() => this.toolbar.update(), 10);
    onEveryDoc(this, 'mouseup', later);
    onEveryDoc(this, 'keyup', (e) => (e.shiftKey || e.key === 'Shift' || (e.ctrlKey && e.key === 'a') ? later() : this.toolbar.hide()));
    onEveryDoc(this, 'scroll', () => this.toolbar.hide(), true);
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.toolbar.hide()));

    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.mountNotePattern()));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.mountNotePattern()));
    this.registerEvent(this.app.workspace.on('neon-deck:core-ready', () => this.mountNotePattern()));
    this.registerEvent(this.app.workspace.on('neon-deck:core-unloaded', () => this.unmountNotePattern()));
    this.app.workspace.onLayoutReady(() => {
      this.mountNotePattern();
      // registered after startup: Obsidian fires 'create' for every file while it loads the vault
      this.registerEvent(this.app.vault.on('create', (f) => this.onCreate(f)));
    });
    if (cmState) {
      // locked callouts: refuse the user's own edits inside them (typing, delete, paste, drag, undo);
      // background writes from other plugins have no user event and pass, so editor and file never disagree
      this.registerEditorExtension(
        cmState.EditorState.transactionFilter.of((tr) => {
          if (!tr.docChanged || tr.isUserEvent('neon.lock')) return tr;
          const ev = tr.annotation(cmState.Transaction.userEvent);
          if (!ev || !/^(input|delete|move|undo|redo)/.test(ev)) return tr;
          const ranges = lockedRanges(tr.startState.doc);
          if (!ranges.length) return tr;
          let hit = false;
          tr.changes.iterChangedRanges((a, b) => (hit = hit || ranges.some(([f, t]) => a <= t && b >= f)));
          if (!hit) return tr;
          this.shakeLocks();
          return [];
        }),
      );
      // the cursor can't land in a locked callout (arrow keys, Home/End, Page Up/Down, clicks): it hops over it
      this.registerEditorExtension(
        cmState.EditorState.transactionFilter.of((tr) => {
          // untagged moves count too: Obsidian's own clicks on rendered widgets set the cursor without a user event (issue 47)
          if (!tr.selection || tr.docChanged || (tr.annotation(cmState.Transaction.userEvent) && !tr.isUserEvent('select'))) return tr;
          const ranges = lockedRanges(tr.newDoc);
          if (!ranges.length) return tr;
          const old = tr.startState.selection.main.head;
          let hit = false;
          const sel = tr.selection.ranges.map((r) => {
            const lock = ranges.find(([f, t]) => r.head >= f && r.head <= t);
            if (!lock) return r;
            hit = true;
            let h = r.head >= old ? lock[1] + 1 : lock[0] - 1; // past the callout, in the direction of the move
            // callout at the very start or end: a cursor stays put, a selection (Ctrl+A) still reaches the edge
            if (h < 0 || h > tr.newDoc.length) h = r.empty ? old : Math.max(0, Math.min(h, tr.newDoc.length));
            return cmState.EditorSelection.range(r.empty ? h : r.anchor, h);
          });
          return hit ? [tr, { selection: cmState.EditorSelection.create(sel, tr.selection.mainIndex), sequential: true }] : tr;
        }),
      );
      this.registerMarkdownPostProcessor((el, ctx) => {
        for (const c of el.matches('.callout') ? [el] : el.querySelectorAll('.callout')) this.addLock(c, ctx);
        for (const m of el.querySelectorAll('.math-block')) this.addMathLock(m, ctx, el);
      });
      // page breaks in Live Preview: a click doesn't open their HTML source; arrow keys still reach them to delete (issue 74)
      const pbGuard = (e) => {
        const w = e.target.closest && e.target.closest('.cm-html-embed');
        if (!w || !w.querySelector(':scope > .nw-pagebreak')) return;
        e.preventDefault();
        e.stopPropagation();
      };
      onEveryDoc(this, 'mousedown', pbGuard, true);
      onEveryDoc(this, 'click', pbGuard, true);
      // Live Preview draws math as widgets without post-processing; give each a lock as it appears
      if (cmView) this.registerEditorExtension(cmView.EditorView.updateListener.of((u) => u.view.contentDOM.querySelectorAll('.math-block').forEach((m) => this.addMathLock(m, null, null, u.view))));
      this.addCommand({
        id: 'toggle-callout-lock',
        name: 'Lock / unlock the callout or math block under the cursor',
        editorCallback: (ed) => {
          const doc = ed.cm.state.doc;
          const cur = ed.getCursor().line;
          let n = cur + 1;
          while (n > 1 && !CALLOUT_HEAD_RE.test(doc.line(n).text) && /^\s*>/.test(doc.line(n - 1).text)) n--;
          if (CALLOUT_HEAD_RE.test(doc.line(n).text)) return void this.lockLine(ed.cm, doc.line(n));
          // a locked block can't hold the cursor, so the line just above or below it counts too
          const blk = mathBlocks(doc.toString().split('\n')).find(([a, b]) => cur >= a - 1 && cur <= b + 1);
          if (!blk || !this.lockLine(ed.cm, doc.line(blk[0] + 1))) new Notice('The cursor is not in a callout or math block');
        },
      });
    }
    this.registerMarkdownPostProcessor((el, ctx) => {
      for (const t of el.querySelectorAll('table')) {
        if (t.textContent.includes('<')) mergeTable(t);
        this.resizable(t, ctx.sourcePath);
      }
    });
    // Live Preview draws tables as widgets the post processor never sees
    if (cmView) this.registerEditorExtension(cmView.EditorView.updateListener.of((u) => {
      const v = u.view;
      if (v.nwSizeRaf) return; // several updates in one frame: size the tables once
      v.nwSizeRaf = window.requestAnimationFrame(() => {
        v.nwSizeRaf = 0;
        this.sizeEditorTables(v);
      });
    }));
    this.settings.tableWidths = { ...(this.settings.tableWidths || {}) }; // own copy, never the shared default
    this.registerEvent(
      this.app.vault.on('rename', (f, old) => {
        const w = this.settings.tableWidths;
        if (Object.keys(w).some((k) => k === old || k.startsWith(old + '/'))) (this.settings.tableWidths = renameWidthKeys(w, old, f.path)), this.saveSoon();
      }),
    );
    this.registerEvent(this.app.vault.on('delete', (f) => f.path in this.settings.tableWidths && (delete this.settings.tableWidths[f.path], this.saveSoon())));
    this.addCommand({
      id: 'table-title-row',
      name: 'Table: add a title row',
      editorCallback: (ed) => {
        let a = ed.getCursor().line;
        if (!ed.getLine(a).trim().startsWith('|')) return new Notice('Put the cursor in a table first');
        while (a > 0 && ed.getLine(a - 1).trim().startsWith('|')) a--;
        const cols = ed.getLine(a).trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).length;
        // after the header and the --- row: the first body row, shown above the header as one wide title
        ed.replaceRange(`| Title |${' < |'.repeat(cols - 1)}\n`, { line: a + 2, ch: 0 });
        ed.setSelection({ line: a + 2, ch: 2 }, { line: a + 2, ch: 7 });
      },
    });
    this.addCommand({
      id: 'table-merge-left',
      name: 'Table: merge cell with the one on its left (again to split)',
      editorCallback: (ed) => {
        const c = ed.getCursor();
        const next = toggleMergeCell(ed.getLine(c.line), c.ch);
        if (next == null) return new Notice('Put the cursor in a table cell that has a cell on its left');
        ed.setLine(c.line, next);
        ed.setCursor({ line: c.line, ch: Math.min(c.ch, next.length) }); // still in the cell, so the command can split it again
      },
    });
    this.addCommand({
      id: 'text-color',
      name: 'Colour the selected text…',
      editorCallback: (ed) => {
        if (!ed.somethingSelected()) return new Notice('Select the text to colour first');
        const r = caretRect(ed);
        const doc = ed.cm.dom.ownerDocument;
        colorMenu(ed, r ? { x: r.left, y: r.bottom + 6 } : { x: 200, y: 200 }, doc);
      },
    });
    this.addCommand({
      id: 'toggle-umlauts',
      name: 'Turn umlaut correction (ae → ä) on / off',
      callback: async () => {
        this.settings.umlauts = !this.settings.umlauts;
        await this.saveSettings();
        new Notice(this.settings.umlauts ? 'ae, oe, ue become ä, ö, ü' : 'Umlaut correction is off');
      },
    });
    if (cmView) this.registerEditorExtension(this.umlautExtension());
    this.addCommand({ id: 'insert-divider', name: 'Insert divider', editorCallback: (ed) => insertDivider(ed) });
    this.addCommand({ id: 'make-subtitle', name: 'Make sub-title (toggle)', editorCallback: (ed) => toggleSubtitle(ed) });
    this.addCommand({ id: 'insert-page-break', name: 'Insert page break (PDF)', editorCallback: (ed) => insertPageBreak(ed) });
    // --- typed under a line of text stays a divider
    onEveryDoc(this, 'keyup', (e) => {
      if (e.key !== 'Enter' || !this.settings.limeDividers) return;
      const v = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (v && v.getMode() === 'source' && v.editor.hasFocus()) keepDivider(v.editor);
    });
    this.addCommand({ id: 'move-images', name: 'Move existing images to Core/Images', callback: () => this.moveExistingImages() });
    this.applyLook();
    this.addSettingTab(new NeonWriteSettingTab(this.app, this));
  }
  onunload() {
    if (this.picker) this.picker.close(); // its document listeners go with it
    this.unmountNotePattern();
    document.body.removeClass('nw-lifted', 'nw-fonts', 'nw-tables', 'nw-hr', 'nw-col-dragging');
    if (this._saveSoon) (this._saveSoon.cancel(), this.saveSettings()); // keep the last resize
    document.querySelectorAll('.nw-col-grip').forEach((g) => g.remove());
    document.querySelectorAll('table.nw-resizable').forEach((t) => {
      t.removeClass('nw-resizable', 'nw-sized');
      t.style.width = '';
      t.querySelectorAll('th').forEach((c) => (c.style.width = ''));
    });
  }
  /** A small lock at the right of a callout's title; locked = lime. */
  addLock(c, ctx) {
    const title = c.querySelector(':scope > .callout-title');
    if (!title || title.querySelector('.nw-lock')) return;
    const locked = /(^|[\s|])locked(\s|$)/.test(c.getAttribute('data-callout-metadata') || '');
    c.toggleClass('is-locked', locked);
    const b = title.createDiv('nw-lock' + (locked ? ' is-locked' : ''));
    setIcon(b, locked ? 'lock' : 'lock-open');
    b.setAttr('aria-label', locked ? 'Locked · click to unlock' : 'Click to lock this block');
    // mousedown, not click: in Live Preview a click would first open the callout's source
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // any editor holding the callout (tabs, popouts, hover previews, canvas), not only the main tabs (issue 67)
      const host = c.closest('.cm-editor');
      const cm = host && cmView && cmView.EditorView.findFromDOM(host);
      if (cm) return void this.lockLine(cm, cm.state.doc.lineAt(cm.posAtDOM(c)));
      const info = ctx.getSectionInfo(c);
      const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
      if (!info || !(file instanceof TFile)) return void new Notice('Can’t lock this callout here: open its note and try again');
      writeNote(this.app, file, (d) => {
        const lines = d.split('\n');
        const t = toggleLockMeta(lines[info.lineStart] || '');
        if (t != null) lines[info.lineStart] = t;
        return lines.join('\n');
      });
    });
    b.addEventListener('click', (e) => e.stopPropagation());
    // a locked callout in Live Preview: clicks on it don't open its source (links and the lock still work)
    const guard = (e) => {
      if (!c.hasClass('is-locked') || !c.closest('.cm-callout') || e.target.closest('a, .nw-lock')) return;
      if (e.type === 'mousedown') e.preventDefault();
      e.stopPropagation();
    };
    c.addEventListener('mousedown', guard);
    c.addEventListener('click', guard);
  }
  /** Lock button on a rendered math block: reading view (ctx + its section) or a Live Preview widget (cm). */
  addMathLock(m, ctx, sec, cm) {
    const info = cm ? null : ctx.getSectionInfo(sec);
    if (!cm && !info) return;
    const locked = MATH_LOCKED_RE.test(cm ? cm.state.doc.lineAt(cm.posAtDOM(m)).text : info.text.split('\n')[info.lineStart] || '');
    let b = m.querySelector(':scope > .nw-lock');
    // Live Preview keeps the drawn formula when only the "% locked" line changes, so an existing lock re-syncs
    if (b && b.hasClass('is-locked') === locked) return;
    if (!b) {
      b = m.createDiv('nw-lock');
      b.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (cm) return void this.lockLine(cm, cm.state.doc.lineAt(cm.posAtDOM(m)));
        const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
        if (!(file instanceof TFile)) return;
        writeNote(this.app, file, (d) => {
          const lines = d.split('\n');
          const t = toggleMathLock(lines[info.lineStart] || '');
          if (t != null) lines[info.lineStart] = t;
          return lines.join('\n');
        });
      });
      b.addEventListener('click', (e) => e.stopPropagation());
      // a locked formula in Live Preview: clicks on it don't open its source (issue 47, same as locked callouts)
      if (cm) {
        const guard = (e) => {
          if (!m.hasClass('is-locked') || e.target.closest('.nw-lock')) return;
          if (e.type === 'mousedown') e.preventDefault();
          e.stopPropagation();
        };
        // capture phase: Obsidian's own handler on the formula would otherwise select the block first
        m.addEventListener('mousedown', guard, true);
        m.addEventListener('click', guard, true);
      }
    }
    m.addClass('nw-math-lock');
    m.toggleClass('is-locked', locked);
    b.toggleClass('is-locked', locked);
    setIcon(b, locked ? 'lock' : 'lock-open');
    b.setAttr('aria-label', locked ? 'Locked · click to unlock' : 'Click to lock this block');
  }
  /** Toggle the lock on a callout header line in an open editor (our own edit, so the lock lets it through). */
  lockLine(cm, line) {
    const t = toggleLockMeta(line.text) ?? toggleMathLock(line.text);
    if (t == null) return false;
    cm.dispatch({ changes: { from: line.from, to: line.to, insert: t }, userEvent: 'neon.lock' });
    return true;
  }
  /** A blocked edit: the locks in view give a short shake. */
  shakeLocks() {
    // the callout's lock when it's drawn; while its source is shown, the line being edited flashes instead
    const els = [...activeDocument.querySelectorAll('.workspace-leaf.mod-active .nw-lock.is-locked')];
    // (CodeMirror redraws its own line elements, so the class goes on the scroller around them)
    const sc = activeDocument.querySelector('.workspace-leaf.mod-active .cm-scroller');
    for (const el of els.length ? els : sc ? [sc] : []) {
      el.removeClass('is-shake');
      void el.offsetWidth;
      el.addClass('is-shake');
      window.setTimeout(() => el.removeClass('is-shake'), 450);
    }
  }
  applyLook() {
    document.body.toggleClass('nw-lifted', this.settings.liftedWindow);
    document.body.toggleClass('nw-fonts', this.settings.themeFonts);
    document.body.toggleClass('nw-tables', this.settings.styledTables);
    document.body.toggleClass('nw-hr', this.settings.limeDividers);
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  openTablePicker(editor) {
    if (this.picker) this.picker.close();
    this.picker = new TablePicker(editor, caretRect(editor));
  }

  /* images into Core/Images ------------------------------------------------ */
  imageFolder() {
    const deck = neonPlugin(this.app, 'neon-deck');
    const core = (deck && deck.settings && deck.settings.coreFolder) || 'Core';
    return normalizePath(`${core}/Images`);
  }
  isLooseImage(f) {
    const dir = this.imageFolder();
    return f instanceof TFile && /^(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(f.extension) && !f.path.startsWith(dir + '/');
  }
  onCreate(f) {
    const deck = neonPlugin(this.app, 'neon-deck');
    if (deck && deck.placed && deck.placed.delete(f.path)) return; // part of a folder dropped into Cards (issue 55)
    if (!this.settings.moveImages || !this.isLooseImage(f)) return;
    // give Obsidian a moment to write the ![[link]] into the note, so the rename updates it too
    window.setTimeout(async () => {
      if (this.app.vault.getAbstractFileByPath(f.path) !== f || !this.isLooseImage(f)) return;
      try {
        await this.moveImage(f);
        new Notice(`Image moved to ${this.imageFolder()}`);
      } catch (e) {
        console.error('Neon Write: could not move image', e);
      }
    }, 1500);
  }
  /** Move one image into the Images folder (renamed with a number if the name is taken). Links follow. */
  moveImage(f) {
    // one at a time: two images with the same name must not pick the same free name
    this.moving = (this.moving || Promise.resolve()).catch(() => {}).then(() => this.moveImageNow(f));
    return this.moving;
  }
  async moveImageNow(f) {
    const dir = this.imageFolder();
    await ensureFolder(this.app, dir);
    let dest = normalizePath(`${dir}/${f.name}`);
    if (this.app.vault.getAbstractFileByPath(dest)) dest = uniquePath(this.app, dir, f.basename, f.extension);
    await this.app.fileManager.renameFile(f, dest);
  }
  moveExistingImages() {
    const loose = this.app.vault.getFiles().filter((f) => this.isLooseImage(f));
    if (!loose.length) return new Notice(`No images outside ${this.imageFolder()}.`);
    new ConfirmModal(this.app, {
      title: 'Move images',
      text: `Move ${loose.length} image${loose.length === 1 ? '' : 's'} into ${this.imageFolder()}? Links to them are updated.`,
      cta: 'Move',
      warning: false,
      onConfirm: async () => {
        let n = 0;
        for (const f of loose) {
          try {
            await this.moveImage(f);
            n++;
          } catch (e) {
            console.error('Neon Write: could not move image', f.path, e);
          }
        }
        new Notice(`Moved ${n} image${n === 1 ? '' : 's'} to ${this.imageFolder()}`);
      },
    }).open();
  }

  /* pattern behind the active note --------------------------------------- */
  mountNotePattern() {
    const v = this.app.workspace.getActiveViewOfType(MarkdownView);
    const mode = v ? v.getMode() : '';
    // already on this note in this mode: nothing to do
    if (this.pat && v && this.pat.view === v && this.pat.mode === mode && this.pat.layer) return;
    this.unmountNotePattern();
    const api = deckApi(this.app);
    if (!this.settings.notePattern || !api || !api.mountPattern || !v) return;
    const host = v.contentEl;
    const scroller = host.querySelector(mode === 'preview' ? '.markdown-preview-view' : '.cm-scroller') || host;
    host.addClass('nw-pattern-host');
    // cards selector that matches nothing: the whole note gets the (dimmed) outside strength
    const layer = api.mountPattern(host, scroller, '.nw-no-cards');
    this.pat = { view: v, mode, host, layer };
    this.applyPatternOpacity();
  }
  unmountNotePattern() {
    const p = this.pat;
    this.pat = null;
    if (!p) return;
    try {
      if (p.layer) p.layer.destroy();
    } catch (e) {
      console.error('Neon Write pattern', e);
    }
    p.host.removeClass('nw-pattern-host', 'nd-has-pattern');
  }
  applyPatternOpacity() {
    if (this.pat) this.pat.host.style.setProperty('--nw-pattern-opacity', String(this.settings.patternOpacity / 100));
  }
}
