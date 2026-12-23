// Umlaut correction (issue 96) and coloured text (issue 97).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.mjs';

const W = load('neon-write', ['umlautWord', 'umlautAt', 'isProse', 'colorLine', 'TEXT_COLORS']);

test('umlauts: German words get them', () => {
  const yes = { ueber: 'über', Uebung: 'Übung', schoen: 'schön', Aerger: 'Ärger', koennen: 'können', Koerper: 'Körper', fuer: 'für', Fuesse: 'Füsse', Gebaeude: 'Gebäude', geuebt: 'geübt', ausgeuebt: 'ausgeübt', fuellen: 'füllen', Muell: 'Müll', gueltig: 'gültig', guenstig: 'günstig', Glueck: 'Glück', Bluete: 'Blüte', Muenchen: 'München', Zuerich: 'Zürich', Sued: 'Süd', Menue: 'Menü', Menues: 'Menüs', nervoes: 'nervös', Erloes: 'Erlös', MUELLER: 'MÜLLER', zurueck: 'zurück', Aenderungsuebersicht: 'Änderungsübersicht', Tuer: 'Tür', Laenge: 'Länge', benoetigt: 'benötigt', Stueck: 'Stück', Neuueberlegung: 'Neuüberlegung', gruen: 'grün', Gruende: 'Gründe', Kuenstler: 'Künstler', muessen: 'müssen', waere: 'wäre', hoeren: 'hören', Loesung: 'Lösung', pruefen: 'prüfen', Verfuegung: 'Verfügung', Schluessel: 'Schlüssel', Oesterreich: 'Österreich', spaeter: 'später', taeglich: 'täglich', naechste: 'nächste', Aerzte: 'Ärzte', unterstuetzt: 'unterstützt', Buero: 'Büro', Suedost: 'Südost', Poebel: 'Pöbel' };
  for (const [a, b] of Object.entries(yes)) assert.equal(W.umlautWord(a), b);
});

test('umlauts: words that really have ae, oe, ue stay', () => {
  const no = 'neue neuen Steuer Feuer Bauer Frauen teuer Treue abenteuer genaue Quelle Frequenz bequem aktuell eventuell manuell individuell visuell virtuell Duell Duett Statuen Influenz zuerst zueinander Poesie Poet soeben Koeffizient Goethe Mikroelektronik Elektroenergie Autoexport Michael Israel Raphael Aerobic Maestro true blue bluetooth value values valued issue issues queue queued continue does goes shoes heroes guess guest request question fuel cruel Tuesday influence fluent dialogue league argue rescue phoenix Joel Manuel Samuel daemon does user UE AE fooBarUeber';
  for (const w of no.split(' ')) assert.equal(W.umlautWord(w), w);
});

test('umlauts: not in code, links, tags, addresses or math', () => {
  const at = (l) => W.umlautAt(l, l.length);
  assert.deepEqual({ ...at('Das ist schoen') }, { from: 8, to: 14, text: 'schön' });
  assert.ok(at('**schoen'));
  assert.ok(at('Vor- und Zurueck'));
  for (const l of ['`schoen', '[[schoen', '[a](schoen', '#schoen', 'https://x.de/schoen', 'www.schoen', 'a@schoen', 'x_schoen', '$schoen', '<b schoen', 'C:\\schoen']) assert.equal(at(l), null, l);
  const n = ['---', 'title: x', '---', 'text', '```', 'code', '```', '$$', 'x', '$$', 'end'];
  assert.deepEqual(n.map((_, i) => W.isProse(n, i)), [false, false, false, true, false, false, false, false, false, false, true]);
  assert.equal(W.isProse(['```', 'still open'], 1), false);
});

test('coloured text: list marks stay outside, a new colour replaces the old one, none removes it', () => {
  const R = '#aa0000';
  const B = '#0000bb';
  const [one, s, e] = W.colorLine('- [ ] buy milk', 0, 14, R);
  assert.equal(one, '- [ ] <span style="color: #aa0000">buy milk</span>');
  assert.equal(one.slice(s, e), 'buy milk');
  assert.equal(W.colorLine(one, s, e, B)[0], '- [ ] <span style="color: #0000bb">buy milk</span>');
  assert.equal(W.colorLine(one, 0, one.length, null)[0], '- [ ] buy milk');
  assert.equal(W.colorLine(one, s + 4, s + 6, null)[0], '- [ ] buy milk'); // part of it is enough to remove
  assert.equal(W.colorLine('a <span style="color: #aa0000">b c</span> d', 0, 43, B)[0], '<span style="color: #0000bb">a b c d</span>');
  assert.equal(W.colorLine('## ', 0, 3, R)[0], '## ');
  assert.equal(W.colorLine('x', 1, 1, R)[0], 'x');
  for (const [, c] of W.TEXT_COLORS) assert.match(c, /^#[0-9a-f]{6}$/);
});
