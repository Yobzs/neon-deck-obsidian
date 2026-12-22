/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

class NeonSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    const p = this.plugin;
    const s = p.settings;
    containerEl.empty();
    containerEl.addClass('nd-settings');
    const save = () => p.saveSettings();
    const num = (setting, key, min, max) => numSetting(setting, s, key, min, max, save);

    new Setting(containerEl).setName('Look').setHeading();
    new Setting(containerEl)
      .setName('Theme and pattern')
      .setDesc(`${THEME_LABEL[s.theme]} · ${s.pattern === 'auto' ? 'theme default' : PATTERN_LABEL[s.pattern]} · ${STRENGTH_LABEL[s.patternStrength]}. Also the Look button in the dashboard header.`)
      .addButton((b) => b.setButtonText('Choose look…').setCta().onClick(() => new LookPicker(p).open()));
    new Setting(containerEl)
      .setName('Pattern motion')
      .setDesc('The pattern moves. It pauses when Obsidian is in the background and shows a still frame when your system asks for reduced motion.')
      .addToggle((t) => t.setValue(s.patternMotion).onChange((v) => p.setLook({ patternMotion: v })));
    new Setting(containerEl)
      .setName('Light / dark mode')
      .addButton((b) => b.setButtonText('Toggle').onClick(() => p.toggleLightDark()));
    new Setting(containerEl)
      .setName('Your name')
      .setDesc('Used in the dashboard greeting.')
      .addText((t) => t.setValue(s.name).onChange((v) => ((s.name = v.trim()), save())));
    new Setting(containerEl).setName('Open dashboard on startup').addToggle((t) => t.setValue(s.openDashboardOnStartup).onChange((v) => ((s.openDashboardOnStartup = v), save())));

    new Setting(containerEl).setName('Notes').setHeading();
    pathSetting(
      new Setting(containerEl)
        .setName('Core folder')
        .setDesc('Tickets, time log, reviews, quick tasks, daily notes and templates live in here. Your own folders sit next to it. After a change, press the button to move the files.'),
      s.coreFolder,
      'Core',
      (v) => {
        if (v !== s.coreFolder) s.coreFrom = s.coreFrom || s.coreFolder;
        s.coreFolder = v;
        return save();
      },
    )
      .addExtraButton((b) => b.setIcon('folder-input').setTooltip('Move Neon files into this folder now').onClick(() => p.tidyIntoCore(true)));
    pathSetting(
      new Setting(containerEl).setName('Weekly review folder').setDesc('Optional template: a note named Weekly Review in your templates folder with {{weekLine}} and {{weekNotes}}.'),
      s.reviewFolder,
      'Core/Reviews',
      (v) => ((s.reviewFolder = v), save()),
    );
    new Setting(containerEl)
      .setName('Excluded folders')
      .setDesc('Comma-separated. Ignored by stats and the graph.')
      .addText((t) => t.setValue(s.excludeFolders).onChange((v) => ((s.excludeFolders = v), save())));

    new Setting(containerEl).setName('Card explorer').setHeading();
    new Setting(containerEl)
      .setName('Quick capture card')
      .setDesc('Show the Quick capture card on the dashboard. The capture command and hotkey work either way.')
      .addToggle((t) =>
        t.setValue(s.showCapture).onChange(async (v) => {
          s.showCapture = v;
          await save();
          p.app.workspace.getLeavesOfType(VIEW_DASH).forEach((l) => l.rebuildView());
        }),
      );
    new Setting(containerEl).setName('Show cards in the left sidebar').addToggle((t) => t.setValue(s.cardsInSidebar).onChange((v) => ((s.cardsInSidebar = v), save())));
    new Setting(containerEl)
      .setName('Replace the file explorer')
      .setDesc('Closes the tree-view file explorer on startup. Get it back with “Files: Show file explorer”. Only while the cards are shown in the left sidebar.')
      .addToggle((t) => t.setValue(s.replaceFileExplorer).onChange((v) => ((s.replaceFileExplorer = v), save())));
    num(new Setting(containerEl).setName('Revisit school notes after (days)').setDesc('School notes you haven’t opened for this long get a Revisit badge.'), 'revisitDays', 1, 365);

    new Setting(containerEl).setName('Graph').setHeading();
    num(new Setting(containerEl).setName('Max notes').setDesc('The graph shows up to twice this many notes.'), 'graphMaxNodes', 20, 400);
    pathSetting(new Setting(containerEl).setName('Bridge note folder'), s.bridgeFolder, 'Core/Bridges', (v) => ((s.bridgeFolder = v), save()));
    madeWith(containerEl, 'Neon Deck');
  }
}

