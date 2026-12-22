// Ticket notes: sections, line endings, step order, titles, reports, filing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.mjs';

const T = load('neon-tickets', ['NeonTickets', 'parseTicketBody', 'findSection', 'addToSection', 'sectionText', 'moveStepText', 'titleWithoutId', 'keepEol', 'writeNote', 'TFile']);
const ticket = (p, app) => Object.assign(Object.create(T.NeonTickets.prototype), { app, settings: { statusLog: [] }, ...p });
const vaultOf = (files) => ({
  workspace: { getLeavesOfType: () => [], trigger: (n, x) => files.events.push([n, x.change]) },
  vault: { process: async (f, fn) => (files[f.path] = fn(files[f.path])) },
});

test('a pasted script or code block stays part of its section', () => {
  const b = T.parseTicketBody('## Description\nbefore\n# comment\n```\n## Log\n```\n### small\nafter\n\n## Next steps\n- [ ] one\n\n## My own\n- [ ] not a step\n');
  assert.deepEqual([...b.description], ['before', '# comment', '```', '## Log', '```', '### small', 'after']);
  assert.equal(b.steps.length, 1);
  // a fence that is never closed must not swallow the sections after it
  assert.equal(T.parseTicketBody('## Description\n```\nx\n\n## Next steps\n- [ ] one\n').steps.length, 1);
  assert.equal(T.sectionText('## Intro\n# Log\ntext'), '### Intro\n**Log**\ntext');
});

test('Windows line endings: steps are read, and writes keep them', async () => {
  const text = '---\r\ntype: ticket\r\n---\r\n## Next steps\r\n- [ ] one\r\n- [ ] two\r\n';
  assert.equal(T.parseTicketBody(text).steps.length, 2);
  const files = { 'a.md': text, events: [] };
  const p = ticket({}, vaultOf(files));
  await p.completeAllSteps({ file: { path: 'a.md' } });
  assert.equal((files['a.md'].match(/\[x\]/g) || []).length, 2);
  assert.equal(files['a.md'].replace(/\r\n/g, '').includes('\n'), false);
  assert.deepEqual(files.events, [['neon:ticket-changed', 'All steps done (2)']]);
  assert.equal(T.keepEol('a\r\nb\n', (x) => x), 'a\r\nb\n'); // nothing changed: nothing rewritten
});

test('steps move with the lines under them; a changed note is left alone (issue 98)', () => {
  const text = '---\ntype: ticket\n---\n## Next steps\n- [ ] a\n  - sub of a\n- [x] b ✅ 2026-01-01 10:00\n- [ ] c\n\n## Log\n- x\n';
  const shown = T.parseTicketBody(text.slice(21)).steps;
  assert.equal(shown.length, 3);
  assert.equal(T.moveStepText(text, shown, 0, 2), '---\ntype: ticket\n---\n## Next steps\n- [x] b ✅ 2026-01-01 10:00\n- [ ] c\n- [ ] a\n  - sub of a\n\n## Log\n- x\n');
  assert.equal(T.moveStepText(text, shown, 2, 0).indexOf('- [ ] c') < text.indexOf('- [ ] a') + 1, true);
  assert.equal(T.moveStepText(text.replace('- [ ] c', '- [ ] other'), shown, 0, 2).includes('- [ ] a\n  - sub of a\n- [x] b'), true);
});

test('a new section adds no blank lines elsewhere and removes none', () => {
  assert.equal(T.addToSection('text\n\n\n\nmore\n', 'log', '- x'), 'text\n\n\n\nmore\n\n## Log\n- x\n');
  assert.equal(T.addToSection('## Next steps\n- [ ] a\n\n## Log\n- x\n', 'description', 'hi'), '## Description\nhi\n\n## Next steps\n- [ ] a\n\n## Log\n- x\n');
});

test('the ticket number is only taken off a title when it stands alone', () => {
  assert.equal(T.titleWithoutId('IT-1 Printer', 'IT-1'), 'Printer');
  assert.equal(T.titleWithoutId('IT-12 Printer', 'IT-1'), 'IT-12 Printer');
  assert.equal(T.titleWithoutId('1Password broken', '1'), '1Password broken');
  assert.equal(T.titleWithoutId('-4821 Printer', '#4821'), 'Printer');
});

test('reports of a ticket are found after it was filed, but never those of a namesake', () => {
  const reports = [{ file: 'R1', ticket: 'Core/Tickets/A.md' }, { file: 'R2', ticket: 'Core/Tickets/B.md' }];
  const t = { file: { path: 'Core/Tickets/Done/2026-01/A.md', name: 'A.md' } };
  const app = { vault: { getAbstractFileByPath: () => null } };
  assert.deepEqual([...ticket({ collectTickets: () => [t] }, app).reportsOf(t, reports)], ['R1']);
  assert.deepEqual([...ticket({ collectTickets: () => [t, { file: { name: 'A.md' } }] }, app).reportsOf(t, reports)], []);
});
