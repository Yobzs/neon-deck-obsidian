/* ---- ticket note body -------------------------------------------------- */
/** Line numbers inside closed ``` / ~~~ blocks (their fences included). */
function fencedLines(lines) {
  const out = new Set();
  let open = -1;
  let mark = '';
  lines.forEach((l, i) => {
    const m = l.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (!m) return;
    if (open < 0) {
      open = i;
      mark = m[1];
    } else if (m[1][0] === mark[0] && m[1].length >= mark.length && !m[2].trim()) {
      for (let k = open; k <= i; k++) out.add(k);
      open = -1;
    }
  });
  return out;
}
const headLevel = (l) => (l.match(/^(#{1,6})\s/) || ['', ''])[1].length;
const isSectionHead = (l) => Object.values(SEC).some((s) => s.re.test(l.trim()));
/** [heading line, end) of a ticket section. It ends at the next ticket section or a heading of its own level; other
 *  lines starting with # (a pasted script, smaller headings) and code blocks are part of its text. */
function findSection(lines, key) {
  const fenced = fencedLines(lines);
  const start = lines.findIndex((l, i) => !fenced.has(i) && SEC[key].re.test(l.trim()));
  if (start < 0) return null;
  const level = headLevel(lines[start].trim());
  let end = start + 1;
  while (end < lines.length && (fenced.has(end) || !(headLevel(lines[end]) === level || isSectionHead(lines[end])))) end++;
  return [start, end];
}
/** Text typed or pasted into a section: its own ## headings become ###, so they don't end the section. */
function sectionText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const fenced = fencedLines(lines);
  return lines.map((l, i) => (!fenced.has(i) && (headLevel(l) === 2 || isSectionHead(l)) ? l.replace(/^\s*#{1,6}\s+(.*)$/, (_, t) => (isSectionHead(l) ? `**${t.trim()}**` : `### ${t}`)) : l)).join('\n');
}
/** Append `line` to section `key` (created in canonical order when missing); log lines go on top. */
function addToSection(text, key, line) {
  const lines = text.split('\n');
  let sec = findSection(lines, key);
  if (!sec) {
    // insert before the first later section, else at the end
    let at = lines.length;
    for (const k of SEC_ORDER.slice(SEC_ORDER.indexOf(key) + 1)) {
      const s = findSection(lines, k);
      if (s) {
        at = s[0];
        break;
      }
    }
    const block = [SEC[key].head, line, ''];
    while (at > 0 && lines[at - 1] === '' && at === lines.length) at--;
    if (at > 0 && lines[at - 1] !== '') block.unshift('');
    if (lines[at] === '') block.pop(); // one blank line after it, not two; the rest of the note stays as written
    lines.splice(at, 0, ...block);
    return lines.join('\n');
  }
  if (key === 'log') {
    // newest log line on top, so the note reads like every view
    let at = sec[0] + 1;
    while (at < sec[1] && lines[at].trim() === '') at++;
    lines.splice(at === sec[1] ? sec[0] + 1 : at, 0, line);
    return lines.join('\n');
  }
  let end = sec[1];
  while (end - 1 > sec[0] && lines[end - 1].trim() === '') end--;
  // an empty "- [ ]" placeholder from old templates is replaced instead of kept
  if (key === 'steps' && end - 1 > sec[0] && /^\s*[-*]\s+\[[ xX]\]\s*(✅[^\n]*)?$/.test(lines[end - 1]) && !lines[end - 1].replace(/^\s*[-*]\s+\[[ xX]\]\s*/, '').replace(/✅.*/, '').trim()) {
    lines[end - 1] = line;
  } else lines.splice(end, 0, line);
  return lines.join('\n');
}
/** Automatic log lines about the ticket itself (status, priority, dates, edits), shown under Changes; steps, time and your own lines stay in Log (issue 82). Matches the texts written in actions.js / plugin.js / filing.js / widget-reminders.js / export-ticket.js. */
const CHANGE_LOG_RE = /^(Status: |Done$|Reopened$|Waiting( on |$| ·)|Priority: |Due moved |Due date cleared$|Reminder (set for |cleared$)|Description updated$|Followed up · |No answer for \d+ days|Screenshot added$|\d+ screenshots added$|Ticket opened$)/;
function isChangeLog(text) {
  return CHANGE_LOG_RE.test(text);
}
function parseTicketBody(text) {
  const lines = text.split(/\r?\n/);
  const out = { description: [], steps: [], log: [], time: [], shots: [] };
  const sec = (k) => findSection(lines, k);
  const d = sec('description');
  if (d) for (let i = d[0] + 1; i < d[1]; i++) if (lines[i].trim()) out.description.push(lines[i].replace(/^\s*[-*]\s+/, ''));
  const s = sec('steps');
  if (s) {
    for (let i = s[0] + 1; i < s[1]; i++) {
      const m = lines[i].match(/^\s*[-*+]\s+\[(.)\]\s*(.*)$/);
      if (!m) continue;
      let txt = m[2];
      const stamp = txt.match(/\s*✅\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}:\d{2}))?\s*$/u);
      if (stamp) txt = txt.slice(0, stamp.index);
      if (!txt.trim()) continue;
      out.steps.push({ line: i, done: m[1] !== ' ', text: txt.trim(), at: stamp ? stamp[2] || moment(stamp[1]).format('D MMM') : '' });
    }
  }
  const lg = sec('log');
  if (lg) {
    for (let i = lg[0] + 1; i < lg[1]; i++) {
      const m = lines[i].match(/^\s*[-*]\s+(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?\s*[—–-]+\s*(.*)$/);
      if (m) out.log.push({ when: moment(`${m[1]} ${m[2] || '00:00'}`, 'YYYY-MM-DD HH:mm'), hasTime: !!m[2], text: m[3] });
      else if (/^\s*[-*]\s+\S/.test(lines[i])) out.log.push({ when: null, text: lines[i].replace(/^\s*[-*]\s+/, '') });
    }
  }
  const sh = sec('shots');
  if (sh) {
    for (let i = sh[0] + 1; i < sh[1]; i++) {
      // ![[path]] or ![alt](path)
      const m = lines[i].match(/!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/) || lines[i].match(/!\[[^\]]*\]\(([^)]+)\)/);
      if (m) out.shots.push({ line: i, link: m[1].trim() });
    }
  }
  const tm = sec('time');
  if (tm) {
    for (let i = tm[0] + 1; i < tm[1]; i++) {
      const m = lines[i].match(/^\s*[-*]\s+(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?\s*·\s*(\d+)\s*m(?:in)?\s*(?:·\s*(.*))?$/);
      if (m) out.time.push({ date: m[1], start: m[2] || '', min: Number(m[3]), note: (m[4] || '').trim() });
    }
  }
  return out;
}


/** Note text for a ticket template. */
function templateMarkdown(tpl) {
  return [
    '---',
    'type: ticket-template',
    'untracked: true',
    `template: ${JSON.stringify(String(tpl.id))}`,
    `priority: ${tpl.priority || 'normal'}`,
    ...(tpl.dueDays != null ? [`due_days: ${tpl.dueDays}`] : []),
    '---',
    '',
    '## Description',
    ...(tpl.description ? [sectionText(tpl.description)] : []),
    '',
    '## Next steps',
    ...tpl.steps.map((s) => `- [ ] ${s}`),
    '',
  ].join('\n');
}
/** A template saved over its existing note: owned properties and the Description / Next steps sections are replaced,
 *  everything else the user wrote there (other properties, sections, notes) is kept. Not a template yet: the fresh note. */
function mergeTemplateNote(old, tpl) {
  const fresh = templateMarkdown(tpl);
  const m = old.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/);
  if (!m || !parseTemplateNote('', old)) return fresh;
  const own = ['type', 'untracked', 'template', 'priority', 'due_days'];
  const ownFm = fresh.match(/^---\n([\s\S]*?)\n---/)[1].split('\n');
  const otherFm = m[1].split(/\r?\n/).filter((l) => !own.includes((l.match(/^([\w-]+):/) || [])[1]));
  const lines = old.slice(m[0].length).split('\n');
  const put = (key, body, head) => {
    const sec = findSection(lines, key);
    if (sec) lines.splice(sec[0] + 1, sec[1] - sec[0] - 1, ...body, '');
    else {
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      lines.push('', head, ...body, '');
    }
  };
  put('description', tpl.description ? [sectionText(tpl.description)] : [], '## Description');
  put('steps', tpl.steps.map((s) => `- [ ] ${s}`), '## Next steps');
  return ['---', ...ownFm, ...otherFm, '---', ...lines].join('\n');
}
/** Kept templates to write back: all of them when the folder has none left (notes lost outside Neon, #94), else none. */
function templatesToRestore(found, kept) {
  return found.length ? [] : (kept || []).filter((t) => t && t.name && Array.isArray(t.steps));
}
/** A template note back into { id, name, steps, description, priority, dueDays }; null when it isn't one. */
function parseTemplateNote(name, text) {
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm || !/^type:\s*["']?ticket-template["']?\s*$/m.test(fm[1])) return null;
  const val = (k) => {
    const m = fm[1].match(new RegExp(`^${k}:[ \\t]*(.*)$`, 'm'));
    return m ? m[1].trim().replace(/^(["'])(.*)\1$/, '$2') : '';
  };
  const lines = text.slice(fm[0].length).split(/\r?\n/);
  const d = findSection(lines, 'description');
  const due = parseInt(val('due_days'), 10);
  const prio = val('priority');
  return {
    id: val('template'),
    name,
    steps: parseTicketBody(lines.join('\n')).steps.map((s) => s.text),
    description: d ? lines.slice(d[0] + 1, d[1]).join('\n').trim() : '',
    priority: TICKET_PRIOS.includes(prio) ? prio : 'normal',
    dueDays: Number.isFinite(due) && due >= 0 ? due : null,
  };
}
