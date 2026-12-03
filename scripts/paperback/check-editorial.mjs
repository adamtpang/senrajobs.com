// Checks the paperback's editorial files (data/paperback-editorial/<slug>.json) against the private transcripts.
// Run from the repo root: node scripts/paperback/check-editorial.mjs [slug ...]
//
// Every quoted line must be the speaker's own words: the quoted text, read as words, has to appear in the
// episode transcript in order, with only filler words (um, uh, mhm...) and stutter repeats left out. A cut is
// marked with an ellipsis (...) and may skip at most MAX_CUT words. Each question must come just before its
// answer. A transcript misspelling of a spoken word can be mapped with "heard". Book titles must be said in the episode. Headlines and summary lines are ours: no quote marks, no em
// dashes, and short. The transcripts live in sage-corpus/ (gitignored); pass --corpus=<dir> to point elsewhere.
import fs from 'node:fs';
import path from 'node:path';

const repo = process.cwd();
const dir = path.join(repo, 'data/paperback-editorial');
const corpusArg = (process.argv.find((a) => a.startsWith('--corpus=')) || '').slice(9);
const corpus = corpusArg || process.env.SENRA_CORPUS || path.join(repo, 'sage-corpus/transcripts');
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const fixCuts = process.argv.includes('--fix-cuts');

const FILLER = new Set(['um', 'uh', 'mhm', 'mm', 'hmm', 'uhhuh', 'ah', 'er', 'erm']);
const MAX_CUT = 120, MAX_QA_GAP = 40;
const LIMITS = { headline: 7, dek: 26, q: 45, a: 110, pull: 18, storyTitle: 7, storyMin: 60, storyMax: 170 };

const words = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[‘’ʼ]/g, "'").replace(/[–—-]/g, ' ')
  .replace(/[^a-z0-9' ]+/g, ' ').replace(/(^|\s)'+|'+(\s|$)/g, ' ').split(/\s+/).filter(Boolean)
  .map((w) => w.replace(/'/g, ''));
const count = (s) => words(s).length;

// Find transcripts by id anywhere under the corpus (the plain .md, not the .timed.md).
const index = new Map();
(function walk(d) {
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.md') && !e.name.endsWith('.timed.md')) index.set(e.name.slice(0, -3), p);
  }
})(corpus);

// Match one quoted segment starting at transcript position `from`; returns [start, end) or null.
function matchAt(T, seg, start) {
  if (T[start] !== seg[0]) return null;
  let t = start + 1;
  for (let i = 1; i < seg.length; i++) {
    while (t < T.length && T[t] !== seg[i] && (FILLER.has(T[t]) || T[t] === T[t - 1])) t++;
    if (T[t] !== seg[i]) return null;
    t++;
  }
  return [start, t];
}
// A quote with cuts: each segment in order, each cut at most MAX_CUT words. Returns all [start, end) spans.
function locate(T, text) {
  const segs = String(text).split(/…|\.\.\./).map(words).filter((s) => s.length);
  if (!segs.length) return [];
  const found = [];
  for (let s = 0; s < T.length; s++) {
    let span = matchAt(T, segs[0], s);
    if (!span) continue;
    const first = span[0];
    for (let k = 1; k < segs.length && span; k++) {
      let next = null;
      for (let t = span[1]; t <= span[1] + MAX_CUT && t < T.length; t++) { next = matchAt(T, segs[k], t); if (next) break; }
      span = next;
    }
    if (span) found.push([first, span[1]]);
  }
  return found;
}

const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
let bad = 0, checked = 0;
for (const f of files) {
  const slug = f.slice(0, -5);
  if (wanted.length && !wanted.includes(slug)) continue;
  const e = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const problems = [];
  const file = index.get(e.transcript);
  if (!file) { console.log(`SKIP ${slug}: transcript ${e.transcript} not found under ${corpus}`); continue; }
  checked++;
  // Speaker labels ([David Senra]), timestamps ([1:04]) and >> turn markers are not spoken words.
  const raw = fs.readFileSync(file, 'utf8').replace(/^---[\s\S]*?\n---\n/, '').replace(/\[[^\]\n]{1,40}\]/g, ' ').replace(/>>/g, ' ');
  const T = words(raw);
  // heard: { printed: transcript } for a word the machine transcript spells wrongly (a homophone such as red / read).
  // The print carries the right word; the check reads it the way the transcript has it.
  const loc = (text) => locate(T, Object.entries(e.heard || {}).reduce((t, [p, h]) => t.split(p).join(h), String(text)));
  for (const k of ['headline', 'dek']) {
    if (!e[k]) problems.push(`missing ${k}`);
    else {
      if (/["“”]/.test(e[k])) problems.push(`${k} has quote marks (it is our line, not theirs)`);
      if (count(e[k]) > LIMITS[k]) problems.push(`${k} is ${count(e[k])} words (max ${LIMITS[k]})`);
    }
  }
  // --fix-cuts: drop any ellipsis that hides no words (the text either side is contiguous in the transcript).
  if (fixCuts) {
    let changed = 0;
    const fix = (text) => {
      // Try each ellipsis on its own, keeping the others; drop it when the quote still matches without it.
      let t = text, skip = 0;
      for (let guard = 0; guard < 20; guard++) {
        const re = /\s*…\s*/g; let m, k = 0;
        while ((m = re.exec(t)) && k < skip) k++;
        if (!m) break;
        const before = t.slice(0, m.index), after = t.slice(m.index + m[0].length);
        if (!before || !after) { skip++; continue; }
        const joined = before + (/[.?!,;:]$/.test(before) ? ' ' : /^[A-Z]/.test(after) ? '. ' : ' ') + after;
        if (loc(joined).length) { t = joined; changed++; } else skip++; // a real cut stays
      }
      return t;
    };
    for (const x of e.exchanges || []) { x.q = fix(x.q); x.a = fix(x.a); }
    if (e.pull) e.pull = fix(e.pull);
    for (const st of e.stories || []) st.text = fix(st.text);
    if (changed) { fs.writeFileSync(path.join(dir, f), JSON.stringify(e, null, 1) + '\n'); console.log(`fixed ${slug}: removed ${changed} cut mark(s) that hid nothing`); }
  }
  const all = JSON.stringify(e);
  if (/—/.test(all)) problems.push('contains an em dash');
  if (!Array.isArray(e.exchanges) || e.exchanges.length !== 2) problems.push('needs exactly 2 exchanges');
  // more: two further exchanges for the second interview page, held to the same rules.
  if (e.more && (!Array.isArray(e.more) || e.more.length !== 2)) problems.push('more needs exactly 2 exchanges');
  const used = (e.exchanges || []).map((x) => words(x.a).slice(0, 8).join(' '));
  for (const x of e.more || []) if (used.includes(words(x.a).slice(0, 8).join(' '))) problems.push('more repeats an exchange already used');
  [...(e.exchanges || []), ...(e.more || [])].forEach((x, i) => {
    for (const k of ['q', 'a']) if (count(x[k]) > LIMITS[k]) problems.push(`exchange ${i + 1} ${k} is ${count(x[k])} words (max ${LIMITS[k]})`);
    // An optional lead-in in our own words, for a question that needs context: short, no quote marks.
    if (x.context && (count(x.context) > 12 || /["“”]/.test(x.context))) problems.push(`exchange ${i + 1} context must be our own words, max 12, no quote marks`);
    const qs = loc(x.q), as = loc(x.a);
    if (!qs.length) problems.push(`exchange ${i + 1} question not found verbatim: "${String(x.q).slice(0, 70)}"`);
    if (!as.length) problems.push(`exchange ${i + 1} answer not found verbatim: "${String(x.a).slice(0, 70)}"`);
    if (qs.length && as.length && !qs.some(([, qe]) => as.some(([as0]) => as0 >= qe && as0 - qe <= MAX_QA_GAP)))
      problems.push(`exchange ${i + 1}: the answer does not follow the question within ${MAX_QA_GAP} words`);
  });
  // Stories (optional): one moment told in the guest's own words, HONY style. The text is verbatim like any
  // quote (at most 3 cuts); the title is ours.
  (e.stories || []).forEach((st, i) => {
    const n = count(st.text);
    if (n < LIMITS.storyMin || n > LIMITS.storyMax) problems.push(`story ${i + 1} is ${n} words (${LIMITS.storyMin} to ${LIMITS.storyMax})`);
    if ((String(st.text).match(/…/g) || []).length > 3) problems.push(`story ${i + 1} has more than 3 cuts`);
    if (!loc(st.text).length) problems.push(`story ${i + 1} not found verbatim: "${String(st.text).slice(0, 70)}"`);
    if (!st.title || count(st.title) > LIMITS.storyTitle || /["“”]/.test(st.title)) problems.push(`story ${i + 1} title must be our own words, max ${LIMITS.storyTitle}, no quote marks`);
  });
  if (!e.pull) problems.push('missing pull');
  else {
    if (count(e.pull) > LIMITS.pull) problems.push(`pull is ${count(e.pull)} words (max ${LIMITS.pull})`);
    if (!loc(e.pull).length) problems.push(`pull not found verbatim: "${e.pull}"`);
  }
  // pull2: a second short line of the guest's, set large on its own page.
  if (e.pull2) {
    if (count(e.pull2) > LIMITS.pull) problems.push(`pull2 is ${count(e.pull2)} words (max ${LIMITS.pull})`);
    if (!loc(e.pull2).length) problems.push(`pull2 not found verbatim: "${e.pull2}"`);
    if (words(e.pull2).join(' ') === words(e.pull || '').join(' ')) problems.push('pull2 repeats pull');
  }
  for (const b of e.books || []) {
    // A book is a title, or { title, said } when it is spoken differently from how it is printed.
    const bw = words(typeof b === 'string' ? b : b.said || b.title);
    const ok = T.some((w, i) => bw.every((x, j) => T[i + j] === x));
    if (!ok) problems.push(`book not said in the episode: "${typeof b === 'string' ? b : b.said || b.title}"`);
  }
  if (problems.length) { bad++; console.log(`FAIL ${slug}\n  - ${problems.join('\n  - ')}`); }
  else console.log(`ok   ${slug}`);
}
console.log(`${checked} checked, ${bad} failing`);
if (bad) process.exitCode = 1;
