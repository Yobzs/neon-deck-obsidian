/* ---- Time categories (2.5.0 item 8): the user's list, its colours and the settings section ---- */
/** A CSS colour (any form the browser understands) as #rrggbb, for the colour picker. */
function cssHex(doc, value) {
  const probe = doc.body.createDiv({ attr: { style: `display:none;color:${value}` } });
  const m = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g) || [0, 0, 0];
  probe.remove();
  return '#' + m.slice(0, 3).map((x) => Math.round(Number(x)).toString(16).padStart(2, '0')).join('');
}

Object.assign(NeonTime.prototype, {
  /** Make the saved list the categories everywhere, paint custom colours and tell every view. */
  applyCats(save) {
    this.settings.categories = setCats(this.settings.categories);
    this.paintCats();
    this.app.workspace.trigger('neon:categories-changed');
    this.emit();
    if (save) this.saveSettings();
  },
  /** Custom colours as --nd-cat-<id> on <body> of every window (beats the theme's token); '' = theme colour. */
  paintCats() {
    this.catDocs = this.catDocs || new Set([document]);
    for (const doc of this.catDocs) {
      for (const id of this.catPainted || []) doc.body.style.removeProperty(`--nd-cat-${id}`);
      for (const c of this.settings.categories || []) if (c.color) doc.body.style.setProperty(`--nd-cat-${c.id}`, c.color);
    }
    this.catPainted = (this.settings.categories || []).filter((c) => c.color).map((c) => c.id);
  },
  unpaintCats() {
    for (const doc of this.catDocs || []) for (const id of this.catPainted || []) doc.body.style.removeProperty(`--nd-cat-${id}`);
    this.catPainted = [];
  },
  /** Settings section: rename, recolour, reorder, delete, add. `redraw` re-renders the settings tab. */
  catSettings(el, redrawNow) {
    // after the click is done: removing the clicked button mid-click makes Obsidian close the settings window
    const redraw = () => window.setTimeout(redrawNow, 0);
    const list = this.settings.categories;
    new Setting(el).setName('Categories').setHeading();
    el.createDiv({
      cls: 'setting-item-description nd-cat-help',
      text: 'A note counts toward a category when it has the checkbox property with its id (e.g. projects: true) or the tag #id. Renaming keeps the id. Deleting moves its time to Other. Careful: notes that already have a property named like a new id start counting toward it.',
    });
    list.forEach((c, i) => {
      const builtin = CAT_BUILTIN.some((b) => b.id === c.id);
      const s = new Setting(el).setName(c.label).setDesc(`${c.id}: true · #${c.id}`);
      s.settingEl.addClass('nd-cat-row');
      s.settingEl.style.setProperty('--cat-dot', catColor(c.id));
      s.addText((t) => {
        t.setValue(c.label).setPlaceholder(c.id);
        t.inputEl.setAttr('aria-label', `Name of ${c.label}`);
        // on blur / Enter, not per key: every view redraws its labels
        t.inputEl.addEventListener('change', () => {
          c.label = t.getValue().trim() || c.id;
          this.applyCats(true);
          redraw();
        });
      });
      s.addColorPicker((cp) =>
        cp.setValue(c.color || cssHex(document, catColor(c.id))).onChange((v) => {
          c.color = v;
          this.paintCats(); // colour only: no view redraws
          this.saveSettings();
        }),
      );
      if (builtin && c.color) s.addExtraButton((b) => b.setIcon('rotate-ccw').setTooltip('Back to the theme colour').onClick(() => ((c.color = ''), this.paintCats(), this.saveSettings(), redraw())));
      const move = (d) => {
        list.splice(i + d, 0, list.splice(i, 1)[0]);
        this.applyCats(true);
        redraw();
      };
      s.addExtraButton((b) => b.setIcon('arrow-up').setTooltip('Move up').setDisabled(i === 0).onClick(() => i > 0 && move(-1)));
      s.addExtraButton((b) => b.setIcon('arrow-down').setTooltip('Move down').setDisabled(i === list.length - 1).onClick(() => i < list.length - 1 && move(1)));
      s.addExtraButton((b) =>
        b
          .setIcon('trash-2')
          .setTooltip(list.length > 1 ? 'Delete' : 'At least one category stays')
          .setDisabled(list.length <= 1)
          .onClick(() => {
            if (list.length <= 1) return;
            list.splice(i, 1);
            this.applyCats(true);
            redraw();
            const n = new Notice(createFragment((f) => {
              f.appendText(`${c.label} deleted · its time shows as Other · `);
              f.createEl('a', { text: 'Undo', href: '#' }).addEventListener('click', (e) => {
                e.preventDefault();
                n.hide();
                if (list.some((x) => x.id === c.id) || list.length >= CAT_MAX) return;
                list.splice(Math.min(i, list.length), 0, c);
                this.applyCats(true);
                redraw();
              });
            }), 8000);
          }),
      );
    });
    let input;
    const add = () => {
      const label = input.getValue().trim();
      if (!label) return;
      if (list.length >= CAT_MAX) return new Notice(`At most ${CAT_MAX} categories`);
      const id = catIdFor(label, new Set(list.map((c) => c.id)));
      // the first palette colour no category shows now (theme colours included)
      const used = new Set(list.map((c) => (c.color || cssHex(document, catColor(c.id))).toLowerCase()));
      const color = CAT_PALETTE.find((x) => !used.has(x)) || CAT_PALETTE[list.length % CAT_PALETTE.length];
      list.push({ id, label, color });
      this.applyCats(true);
      redraw();
    };
    new Setting(el)
      .setName('Add a category')
      .setDesc(list.length >= CAT_MAX ? `At most ${CAT_MAX}.` : 'Its id is made from the name and never changes.')
      .addText((t) => {
        input = t;
        t.setPlaceholder('e.g. Freelance');
        t.inputEl.addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && add());
      })
      .addButton((b) => b.setButtonText('Add').setCta().setDisabled(list.length >= CAT_MAX).onClick(add));
  },
});
