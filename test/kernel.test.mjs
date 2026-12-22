// The plugin that starts the modules: safe mode, and settings that come back from their copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = ['src/shared/markdown.js', 'src/kernel/mother.js'].map((f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');

/** A kernel on a folder held in memory; two starts on the same `disk` are two starts of Obsidian. */
function kernel(disk) {
  const adapter = {
    exists: async (p) => p in disk || Object.keys(disk).some((k) => k.startsWith(p + '/')),
    read: async (p) => {
      if (!(p in disk)) throw new Error('ENOENT');
      return disk[p];
    },
    write: async (p, t) => void (disk[p] = t),
    remove: async (p) => void delete disk[p],
    mkdir: async () => {},
  };
  class Plugin {
    addSettingTab() {}
    addCommand() {}
  }
  const said = [];
  const started = [];
  class Notice {
    constructor(t) { said.push(t); }
  }
  const NEON_MODULES = [{ id: 'neon-write', name: 'Write' }];
  const K = vm.runInNewContext(`${src}\n;NeonMother`, { Plugin, Notice, NEON_MODULES, PluginSettingTab: class {}, normalizePath: (p) => p, console: { error() {} }, window: { setTimeout: () => 0, clearTimeout() {} } });
  const k = new K();
  k.manifest = { dir: 'p' };
  k.app = { vault: { configDir: '.o', adapter }, workspace: { onLayoutReady() {} } };
  k.start = async (m) => void started.push(m.id);
  return { k, said, started };
}

test('safe mode only after two unfinished starts in a row', async () => {
  const disk = {};
  for (const want of [1, 1, 0]) {
    const run = kernel(disk);
    await run.k.onload(); // never finishes: no startDone
    assert.equal(run.started.length, want);
  }
  assert.equal(JSON.parse(disk['p/modules.json']).safe, true);
  const fine = {};
  for (let i = 0; i < 4; i++) {
    const run = kernel(fine);
    await run.k.onload();
    if (i % 2) await run.k.startDone();
    assert.equal(run.started.length, 1);
  }
});

test('a folder that cannot be written does not stop the start', async () => {
  const { k, started } = kernel({});
  k.app.vault.adapter.write = async () => {
    throw new Error('EROFS');
  };
  await k.onload();
  assert.equal(started.length, 1);
});

test('damaged or missing settings come back from the copy, and damaged ones are kept aside', async () => {
  const disk = { 'p/write/data.json': '{"a":1' , '.o/neon-deck-data/neon-write.json': '{"a":1}' };
  const { k, said } = kernel(disk);
  await k.adoptData('neon-write', 'p/write');
  assert.equal(disk['p/write/data.json'], '{"a":1}');
  assert.equal(disk['p/write/data.damaged.json'], '{"a":1');
  assert.equal(said.length, 1);
  delete disk['p/write/data.json'];
  await k.adoptData('neon-write', 'p/write');
  assert.equal(disk['p/write/data.json'], '{"a":1}');
  disk['p/write/data.json'] = '{"a":2}';
  await k.adoptData('neon-write', 'p/write');
  assert.equal(disk['.o/neon-deck-data/neon-write.json'], '{"a":2}');
});

test('a module that fails while stopping does not keep the plugin from unloading the rest', async () => {
  const { k } = kernel({});
  delete k.start; // the real one
  k.modules = new Map();
  k.failed = new Map();
  k.state = { off: {} };
  k.app.plugins = { enabledPlugins: new Set() };
  k.addChild = () => {};
  class Bad {
    async onload() {}
    onunload() {
      throw new Error('x');
    }
  }
  await k.start({ id: 'neon-write', name: 'Write', cls: Bad });
  k.modules.get('neon-write').onunload();
});
