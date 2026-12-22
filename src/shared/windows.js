/* ---- windows: the main one and notes moved to their own window (popouts) ---- */
/** Run fn(win, doc) for every Obsidian window, open now or opened later. fn may return a cleanup, run when that
 *  window closes or the plugin stops. Use this instead of the bare `document`, which is only the main window. */
function eachWindow(plugin, fn) {
  const ws = plugin.app.workspace;
  const open = new Map(); // window -> cleanup
  const add = (win) => win && !open.has(win) && open.set(win, fn(win, win.document));
  const drop = (win) => {
    const off = open.get(win);
    open.delete(win);
    if (off) off();
  };
  add(window);
  plugin.registerEvent(ws.on('window-open', (_w, win) => add(win)));
  plugin.registerEvent(ws.on('window-close', (_w, win) => drop(win)));
  ws.onLayoutReady(() => ws.iterateAllLeaves((l) => add(l.view.containerEl.win))); // popouts that were already open
  plugin.register(() => [...open.keys()].forEach(drop));
}
/** A document event in every window. */
function onEveryDoc(plugin, type, fn, opts) {
  eachWindow(plugin, (_win, doc) => {
    doc.addEventListener(type, fn, opts);
    return () => doc.removeEventListener(type, fn, opts);
  });
}
