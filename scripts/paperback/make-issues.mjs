// Builds every issue of the paperback: one numbered book per quarter of David Senra podcast guests.
// Run from the repo root: node scripts/paperback/make-issues.mjs [--only=6]
// Writes assets/paperback/issues/<n>/ (pages/page-XX.jpg, spine.jpg, the PDF) and assets/paperback/issues.json.
// Issue 1 is the first quarter with a guest; the quarter in progress is the last issue and is marked as such.
// Everything printed comes from guests.json, photos.json, jobs.json and company-logos.json; nothing is written
// in anyone's voice. Needs the out-of-repo playwright-core and Chromium used by scripts/capture-rendered-boards.mjs.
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

const dated = guests.map((g) => ({ ...g, date: (g.episode.title.match(/\((\d{4}-\d{2}-\d{2})\)$/) || [])[1], title: g.episode.title.replace(/ \(\d{4}-\d{2}-\d{2}\)$/, '').split(' | ')[0] })).filter((g) => g.date);
const quarterOf = (iso) => `${iso.slice(0, 4)}-Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;
const keys = [...new Set(dated.map((g) => quarterOf(g.date)))].sort();
const currentKey = quarterOf(today);

// Portraits. The episode artwork sets the guest's name in large type on the left, the person on the right,
// and show and sponsor marks in the lower corners. For each image, find the white gap between the lettering
// and the person, then frame the full head and shoulders (3:5, centred on the person, above the corner marks).
const ASPECT = 0.6;
async function cropPortraits(page, names) {
  const out = {};
  for (const name of names) {
    const url = (photos[name] || '').replace(/\/\d+x\d+bb(\.[a-z]+)$/i, '/600x600bb$1');
    if (!url) continue;
    const res = await page.request.get(url);
    if (!res.ok()) throw Error(`Portrait for ${name} returned ${res.status()}`);
    const src = `data:${res.headers()['content-type'] || 'image/jpeg'};base64,${(await res.body()).toString('base64')}`;
    out[name] = await page.evaluate(async ({ src, aspect }) => {
      const img = new Image(); img.src = src; await img.decode();
      const W = img.naturalWidth, H = img.naturalHeight;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, W, H).data;
      const darkIn = (x, y0, y1) => { let n = 0; for (let y = y0; y < y1; y++) { const i = (y * W + x) * 4; if (px[i] + px[i + 1] + px[i + 2] < 690) n++; } return n; };
      const top = Math.round(H * 0.03), mid = Math.round(H * 0.40); // the head band: lower rows hold clothing that spans the gap
      const cols = Array.from({ length: W }, (_, x) => darkIn(x, top, mid));
      // Start at the person (the dark mass in the right half) and walk left to the first run of near-empty
      // columns at least 1.2% wide: that is the gap between the person and the lettering. Walking from the left
      // instead can stop in the space between two letters.
      const minRun = Math.round(W * 0.012);
      let massX = 0, massW = 0;
      for (let x = Math.round(W * 0.5); x < W; x++) { massX += x * cols[x]; massW += cols[x]; }
      const personX = massW ? Math.round(massX / massW) : Math.round(W * 0.72);
      // A gap column is near-empty: under 8% of the band, so a thin horizontal stroke (the foot of an L that
      // runs into the hair) still counts as gap. The frame then starts where the person begins.
      const thin = Math.max(2, Math.round((mid - top) * 0.08));
      let left = Math.round(W * 0.52), run = 0; // fallback when no gap is found
      for (let x = personX; x > Math.round(W * 0.2); x--) {
        // Start the frame just before the person (the gap's right side), so no edge of the lettering shows.
        if (cols[x] <= thin) { run++; if (run >= minRun) { left = x + run; break; } }
        else run = 0;
      }
      // Centre the frame on the person's mass to the right of the gap.
      let sum = 0, weight = 0;
      for (let x = left; x < W; x++) { sum += x * cols[x]; weight += cols[x]; }
      const centre = weight ? sum / weight : (left + W) / 2;
      const maxH = Math.round(H * 0.87);
      let w = Math.min(W - left, Math.round(maxH * aspect)), h = Math.round(w / aspect);
      if (h > maxH) { h = maxH; w = Math.round(h * aspect); }
      const x0 = Math.max(left, Math.min(W - w, Math.round(centre - w / 2)));
      const o = document.createElement('canvas'); o.width = 480; o.height = Math.round(480 / aspect);
      const og = o.getContext('2d'); og.filter = 'grayscale(1) contrast(1.04)';
      og.drawImage(img, x0, 0, w, h, 0, 0, o.width, o.height);
      return o.toDataURL('image/jpeg', 0.86);
    }, { src, aspect: ASPECT });
  }
  return out;
}

function enrich(g, portraits) {
  const companies = g.companies.filter((c) => c.note !== 'acquired or closed').map((c) => {
    const name = c.name.split(' (')[0], role = (c.name.match(/\(([^)]*)\)/) || [])[1] || '';
    const logo = logos[name]?.src ? pathToFileURL(path.join(repo, logos[name].src)).href : '';
    return { name, role, roles: (jobs[c.name]?.roles || []).length, careers: c.careers || '', logo };
  });
  return { ...g, companies, roles: companies.reduce((n, c) => n + c.roles, 0), portrait: portraits[g.name] || '' };
}

const initials = (n) => n.split(/\s+/).map((w) => w[0]).slice(0, 2).join('');
const mark = (c, size) => c.logo ? `<img src="${esc(c.logo)}" alt="" width="${size}" height="${size}" style="width:${size}px;height:${size}px;object-fit:contain;flex:none;">` : `<span style="width:${size}px;height:${size}px;flex:none;display:inline-flex;align-items:center;justify-content:center;background:#ececec;font-family:'Hanken Grotesk',Arial,sans-serif;font-size:6pt;font-weight:600;">${esc(initials(c.name))}</span>`;
const portrait = (g, w) => `<img src="${g.portrait}" alt="" style="display:block;width:${w};height:auto;aspect-ratio:${ASPECT};object-fit:cover;flex:none;">`;
const SANS = `font-family:'Hanken Grotesk',Arial,sans-serif;`;
const EYEBROW = `${SANS}font-size:6.4pt;letter-spacing:.14em;text-transform:uppercase;font-weight:500;`;

// Cover face grid: the largest frame size whose rows fit the area; rows are centred, so a short last row sits
// in the middle.
function faceGrid(issue, width, height, gapX, nameH) {
  let best = null;
  for (let cols = 1; cols <= 8; cols++) {
    const w = Math.min((width - (cols - 1) * gapX) / cols, issue.length === 1 ? 2.3 : 1.6);
    const rows = Math.ceil(issue.length / cols), h = rows * (w / ASPECT + nameH) + (rows - 1) * 0.12;
    if (h <= height) { best = { cols, w }; break; }
  }
  const { w } = best;
  return `<div style="display:flex;flex-wrap:wrap;justify-content:center;gap:0.12in ${gapX}in;width:${width}in;">${issue.map((g) => `<div style="width:${w.toFixed(3)}in;">${portrait(g, '100%')}<div style="${SANS}font-size:${w > 1.4 ? 8 : 5.8}pt;line-height:1.25;margin-top:4pt;color:#111;text-align:center;">${esc(g.name)}</div></div>`).join('')}</div>`;
}

function issueHtml(key, number, portraits) {
  const [year, q] = key.split('-Q').map(Number);
  const inProgress = key === currentKey;
  const quarter = `Q${q} ${year}`, span = `${MONTHS[(q - 1) * 3]} to ${MONTHS[q * 3 - 1]} ${year}`;
  const issue = dated.filter((g) => quarterOf(g.date) === key).sort((a, b) => a.date.localeCompare(b.date)).map((g) => enrich(g, portraits));
  const totalRoles = issue.reduce((n, g) => n + g.roles, 0);
  const companyCount = new Set(issue.flatMap((g) => g.companies.map((c) => c.name))).size;
  const top = [...issue].sort((a, b) => b.roles - a.roles).filter((g) => g.roles).slice(0, 3);
  const word = WORDS[number] || String(number);
  const head = `David Senra &middot; ${quarter}`;
  const pages = [];

  // Cover: the top third black with the show's name and the quarter; the lower two thirds white, where the
  // guests' portraits (white backgrounds) sit. Back and spine use the same split.
  pages.push(`<section class="page" style="background:#fff;color:#111;">
  <div style="position:absolute;top:0;left:0;right:0;height:3in;background:#0e0e0e;color:#fff;">
    <div style="position:absolute;top:0.42in;left:0.5in;right:0.5in;display:flex;justify-content:space-between;${EYEBROW}color:rgba(255,255,255,.55);"><span>No. ${number}</span><span>${quarter}${inProgress ? ' &middot; in progress' : ''}</span></div>
    <div class="ds-display" style="position:absolute;left:0.46in;bottom:0.62in;font-size:54pt;line-height:.86;color:#fff;">David<br>Senra</div>
    <div style="position:absolute;left:0.5in;bottom:0.3in;${SANS}font-size:9.5pt;letter-spacing:.01em;color:rgba(255,255,255,.72);">Guests, ${span}</div>
  </div>
  <div style="position:absolute;top:3.3in;bottom:0.8in;left:0.5in;right:0.5in;display:flex;align-items:center;justify-content:center;">${faceGrid(issue, 5.0, 4.9, 0.1, 0.17)}</div>
  <div style="position:absolute;bottom:0.42in;left:0.5in;right:0.5in;display:flex;justify-content:space-between;${EYEBROW}color:rgba(0,0,0,.45);"><span>Fan edition</span><span>senrajobs.com</span></div>
</section>`);
  // Title page
  pages.push(`<section class="page recto"><div style="position:absolute;top:2.6in;left:0.75in;right:1.1in;">
  <div style="font-size:30pt;line-height:1.05;font-weight:300;letter-spacing:-.015em;font-variation-settings:'opsz' 60;">David Senra</div>
  <div style="font-size:12pt;font-style:italic;color:#333;margin-top:10pt;">Guests, ${span}</div>
  <div style="${EYEBROW}color:var(--soft);margin-top:42pt;">Number ${word}${inProgress ? ' &middot; in progress' : ''}</div>
</div></section>`);
  // Colophon
  pages.push(`<section class="page verso"><div class="block" style="top:auto;bottom:1in;"><div style="font-size:7.4pt;line-height:11pt;color:var(--soft);">
  <p style="font-size:7.4pt;line-height:11pt;text-align:left;text-indent:0;margin-bottom:6pt;">A fan edition made for senrajobs.com. Not affiliated with or endorsed by David Senra, Founders, or any guest or company in it.</p>
  <p style="font-size:7.4pt;line-height:11pt;text-align:left;text-indent:0;margin-bottom:6pt;">Names, episode titles and dates are from the show&rsquo;s public episode feed; portraits are its episode artwork, cropped. Open roles are counted on senrajobs.com on ${asOf}.${inProgress ? ` The quarter is still in progress; this edition runs through ${longDate(issue.at(-1).date)}.` : ''}</p>
  <p style="font-size:7.4pt;line-height:11pt;text-align:left;text-indent:0;">Set in Source Serif 4, Anton and Hanken Grotesk.</p>
</div></div></section>`);
  // Contents
  const first = 5, pad = issue.length > 15 ? 2.6 : issue.length > 12 ? 3.4 : 5;
  pages.push(`<section class="page recto"><div class="block" style="top:1.15in;">
  <div style="${EYEBROW}color:var(--soft);margin-bottom:14pt;">Contents</div>
  <div style="font-size:${issue.length > 15 ? 9 : 9.6}pt;line-height:12.4pt;">
    ${issue.map((g, i) => `<div style="display:grid;grid-template-columns:1fr auto;gap:6pt;padding:${pad}pt 0;border-top:.5px solid var(--rule);align-items:baseline;"><span>${esc(g.name)}</span><span style="color:var(--soft);font-variant-numeric:oldstyle-nums;">${first + i}</span></div>`).join('')}
    <div style="display:grid;grid-template-columns:1fr auto;padding:${pad}pt 0;border-top:.5px solid var(--rule);border-bottom:.5px solid var(--rule);"><i>The quarter in numbers</i><span style="color:var(--soft);font-variant-numeric:oldstyle-nums;">${first + issue.length}</span></div>
  </div>
</div><div class="folio">3</div></section>`);
  // A short note
  pages.push(`<section class="page verso"><div class="rh">${head}</div><div class="block" style="top:2.4in;">
  <p class="dropcap" style="font-size:11pt;line-height:17pt;">Working for a great founder can be an apprenticeship: learn how a company is built from the inside, then go and build your own.</p>
  <p style="font-size:11pt;line-height:17pt;">Here ${issue.length === 1 ? 'is the guest' : `are the ${issue.length} guests`} David Senra spoke with from ${span}, the companies they built or run, and where those companies are hiring. The lines after each are yours.</p>
</div><div class="folio">4</div></section>`);
  // One page per guest
  issue.forEach((g, i) => {
    const folio = first + i, side = folio % 2 ? 'recto' : 'verso';
    const many = g.companies.length > 5, twoCols = g.companies.length > 8;
    const status = (c) => c.roles ? `${fmt(c.roles)} open role${c.roles === 1 ? '' : 's'}` : c.careers ? 'Careers page' : '&mdash;';
    const rows = (twoCols ? '<div style="display:grid;grid-template-columns:1fr 1fr;column-gap:12pt;">' : '') + g.companies.map((c) => `<div style="display:flex;align-items:center;gap:${many ? 6 : 8}pt;padding:${many ? 3 : 5}pt 0;border-bottom:.5px solid var(--rule);">${mark(c, many ? 13 : 16)}<span style="flex:1;min-width:0;font-size:${twoCols ? 7.8 : many ? 8.8 : 9.4}pt;line-height:1.2;">${esc(c.name)}</span><span style="font-size:${twoCols ? 7.2 : 8.2}pt;color:${c.roles ? 'var(--ink)' : 'var(--soft)'};white-space:nowrap;font-variant-numeric:lining-nums;">${twoCols ? (c.roles ? fmt(c.roles) : '&mdash;') : status(c)}</span></div>`).join('') + (twoCols ? '</div>' : '');
    const words = g.name.split(' '), nameLines = words.length > 2 ? [words.slice(0, -1).join(' '), words.at(-1)] : words;
    pages.push(`<section class="page ${side}">
  <div class="rh">${side === 'verso' ? head : esc(g.name)}</div>
  <div class="block" style="display:flex;flex-direction:column;">
    <div style="display:flex;gap:0.22in;align-items:flex-end;flex:none;">
      ${portrait(g, '1.5in')}
      <div style="flex:1;min-width:0;padding-bottom:2pt;">
        <div style="${EYEBROW}color:var(--gold);">${esc(longDate(g.date))}</div>
        <div class="ds-display" style="font-size:${nameLines.some((l) => l.length > 9) ? 24 : 29}pt;line-height:.9;margin-top:7pt;color:var(--ink);">${nameLines.map(esc).join('<br>')}</div>
        <p style="text-indent:0;margin-top:9pt;font-style:italic;font-size:9.6pt;line-height:13pt;text-align:left;color:#222;">${esc(g.title)}</p>
      </div>
    </div>
    <div style="margin-top:16pt;border-top:.5px solid var(--rule);flex:none;">${rows}</div>
    <div style="flex:1;min-height:38pt;margin-top:14pt;background:repeating-linear-gradient(to bottom, transparent 0, transparent 18.5pt, var(--rule) 18.5pt, var(--rule) 19pt);"></div>
  </div>
  <div class="folio">${folio}</div>
</section>`);
  });
  // The quarter in numbers
  const nf = first + issue.length, ns = nf % 2 ? 'recto' : 'verso';
  pages.push(`<section class="page ${ns}"><div class="rh">${ns === 'verso' ? head : 'The quarter in numbers'}</div><div class="block" style="top:1.6in;">
  <div style="${EYEBROW}color:var(--soft);margin-bottom:14pt;">The quarter in numbers</div>
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8pt;border-top:.5px solid var(--rule);border-bottom:.5px solid var(--rule);padding:14pt 0;">
    ${[[issue.length, issue.length === 1 ? 'guest' : 'guests'], [companyCount, companyCount === 1 ? 'company' : 'companies'], [totalRoles, 'open roles']].map(([n, l]) => `<div><div class="ds-display" style="font-size:30pt;color:var(--ink);">${fmt(n)}</div><div style="${EYEBROW}color:var(--soft);margin-top:6pt;">${l}</div></div>`).join('')}
  </div>
  ${top.length ? top.map((g, i) => `<div style="display:grid;grid-template-columns:0.22in 1fr auto;gap:6pt;padding:7pt 0;border-bottom:.5px solid var(--rule);font-size:9.6pt;align-items:baseline;"><span style="color:var(--gold);">${i + 1}</span><span>${esc(g.name)}</span><span style="font-variant-numeric:lining-nums;">${fmt(g.roles)}</span></div>`).join('') : ''}
  <p style="text-indent:0;margin-top:14pt;font-size:8pt;line-height:12pt;color:var(--soft);text-align:left;">Open roles counted on ${esc(asOf)}.</p>
</div><div class="folio">${nf}</div></section>`);
  // Back cover
  pages.push(`<section class="page" style="background:#fff;color:#111;">
  <div style="position:absolute;top:0;left:0;right:0;height:3in;background:#0e0e0e;color:#fff;">
    <div style="position:absolute;top:0.42in;left:0.5in;right:0.5in;${EYEBROW}color:rgba(255,255,255,.55);">David Senra &middot; Guests &middot; ${quarter}</div>
    <div style="position:absolute;left:0.5in;right:0.9in;bottom:0.36in;font-size:15pt;line-height:20pt;font-weight:300;letter-spacing:-.01em;">Join a great founder, learn from the inside, then go build your own.</div>
  </div>
  <div style="position:absolute;bottom:0.5in;left:0.5in;right:0.5in;display:flex;justify-content:space-between;align-items:flex-end;">
    <div style="${SANS}font-size:7pt;line-height:10.5pt;color:rgba(0,0,0,.5);max-width:2.7in;">Fan edition made for senrajobs.com. Not affiliated with or endorsed by David Senra, Founders, or the guests.</div>
    <div style="width:1.2in;height:0.66in;border:.6px solid rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center;${EYEBROW}font-size:5.6pt;color:rgba(0,0,0,.4);">ISBN placeholder</div>
  </div>
</section>`);
  const spine = `<section id="spine" style="width:0.5in;height:9in;background:#fff;color:#111;position:relative;">
    <div style="position:absolute;top:0;left:0;right:0;height:3in;background:#0e0e0e;display:flex;align-items:center;justify-content:center;"><span style="writing-mode:vertical-rl;${EYEBROW}color:rgba(255,255,255,.7);">No. ${number}</span></div>
    <div style="position:absolute;top:3in;bottom:0;left:0;right:0;display:flex;align-items:center;justify-content:space-between;flex-direction:column;padding:0.4in 0 0.45in;">
      <span style="writing-mode:vertical-rl;font-family:Anton,Impact,sans-serif;font-size:21pt;text-transform:uppercase;line-height:1;">David Senra</span>
      <span style="writing-mode:vertical-rl;${EYEBROW}color:rgba(0,0,0,.5);">${quarter}</span>
    </div>
  </section>`;
  // Interior: white paper, black text, grey for secondary lines.
  const paperColours = ':root { --paper:#fff; --ink:#111; --soft:#6b6b6b; --faint:#9a9a9a; --gold:#111; --note:#444; --rule:#dedede; }';
  const html = `${styleHead.replace(/<title>[^<]*<\/title>/, `<title>David Senra, Guests, ${quarter}</title>`).replace('</style>', `${paperColours}\n@media print { #spine { display: none !important; } }\n</style>`)}<body>\n${pages.join('\n')}\n${spine}\n</body>\n</html>\n`;
  return { html, meta: { number, quarter, key, span, inProgress, guests: issue.map((g) => ({ name: g.name, date: g.date })), companies: companyCount, roles: totalRoles, asOf, pages: pages.length } };
}

// Render each issue: check the layout, print the PDF, save page images and the spine.
const { chromium } = createRequire(path.join(process.env.LOCALAPPDATA, 'senrajobs-capture', 'package.json'))('playwright-core');
const root = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const builds = process.env.SENRA_CHROME ? [process.env.SENRA_CHROME] : fs.readdirSync(root).filter((n) => /^chromium-\d+$/.test(n)).sort((a, b) => b.slice(9) - a.slice(9)).map((b) => path.join(root, b, 'chrome-win64', 'chrome.exe')).filter((p) => fs.existsSync(p));
let browser;
for (const executablePath of builds) { try { browser = await chromium.launch({ executablePath, headless: true }); break; } catch { /* the next build */ } }
if (!browser) throw Error('No Chromium build would start');

const cropper = await browser.newPage();
await cropper.setContent('<!doctype html><title>crop</title>');
const portraits = await cropPortraits(cropper, dated.map((g) => g.name));
await cropper.close();

const manifestPath = path.join(repo, 'assets/paperback/issues.json');
const previous = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : [];
const manifest = [];
const work = path.join(repo, '.cache/paperback');
fs.mkdirSync(work, { recursive: true });
for (const [i, key] of keys.entries()) {
  const number = i + 1;
  if (only && number !== only) { const kept = previous.find((p) => p.number === number); if (kept) manifest.push(kept); continue; }
  const { html, meta } = issueHtml(key, number, portraits);
  const file = path.join(work, `issue-${number}.html`);
  fs.writeFileSync(file, html);
  const out = path.join(repo, `assets/paperback/issues/${number}`);
  fs.mkdirSync(path.join(out, 'pages'), { recursive: true });
  for (const old of fs.readdirSync(path.join(out, 'pages'))) fs.unlinkSync(path.join(out, 'pages', old));
  const page = await browser.newPage({ viewport: { width: 576, height: 864 }, deviceScaleFactor: 1.5625 });
  await page.goto(pathToFileURL(file).href, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const problems = await page.evaluate(() => [...document.querySelectorAll('.page')].flatMap((pg, n) => {
    const out = [], b = pg.querySelector('.block');
    if (b && b.scrollHeight > b.clientHeight + 1) out.push(`page ${n + 1} overflows by ${b.scrollHeight - b.clientHeight}px`);
    const box = pg.getBoundingClientRect();
    for (const el of pg.querySelectorAll('img,div')) { const r = el.getBoundingClientRect(); if (r.width && (r.bottom > box.bottom + 0.5 || r.right > box.right + 0.5)) { out.push(`page ${n + 1} has content past the trim`); break; } }
    return out;
  }));
  if (problems.length) throw Error(`Issue ${number} (${meta.quarter}): ${problems.join('; ')}`);
  const pdf = `david-senra-guests-no${number}-${key.toLowerCase()}.pdf`;
  for (const old of fs.readdirSync(out).filter((f) => f.endsWith('.pdf'))) fs.unlinkSync(path.join(out, old));
  await page.pdf({ path: path.join(out, pdf), width: '6in', height: '9in', printBackground: true, preferCSSPageSize: true });
  await page.addStyleTag({ content: 'body{padding:0!important;background:none!important}.page{margin:0!important;box-shadow:none!important}' });
  const els = await page.$$('.page');
  for (const [n, el] of els.entries()) await el.screenshot({ path: path.join(out, 'pages', `page-${String(n + 1).padStart(2, '0')}.jpg`), type: 'jpeg', quality: 82 });
  await page.locator('#spine').screenshot({ path: path.join(out, 'spine.jpg'), type: 'jpeg', quality: 88 });
  await page.close();
  manifest.push({ ...meta, pdf: `/assets/paperback/issues/${number}/${pdf}`, pdfBytes: fs.statSync(path.join(out, pdf)).size, dir: `/assets/paperback/issues/${number}` });
  console.log(`No. ${number} ${meta.quarter}${meta.inProgress ? ' (in progress)' : ''}: ${meta.guests.length} guest${meta.guests.length === 1 ? '' : 's'}, ${meta.pages} pages, ${(fs.statSync(path.join(out, pdf)).size / 1e6).toFixed(1)} MB`);
}
await browser.close();
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n');
console.log(`wrote ${path.relative(repo, manifestPath)} (${manifest.length} issues, roles as of ${asOf})`);
