// Builds every Underlined issue: one numbered paperback per quarter of David Senra podcast guests.
// Run from the repo root: node scripts/paperback/make-issues.mjs [--only=6]
// Writes assets/paperback/issues/<n>/ (pages/page-XX.jpg, spine.jpg, underlined-no<n>-<yyyy>-q<q>.pdf) and
// assets/paperback/issues.json. Issue 1 is the first quarter with a guest; the quarter in progress is the
// last issue and is marked as such. Everything printed comes from guests.json, photos.json, jobs.json and
// company-logos.json; nothing is written in anyone's voice.
// Needs the out-of-repo playwright-core and Chromium used by scripts/capture-rendered-boards.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const repo = process.cwd();
const read = (f) => JSON.parse(fs.readFileSync(path.join(repo, f), 'utf8'));
const guests = read('guests.json'), jobs = read('jobs.json'), photos = read('photos.json'), logos = read('company-logos.json');
const styleHead = fs.readFileSync(path.join(repo, 'scripts/paperback/page-style.html'), 'utf8');
const only = Number((process.argv.find((a) => a.startsWith('--only=')) || '').slice(7)) || null;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (n) => n.toLocaleString('en-US');
const central = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(d);
const fetched = new Date(Math.max(...Object.values(jobs).map((b) => Date.parse(b.fetched)).filter(Number.isFinite)));
const today = central(new Date()), asOf = longDate(central(fetched));

// Guests by quarter, oldest first.
const dated = guests.map((g) => ({ ...g, date: (g.episode.title.match(/\((\d{4}-\d{2}-\d{2})\)$/) || [])[1], title: g.episode.title.replace(/ \(\d{4}-\d{2}-\d{2}\)$/, '').split(' | ')[0] })).filter((g) => g.date);
const quarterOf = (iso) => `${iso.slice(0, 4)}-Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;
const keys = [...new Set(dated.map((g) => quarterOf(g.date)))].sort();
const currentKey = quarterOf(today);

function enrich(g) {
  const companies = g.companies.filter((c) => c.note !== 'acquired or closed').map((c) => {
    const name = c.name.split(' (')[0], role = (c.name.match(/\(([^)]*)\)/) || [])[1] || '';
    const logo = logos[name]?.src ? pathToFileURL(path.join(repo, logos[name].src)).href : '';
    return { name, role, roles: (jobs[c.name]?.roles || []).length, careers: c.careers || '', logo };
  });
  return { ...g, companies, roles: companies.reduce((n, c) => n + c.roles, 0), photo: (photos[g.name] || '').replace(/\/\d+x\d+bb(\.[a-z]+)$/i, '/400x400bb$1') };
}

const initials = (n) => n.split(/\s+/).map((w) => w[0]).slice(0, 2).join('');
const mark = (c, size) => c.logo ? `<img src="${esc(c.logo)}" alt="" width="${size}" height="${size}" style="width:${size}px;height:${size}px;object-fit:contain;flex:none;">` : `<span style="width:${size}px;height:${size}px;flex:none;display:inline-flex;align-items:center;justify-content:center;background:#ececec;font-family:'Hanken Grotesk',Arial,sans-serif;font-size:6pt;font-weight:600;">${esc(initials(c.name))}</span>`;
// The episode artwork has the guest's name on the left and show and sponsor marks in the lower corners;
// the frame shows only the face, upper right, in black and white.
const face = (g, w, h, square) => `<div style="width:${w};height:${h};overflow:hidden;position:relative;background:#ddd;flex:none;"><img src="${esc(g.photo)}" alt="" style="position:absolute;width:${square ? '240%' : '215%'};right:${square ? '-14%' : '-10%'};top:-2%;filter:grayscale(1) contrast(1.05);"></div>`;

function issueHtml(key, number) {
  const [year, q] = key.split('-Q').map(Number);
  const inProgress = key === currentKey;
  const quarter = `Q${q} ${year}`, span = `${MONTHS[(q - 1) * 3]} to ${MONTHS[q * 3 - 1]} ${year}`;
  const issue = dated.filter((g) => quarterOf(g.date) === key).sort((a, b) => a.date.localeCompare(b.date)).map(enrich);
  const totalRoles = issue.reduce((n, g) => n + g.roles, 0);
  const companyCount = new Set(issue.flatMap((g) => g.companies.map((c) => c.name))).size;
  const top = [...issue].sort((a, b) => b.roles - a.roles).filter((g) => g.roles).slice(0, 3);
  const word = WORDS[number] || String(number);
  const status = inProgress ? `In progress: guests through ${longDate(issue.at(-1).date)}` : '';
  const pages = [];

  // Cover: the face grid sizes itself to the number of guests.
  const W = 5.16, H = 4.15;
  let cols = 1, cell = W;
  for (let c = 1; c <= 8; c++) { const size = Math.min((W - (c - 1) * 0.08) / c, 2.6); if (Math.ceil(issue.length / c) * (size + 0.27) <= H) { cols = c; cell = size; break; } }
  pages.push(`<section class="page ds" style="background:#fff;">
  <div style="position:absolute;top:0;left:0;right:0;height:2.95in;background:#000;color:#fff;">
    <div class="ds-eyebrow" style="position:absolute;top:0.4in;left:0.42in;right:0.42in;display:flex;justify-content:space-between;color:rgba(255,255,255,.72);"><span>No. ${number}</span><span>${quarter}${inProgress ? ' &middot; In progress' : ''}</span></div>
    <div class="ds-display" style="position:absolute;left:0.36in;bottom:0.28in;font-size:84pt;color:#fff;">Under<br>lined</div>
  </div>
  <div style="position:absolute;top:3.18in;left:0.42in;right:0.42in;font-size:12pt;line-height:15.5pt;letter-spacing:-.01em;">The guests of David Senra&rsquo;s podcast,<br>${span}</div>
  <div style="position:absolute;top:3.95in;left:0.42in;display:grid;grid-template-columns:repeat(${cols},${cell.toFixed(3)}in);gap:0.1in 0.08in;">
    ${issue.map((g) => `<div>${face(g, `${cell.toFixed(3)}in`, `${cell.toFixed(3)}in`, true)}<div style="font-size:${cell > 1.5 ? 9 : 6.4}pt;line-height:${cell > 1.5 ? 11 : 7.6}pt;margin-top:3pt;font-weight:500;">${esc(g.name)}</div></div>`).join('')}
  </div>
  <div style="position:absolute;bottom:0.42in;left:0.42in;right:0.42in;display:flex;justify-content:space-between;align-items:center;">
    <span style="font-size:8.6pt;">From the David Senra podcast &middot; <span style="color:rgba(0,0,0,.55);">A fan concept</span></span>
    <span class="ds-pill">${quarter}</span>
  </div>
</section>`);
  pages.push(`<section class="page recto"><div style="position:absolute;top:2.3in;left:0.75in;right:1.1in;">
  <div style="font-size:34pt;line-height:1;font-weight:300;letter-spacing:-.015em;font-variation-settings:'opsz' 60;">Underlined</div>
  <svg width="170" height="9" viewBox="0 0 170 9" aria-hidden="true" style="display:block;margin-top:7pt;"><path d="M2 5.4 C 40 3.8, 82 6.6, 120 4.9 S 152 4, 168 5.2" fill="none" stroke="#9a7a4a" stroke-width="1.1" stroke-linecap="round"/></svg>
  <div style="font-size:11pt;font-style:italic;color:#4a433a;margin-top:16pt;">The guests of the David Senra podcast,<br>${span}</div>
  <div class="caps" style="color:var(--soft);margin-top:46pt;">Number ${word} &middot; ${quarter}</div>
  ${status ? `<div style="font-size:8.4pt;color:var(--soft);margin-top:6pt;font-style:italic;">${esc(status)}</div>` : ''}
</div></section>`);
  pages.push(`<section class="page verso"><div class="block" style="top:auto;bottom:1in;"><div style="font-size:7.6pt;line-height:11.4pt;color:var(--soft);">
  <p style="font-size:7.6pt;line-height:11.4pt;text-align:left;text-indent:0;margin-bottom:7pt;"><i>Underlined</i> collects one quarter of guests from the David Senra podcast: who they are, the companies they built or run, and where those companies are hiring.</p>
  <p style="font-size:7.6pt;line-height:11.4pt;text-align:left;text-indent:0;margin-bottom:7pt;"><span class="caps" style="font-size:6.6pt;color:var(--note);">Fan concept.</span> Made for senrajobs.com. Not affiliated with or endorsed by David Senra, Founders, or any guest or company in it. Names, episode titles and dates come from the show&rsquo;s public episode feed. Portraits are the show&rsquo;s episode artwork, cropped. Companies and open-role counts come from senrajobs.com, read on ${asOf}; roles open and close every day, so the counts are a snapshot, not a promise.</p>
  ${inProgress ? `<p style="font-size:7.6pt;line-height:11.4pt;text-align:left;text-indent:0;margin-bottom:7pt;">This quarter is still in progress. This edition holds the guests through ${longDate(issue.at(-1).date)} and is rebuilt as new episodes air.</p>` : ''}
  <p style="font-size:7.6pt;line-height:11.4pt;text-align:left;text-indent:0;">Set in Source Serif 4, Anton and Hanken Grotesk. Number ${number}, ${quarter}.</p>
</div></div></section>`);
  const first = 5, pad = issue.length > 15 ? 2.2 : issue.length > 12 ? 3.2 : 5;
  pages.push(`<section class="page recto"><div class="block" style="top:0.9in;">
  <h2 class="section" style="margin-bottom:12pt;">Contents</h2>
  <div style="font-size:${issue.length > 15 ? 8.8 : 9.2}pt;line-height:12pt;">
    <div style="display:flex;justify-content:space-between;padding:${pad}pt 0;border-top:.5px solid var(--rule);"><i>About this issue</i><span style="color:var(--soft);">4</span></div>
    ${issue.map((g, i) => `<div style="display:grid;grid-template-columns:0.62in 1fr auto;gap:6pt;padding:${pad}pt 0;border-top:.5px solid var(--rule);align-items:baseline;"><span style="color:var(--soft);font-size:7.6pt;">${esc(longDate(g.date).replace(/ \d{4}$/, ''))}</span><span>${esc(g.name)}</span><span style="color:var(--soft);">${first + i}</span></div>`).join('')}
    <div style="display:flex;justify-content:space-between;padding:${pad}pt 0;border-top:.5px solid var(--rule);border-bottom:.5px solid var(--rule);"><i>The quarter in numbers</i><span style="color:var(--soft);">${first + issue.length}</span></div>
  </div>
</div><div class="folio">3</div></section>`);
  pages.push(`<section class="page verso"><div class="rh">Underlined &middot; ${quarter}</div><div class="block" style="top:1.45in;">
  <h2 class="section">About this issue</h2>
  <p class="dropcap">David Senra sits down with founders and the people who run the companies they built. This issue gathers ${issue.length === 1 ? 'the one guest' : `the ${issue.length} guests`} from ${span} on paper: one page each, with the episode, the companies, and where those companies are hiring${inProgress ? ' (the quarter is still in progress, so more guests will follow)' : ''}.</p>
  <p>The idea behind senrajobs.com is simple. Working for a great founder can be an apprenticeship: you learn how a company is built from the inside, and then you go and build your own. So every page ends with the open roles at that guest&rsquo;s companies, counted on ${asOf}, and a few ruled lines for your own notes.</p>
  <p>Listen to the episode, then come back and write down what you want to keep. The lines are yours. Underline, fold the corners, disagree in the margins.</p>
  <p style="text-indent:0;margin-top:12pt;font-size:8.6pt;line-height:12.6pt;color:var(--soft);">A fan concept, not affiliated with David Senra or Founders. Nothing in this issue was written or said by David Senra or his guests.</p>
</div><div class="folio">4</div></section>`);
  issue.forEach((g, i) => {
    const folio = first + i, side = folio % 2 ? 'recto' : 'verso';
    // Up to five companies get full rows; more get compact rows without the role line, in two columns past eight.
    const many = g.companies.length > 5, twoCols = g.companies.length > 8;
    const status = (c) => c.roles ? `${fmt(c.roles)} open role${c.roles === 1 ? '' : 's'}` : c.careers ? 'Careers page' : 'No careers page yet';
    const rows = (twoCols ? `<div style="display:grid;grid-template-columns:1fr 1fr;column-gap:12pt;">` : '') + g.companies.map((c) => many
      ? `<div style="display:flex;align-items:center;gap:6pt;padding:3pt 0;border-bottom:.5px solid var(--rule);">${mark(c, 14)}<span style="flex:1;min-width:0;font-size:${twoCols ? 7.8 : 8.8}pt;line-height:10pt;">${esc(c.name)}</span><span style="font-size:${twoCols ? 7.2 : 8}pt;color:${c.roles ? 'var(--ink)' : 'var(--soft)'};white-space:nowrap;font-variant-numeric:lining-nums;">${twoCols ? (c.roles ? fmt(c.roles) : '&middot;') : status(c)}</span></div>`
      : `<div style="display:flex;align-items:center;gap:8pt;padding:5pt 0;border-bottom:.5px solid var(--rule);">${mark(c, 18)}<span style="flex:1;font-size:9.4pt;line-height:11.5pt;">${esc(c.name)}${c.role ? `<span style="display:block;font-size:7.2pt;color:var(--soft);font-style:italic;">${esc(c.role)}</span>` : ''}</span><span style="font-size:8.6pt;color:${c.roles ? 'var(--ink)' : 'var(--soft)'};white-space:nowrap;font-variant-numeric:lining-nums;">${status(c)}</span></div>`).join('') + (twoCols ? '</div>' : '');
    // Ruled lines fill whatever room the company list leaves, at least two of them.
    const lines = '<div style="flex:1;min-height:38pt;background:repeating-linear-gradient(to bottom, transparent 0, transparent 18.5pt, var(--rule) 18.5pt, var(--rule) 19pt);"></div>';
    const words = g.name.split(' '), nameLines = words.length > 2 ? [words.slice(0, -1).join(' '), words.at(-1)] : words;
    pages.push(`<section class="page ${side}">
  <div class="rh">${side === 'verso' ? `Underlined &middot; ${quarter}` : esc(g.name)}</div>
  <div class="block" style="display:flex;flex-direction:column;">
    <div style="display:flex;gap:0.2in;align-items:flex-end;flex:none;">
      ${face(g, '1.62in', '2.05in', false)}
      <div style="flex:1;min-width:0;">
        <div class="ds-eyebrow" style="color:var(--gold);">Episode &middot; ${esc(longDate(g.date))}</div>
        <div class="ds-display" style="font-size:${nameLines.some((l) => l.length > 9) ? 25 : 30}pt;line-height:.9;margin-top:6pt;color:var(--ink);">${nameLines.map(esc).join('<br>')}</div>
      </div>
    </div>
    <p style="text-indent:0;margin-top:12pt;font-style:italic;font-size:10.4pt;line-height:14pt;text-align:left;">${esc(g.title)}</p>
    <div class="caps" style="color:var(--soft);margin-top:12pt;padding-bottom:4pt;border-bottom:.5px solid var(--rule);font-size:6.6pt;">Companies</div>
    ${rows}
    <p style="text-indent:0;margin-top:7pt;font-size:7.6pt;line-height:10.6pt;color:var(--soft);text-align:left;">${g.roles ? `${fmt(g.roles)} open roles on ${esc(asOf)}. ` : ''}senrajobs.com/?guest=${esc(encodeURIComponent(g.name)).replace(/%20/g, '+')}</p>
    <div class="caps" style="color:var(--soft);margin-top:12pt;font-size:6.6pt;">Notes</div>
    ${lines}
  </div>
  <div class="folio">${folio}</div>
</section>`);
  });
  const nf = first + issue.length, ns = nf % 2 ? 'recto' : 'verso';
  const nextQ = q === 4 ? `Q1 ${year + 1}` : `Q${q + 1} ${year}`;
  pages.push(`<section class="page ${ns}"><div class="rh">${ns === 'verso' ? `Underlined &middot; ${quarter}` : 'The quarter in numbers'}</div><div class="block" style="top:1.45in;">
  <h2 class="section">The quarter in numbers</h2>
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8pt;border-top:.5px solid var(--rule);border-bottom:.5px solid var(--rule);padding:12pt 0;">
    ${[[issue.length, issue.length === 1 ? 'guest' : 'guests'], [companyCount, companyCount === 1 ? 'company' : 'companies'], [totalRoles, 'open roles']].map(([n, l]) => `<div><div class="ds-display" style="font-size:30pt;color:var(--ink);">${fmt(n)}</div><div class="caps" style="color:var(--soft);font-size:6.6pt;margin-top:5pt;">${l}</div></div>`).join('')}
  </div>
  ${top.length ? `<div class="caps" style="color:var(--soft);margin-top:16pt;font-size:6.6pt;">Most open roles</div>
  ${top.map((g, i) => `<div style="display:grid;grid-template-columns:0.22in 1fr auto;gap:6pt;padding:6pt 0;border-bottom:.5px solid var(--rule);font-size:9.6pt;align-items:baseline;"><span style="color:var(--gold);">${i + 1}</span><span>${esc(g.name)}<span style="display:block;font-size:7.4pt;color:var(--soft);">${esc(g.companies.filter((c) => c.roles).map((c) => c.name).join(', '))}</span></span><span>${fmt(g.roles)}</span></div>`).join('')}` : ''}
  <p style="text-indent:0;margin-top:14pt;font-size:8.4pt;line-height:12.4pt;color:var(--soft);text-align:left;">Counted on senrajobs.com on ${esc(asOf)}. Roles open and close every day; the live list is at senrajobs.com.</p>
  <p style="text-indent:0;margin-top:16pt;font-size:8.6pt;line-height:12.6pt;color:var(--soft);text-align:left;"><span class="caps" style="font-size:6.6pt;color:var(--gold);margin-right:6pt;">Next</span>${inProgress ? `This issue grows until the end of ${quarter}; then Number ${number + 1} begins with ${nextQ}.` : `Number ${number + 1}: the guests of ${nextQ}.`}</p>
</div><div class="folio">${nf}</div></section>`);
  pages.push(`<section class="page ds" style="background:#fff;">
  <div style="position:absolute;top:0.62in;left:0.42in;right:0.42in;">
    <div class="ds-eyebrow" style="color:rgba(0,0,0,.55);">Underlined &middot; No. ${number} &middot; ${quarter}</div>
    <div style="font-size:17pt;line-height:21pt;letter-spacing:-.015em;margin-top:0.3in;">Join a great founder, learn from the inside, then go build your own.</div>
    <div style="font-size:9.6pt;line-height:14pt;margin-top:0.26in;"><i>Underlined</i> is a concept for a quarterly paperback of the guests of David Senra&rsquo;s podcast. This number holds ${issue.length === 1 ? 'the one guest' : `the ${issue.length} guests`} from ${span}, their companies, and ${fmt(totalRoles)} open roles at them.</div>
    <div style="font-size:8.4pt;line-height:12pt;margin-top:0.16in;color:rgba(0,0,0,.55);">A fan concept made for senrajobs.com. Not affiliated with or endorsed by David Senra, Founders, or the guests.</div>
  </div>
  <div style="position:absolute;bottom:0;left:0;right:0;height:2.35in;background:#000;color:#fff;">
    <div class="ds-display" style="position:absolute;left:0.36in;bottom:0.3in;font-size:64pt;">Underlined</div>
    <div style="position:absolute;right:0.42in;top:0.34in;width:1.3in;height:0.72in;background:#fff;display:flex;align-items:center;justify-content:center;font-family:'Hanken Grotesk',Arial,sans-serif;font-size:6.4pt;letter-spacing:.12em;text-transform:uppercase;color:rgba(0,0,0,.45);">ISBN placeholder</div>
  </div>
</section>`);
  // The spine, rendered separately as the 3D book's spine texture. Hidden when printing.
  const spine = `<section id="spine" style="width:0.5in;height:9in;background:#000;color:#fff;position:relative;display:flex;align-items:center;justify-content:space-between;flex-direction:column;padding:0.4in 0;">
    <span style="writing-mode:vertical-rl;font-family:'Hanken Grotesk',Arial,sans-serif;font-size:6.6pt;letter-spacing:.08em;text-transform:uppercase;font-weight:500;color:rgba(255,255,255,.72);">No. ${number}</span>
    <span style="writing-mode:vertical-rl;font-family:Anton,Impact,sans-serif;font-size:24pt;text-transform:uppercase;line-height:1;">Underlined</span>
    <span style="writing-mode:vertical-rl;font-family:'Hanken Grotesk',Arial,sans-serif;font-size:6.6pt;letter-spacing:.08em;text-transform:uppercase;font-weight:500;color:rgba(255,255,255,.72);">${quarter}</span>
  </section>`;
  const html = `${styleHead.replace(/<title>[^<]*<\/title>/, `<title>Underlined, No. ${number}, ${quarter}</title>`).replace('</style>', '@media print { #spine { display: none !important; } }\n</style>')}<body>\n${pages.join('\n')}\n${spine}\n</body>\n</html>\n`;
  return { html, meta: { number, quarter, key, span, inProgress, status, guests: issue.map((g) => ({ name: g.name, date: g.date })), companies: companyCount, roles: totalRoles, asOf, pages: pages.length } };
}

// Render each issue: check the layout, print the PDF, save page images and the spine.
const { chromium } = createRequire(path.join(process.env.LOCALAPPDATA, 'senrajobs-capture', 'package.json'))('playwright-core');
const root = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const builds = process.env.SENRA_CHROME ? [process.env.SENRA_CHROME] : fs.readdirSync(root).filter((n) => /^chromium-\d+$/.test(n)).sort((a, b) => b.slice(9) - a.slice(9)).map((b) => path.join(root, b, 'chrome-win64', 'chrome.exe')).filter((p) => fs.existsSync(p));
let browser;
for (const executablePath of builds) { try { browser = await chromium.launch({ executablePath, headless: true }); break; } catch { /* the next build */ } }
if (!browser) throw Error('No Chromium build would start');

const manifestPath = path.join(repo, 'assets/paperback/issues.json');
const previous = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : [];
const manifest = [];
const work = path.join(repo, '.cache/paperback');
fs.mkdirSync(work, { recursive: true });
for (const [i, key] of keys.entries()) {
  const number = i + 1;
  if (only && number !== only) { const kept = previous.find((p) => p.number === number); if (kept) manifest.push(kept); continue; }
  const { html, meta } = issueHtml(key, number);
  const file = path.join(work, `issue-${number}.html`);
  fs.writeFileSync(file, html);
  const out = path.join(repo, `assets/paperback/issues/${number}`);
  fs.mkdirSync(path.join(out, 'pages'), { recursive: true });
  for (const old of fs.readdirSync(path.join(out, 'pages'))) fs.unlinkSync(path.join(out, 'pages', old));
  const page = await browser.newPage({ viewport: { width: 576, height: 864 }, deviceScaleFactor: 1.5625 });
  await page.goto(pathToFileURL(file).href, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const problems = await page.evaluate(() => [...document.querySelectorAll('.page')].flatMap((pg, n) => { const b = pg.querySelector('.block'); return b && b.scrollHeight > b.clientHeight + 1 ? [`page ${n + 1} overflows by ${b.scrollHeight - b.clientHeight}px`] : []; }));
  if (problems.length) throw Error(`Issue ${number} (${meta.quarter}): ${problems.join('; ')}`);
  const pdf = `underlined-no${number}-${key.toLowerCase().replace('-', '-')}.pdf`;
  for (const old of fs.readdirSync(out).filter((f) => f.endsWith('.pdf'))) fs.unlinkSync(path.join(out, old));
  await page.pdf({ path: path.join(out, pdf), width: '6in', height: '9in', printBackground: true, preferCSSPageSize: true });
  await page.addStyleTag({ content: 'body{padding:0!important;background:none!important}.page{margin:0!important;box-shadow:none!important}' });
  const els = await page.$$('.page');
  for (const [n, el] of els.entries()) await el.screenshot({ path: path.join(out, 'pages', `page-${String(n + 1).padStart(2, '0')}.jpg`), type: 'jpeg', quality: 80 });
  await page.locator('#spine').screenshot({ path: path.join(out, 'spine.jpg'), type: 'jpeg', quality: 88 });
  await page.close();
  manifest.push({ ...meta, pdf: `/assets/paperback/issues/${number}/${pdf}`, pdfBytes: fs.statSync(path.join(out, pdf)).size, dir: `/assets/paperback/issues/${number}` });
  console.log(`No. ${number} ${meta.quarter}${meta.inProgress ? ' (in progress)' : ''}: ${meta.guests.length} guests, ${meta.pages} pages, ${(fs.statSync(path.join(out, pdf)).size / 1e6).toFixed(1)} MB`);
}
await browser.close();
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n');
console.log(`wrote ${path.relative(repo, manifestPath)} (${manifest.length} issues, roles as of ${asOf})`);
