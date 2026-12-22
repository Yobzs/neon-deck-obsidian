Object.assign(NeonTasks.prototype, {
  /** Task text with working note links: click opens the note (Ctrl = new tab), hover previews it. */
  fillTaskText(el, text, from) {
    el.empty();
    for (const p of taskParts(text)) {
      if (!p.link) {
        el.appendText(p.text);
        continue;
      }
      const a = el.createEl('a', { cls: 'internal-link nt-link', text: p.text, attr: { href: p.link, 'data-href': p.link } });
      a.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation(); // not the row's own click (open the task's note)
        const f = this.app.metadataCache.getFirstLinkpathDest(p.link, from);
        if (f) openFile(this.app, f, e);
        else new Notice(`No note named “${p.link}”`);
      });
      a.addEventListener('dblclick', (e) => e.stopPropagation()); // global tasks: double-click edits, not on a link
      a.addEventListener('mouseover', (e) => this.app.workspace.trigger('hover-link', { event: e, source: 'preview', hoverParent: this.hoverHost || (this.hoverHost = { hoverPopover: null }), targetEl: a, linktext: p.link, sourcePath: from }));
    }
  },
  /** Enter in an add box (widget, Today tab) saves a quick task; when that fails the text is back in the box. */
  bindQuickAdd(add, input) {
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      if (!input.value.trim()) return shake(add);
      const v = input.value;
      input.value = '';
      replay(add, 'is-sent');
      const send = () =>
        this.addQuickTask(v).catch((err) => {
          if (!input.value) input.value = v;
          throw err;
        });
      runSafe(send, 'Could not add the task');
    });
  },
  /* tasks widget --------------------------------------------------------- */
  mountTasks(card) {
    const body = card.body;
    const list = body.createDiv('nt-list');
    const add = body.createDiv('nt-add');
    const input = add.createEl('input', { cls: 'nd-input', attr: { type: 'text', placeholder: 'Add a task… (Enter → Quick tasks)' } });
    this.bindQuickAdd(add, input);
    button(card.actions, { icon: 'calendar-days', cls: 'nd-icon-btn', title: 'Open today’s note', onClick: () => runSafe(async () => openFile(this.app, await ensureToday(this.app)), 'Could not open today’s note') });
    // the header (not its buttons) opens the Today tab
    card.head.addClass('nt-head-link');
    tip(card.head.querySelector('.nd-card-titles') || card.head, 'Open Today');
    card.head.addEventListener('click', (e) => !e.target.closest('button, .clickable-icon, .nd-card-actions, .nd-ticks') && this.openToday(e));
    let token = 0;
    let first = true; // the first draw shows rows without the "new" animation
    let count = 0;
    const render = async () => {
      const my = ++token;
      const todayKey = moment().format('YYYY-MM-DD');
      const items = (await this.collectTasks()).filter((t) => inCarryWindow(t, todayKey, this.settings.carryDays));
      if (my !== token || !list.isConnected) return;
      if (editingIn(list)) return; // redrawn when the edit ends
      // quick tasks typed a moment ago that the index hasn't seen yet
      const quick = this.quickPath();
      const have = new Set(items.filter((t) => t.quick).map((t) => t.raw));
      this.pendingQuick = (this.pendingQuick || []).filter((p) => !have.has(p.text) && Date.now() - p.at < 10000);
      for (const p of this.pendingQuick) {
        const file = this.app.vault.getAbstractFileByPath(quick) || { path: quick, basename: 'Quick tasks' };
        items.push({ file, line: -1, raw: p.text, ...taskGroup(p.text, null, todayKey), carried: null, display: taskDisplay(p.text), quick: true, pending: true });
      }
      this.openCount = items.length;
      countUp(card.badge, count, items.length, (v) => (Math.round(v) ? String(Math.round(v)) : ''), 300);
      count = items.length;
      const old = new Map([...list.children].filter((el) => el.dataset.key && !el.hasClass('is-leaving')).map((el) => [el.dataset.key, el]));
      const want = [];
      if (!items.length) {
        let e = old.get('empty');
        if (!e) {
          e = emptyState(list, 'All clear ✦ no open tasks');
          e.addClass('nt-fade-in');
          e.dataset.key = 'empty';
          e.createDiv({ cls: 'nt-empty-hint', text: 'Tasks come from notes tagged “tasks”, today’s daily note and the box below.' });
        }
        want.push(e);
      }
      let i = 0;
      const dup = new Map();
      for (const [g, label] of [['overdue', 'Overdue'], ['today', 'Today'], ['later', 'Later']]) {
        const group = items.filter((t) => t.group === g);
        if (!group.length) continue;
        const head = old.get(`g:${g}`) || list.createDiv({ cls: `nt-group is-${g}` });
        head.dataset.key = `g:${g}`;
        head.setText(`${label} · ${group.length}`);
        want.push(head);
        for (const t of group.slice(0, 40)) {
          const base = `${t.file.path}|${t.raw}`;
          const n = dup.get(base) || 0;
          dup.set(base, n + 1);
          const key = `${base}#${n}`;
          const sig = `${t.group}|${t.due}|${t.carried ? t.carried.format('YYYY-MM-DD') : ''}|${t.display}|${t.pending ? 1 : 0}`;
          let row = old.get(key);
          if (row && row.dataset.sig === sig) row._t = t;
          else {
            const fresh = this.taskRow(list, t, i);
            fresh.dataset.key = key;
            fresh.dataset.sig = sig;
            if (row) row.replaceWith(fresh); // same task, changed text: swap in place
            else if (!first) fresh.addClass('is-new');
            row = fresh;
          }
          i++;
          want.push(row);
        }
        if (group.length > 40) {
          const more = old.get(`m:${g}`) || list.createDiv({ cls: 'nt-empty-hint' });
          more.dataset.key = `m:${g}`;
          more.setText(`+${group.length - 40} more in their notes`);
          want.push(more);
        }
      }
      patchList(list, want);
      first = false;
    };
    const off = this.onChange(render);
    render();
    return { destroy: off };
  },
  taskRow(list, t, i) {
    const row = list.createDiv('nt-task' + (t.pending ? ' is-pending' : ''));
    row._t = t; // handlers read the latest task: a kept row may have moved to another line
    row.style.setProperty('--i', String(Math.min(i, 20)));
    const box = row.createDiv('nt-check');
    tip(box, 'Done');
    const txt = row.createDiv('nt-text');
    this.fillTaskText(txt, taskMetaless(t.raw), t.file.path);
    if (t.due) {
      const d = moment(t.due);
      row.createSpan({ cls: `nt-due is-${t.group}`, text: t.group === 'today' ? 'today' : d.format('D MMM') });
    } else if (t.carried) row.createSpan({ cls: 'nt-due is-carried', text: `from ${t.carried.format('ddd')}` });
    const src = row.createSpan({ cls: 'nt-src', text: t.quick ? 'quick' : t.file.basename });
    tip(src, t.file.path);
    const edit = row.createDiv('nt-del nt-edit-btn');
    setIcon(edit, 'pencil');
    tip(edit, 'Edit');
    const del = row.createDiv('nt-del');
    setIcon(del, 'x');
    tip(del, 'Delete');
    // removes the task line from its note (issue 71); Undo puts it back where it was
    del.addEventListener('click', async () => {
      const t = row._t;
      if (t.pending) return;
      const gone = await this.deleteTask(t);
      this.emit();
      if (gone == null) return;
      const n = new Notice(createFragment((f) => {
        f.appendText('Task deleted · ');
        f.createEl('a', { text: 'Undo', href: '#' }).addEventListener('click', async (e) => {
          e.preventDefault();
          n.hide();
          await writeNote(this.app, t.file, (data) => {
            const lines = data.split('\n');
            lines.splice(Math.min(t.line, lines.length), 0, gone);
            return lines.join('\n');
          });
          this.emit();
        });
      }), 6000);
    });
    box.addEventListener('click', async () => {
      if (row.hasClass('is-done') || row._t.pending) return;
      row.addClass('is-done');
      try {
        if ((await this.completeTask(row._t)) === false) (row.removeClass('is-done'), this.emit());
      } catch (e) {
        console.error('Neon Tasks: could not tick task', e);
        new Notice('Could not tick the task');
        row.removeClass('is-done');
      }
    });
    const open = (e) => !row._t.pending && openFile(this.app, row._t.file, e, row._t.line);
    txt.addEventListener('click', open);
    src.addEventListener('click', open);
    edit.addEventListener('click', () => {
      if (row._t.pending || row.querySelector('.nt-edit')) return;
      const inp = createEl('input', { cls: 'nd-input nt-edit', attr: { type: 'text' } });
      inp.value = row._t.raw; // the whole line text, so the 📅 date and tags can be changed too
      txt.replaceWith(inp);
      inp.focus();
      const done = async (save) => {
        if (!inp.isConnected) return;
        const v = inp.value.trim();
        inp.replaceWith(txt);
        if (save && v && v !== row._t.raw) {
          this.fillTaskText(txt, taskMetaless(v), row._t.file.path);
          try {
            if (!(await this.editTask(row._t, v))) this.fillTaskText(txt, taskMetaless(row._t.raw), row._t.file.path);
          } catch (e) {
            console.error('Neon Tasks: could not edit task', e);
            new Notice('Could not save the task');
            this.fillTaskText(txt, taskMetaless(row._t.raw), row._t.file.path);
          }
        }
        this.emit();
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) done(true);
        else if (e.key === 'Escape') {
          e.stopPropagation();
          done(false);
        }
      });
      inp.addEventListener('blur', () => done(true));
    });
    return row;
  },

});
