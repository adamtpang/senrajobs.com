// Builds every issue of the paperback: one numbered book per quarter of David Senra podcast guests.
// Run from the repo root: node scripts/paperback/make-issues.mjs [--only=6]
// Writes assets/paperback/issues/<n>/ (pages/page-XX.jpg, spine.jpg, the PDF) and assets/paperback/issues.json.
// Issue 1 is the first quarter with a guest; the current quarter is the last issue and says which date it runs through.
// Every page's text is also saved with its position (pages/text.json), so the reader can lay real text over the page image.
// Facts come from guests.json, photos.json, jobs.json and company-logos.json. Each guest gets a spread: the
// portrait on the left, and on the right the words in data/paperback-editorial/<slug>.json (a headline and a
// summary line that are ours, and exchanges and a pull quote that are the speakers' own words, checked against
// the transcripts by scripts/paperback/check-editorial.mjs). A guest without a file gets a plain spread with
// the episode title. Needs the out-of-repo playwright-core and Chromium used by
// scripts/capture-rendered-boards.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const repo = process.cwd();
const read = (f) => JSON.parse(fs.readFileSync(path.join(repo, f), 'utf8'));
const guests = read('guests.json'), jobs = read('jobs.json'), photos = read('photos.json'), logos = read('company-logos.json');
const slugOf = (name) => name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/'/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const editorialDir = path.join(repo, 'data/paperback-editorial');
const editorial = Object.fromEntries((fs.existsSync(editorialDir) ? fs.readdirSync(editorialDir) : []).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(editorialDir, f), 'utf8'))]));
const tools = createRequire(path.join(process.env.LOCALAPPDATA, 'senrajobs-capture', 'package.json'));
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
// A guest's later episodes come from editorial files that name the guest and the date (e.g. tobi-lutke-2.json);
// they reuse the guest's portrait and companies. Names print as displayName when a file gives one.
for (const g of dated) g.slug = slugOf(g.name);
for (const [slug, e] of Object.entries(editorial)) {
  if (!e.guest || !e.date) continue;
  const base = guests.find((x) => x.name === e.guest);
  if (!base) throw Error(`${slug}.json names a guest that is not in guests.json: ${e.guest}`);
  dated.push({ ...base, date: e.date, title: e.title || '', slug });
}
// A guest is printed once their words have been chosen and checked: no editorial file yet, no pages yet.
for (let i = dated.length - 1; i >= 0; i--) if (!editorial[dated[i].slug]) { console.log(`not in the book yet (no editorial file): ${dated[i].name}`); dated.splice(i, 1); }
for (const g of dated) g.display = editorial[g.slug]?.displayName || editorial[slugOf(g.name)]?.displayName || g.name;
const quarterOf = (iso) => `${iso.slice(0, 4)}-Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;
const keys = [...new Set(dated.map((g) => quarterOf(g.date)))].sort();
const currentKey = quarterOf(today);

// Portraits. The episode artwork sets the guest's name in large type on the left, the person on the right,
// and show and sponsor marks in the lower corners. For each image, find the white gap between the lettering
// and the person, then frame the full head and shoulders (3:5, centred on the person, above the corner marks).
// The spread's left page uses a larger frame (FRAME, the page below its top margin): the person centred, cut
// above the corner marks, and any lettering left of the gap painted out with the artwork's own background.
const ASPECT = 0.6, FRAME = 6 / 8.08;
async function cropPortraits(page, names, mode = 'face') {
  const out = {};
  for (const name of names) {
    const url = (photos[name] || '').replace(/\/\d+x\d+bb(\.[a-z]+)$/i, mode === 'face' ? '/600x600bb$1' : '/1600x1600bb$1');
    if (!url) continue;
    const res = await page.request.get(url);
    if (!res.ok()) throw Error(`Portrait for ${name} returned ${res.status()}`);
    const src = `data:${res.headers()['content-type'] || 'image/jpeg'};base64,${(await res.body()).toString('base64')}`;
    out[name] = await page.evaluate(async ({ src, aspect, mode, frame }) => {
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
      if (mode === 'spread') {
        const h = Math.round(H * 0.86), w = Math.min(W, Math.round(h * frame));
        const x0 = Math.max(0, Math.min(W - w, Math.round(centre - w / 2)));
        const o = document.createElement('canvas'); o.width = w; o.height = h;
        const og = o.getContext('2d');
        og.filter = 'grayscale(1) contrast(1.04)';
        og.drawImage(img, x0, 0, w, h, 0, 0, w, h);
        og.filter = 'none';
        if (x0 < left) {
          // Lettering left of the gap: erase dark shapes there that are not joined to the person. Work on a 2px
          // grid; the person is every dark cell reachable from the right of the gap. Large unreached shapes in the
          // upper two thirds are letters (clothing details are small or joined to the body).
          const S = 2, gw = Math.ceil(w / S), gh = Math.ceil(h / S), gl = Math.floor((left - x0) / S);
          const darkCell = new Uint8Array(gw * gh);
          for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) { const x = x0 + gx * S, y = gy * S, i = (y * W + x) * 4; if (px[i] + px[i + 1] + px[i + 2] < 690) darkCell[gy * gw + gx] = 1; }
          const seen = new Int32Array(gw * gh).fill(-1), queue = new Int32Array(gw * gh); let barrier = null;
          const flood = (start, label) => { let qh = 0, qt = 0, n = 0, minY = gh, minX = gw, maxX = 0; queue[qt++] = start; seen[start] = label;
            while (qh < qt) { const c = queue[qh++], cx = c % gw, cy = (c - cx) / gw; n++; if (cy < minY) minY = cy; if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
              for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue; if (barrier && nx < gl && cx >= gl && !barrier[ny]) continue; const k = ny * gw + nx; if (darkCell[k] && seen[k] < 0) { seen[k] = label; queue[qt++] = k; } } }
            return { n, minY, minX, maxX }; };
          // The person may only spread left of the gap line through a tall crossing (shoulders); a thin stroke
          // touching the hair (the foot of a letter) is not a way through.
          const cross = new Uint8Array(gh); { let y = 0; while (y < gh) { if (!darkCell[y * gw + gl]) { y++; continue; } let e = y; while (e < gh && darkCell[e * gw + gl]) e++; if (e - y >= gh * 0.06) for (let k = y; k < e; k++) cross[k] = 1; y = e; } }
          barrier = cross;
          // Right of the gap line: each dark shape gets a label. Shapes that stay within a narrow strip beside
          // the line are slivers of lettering (the tip of a stroke); everything else is the person.
          const erase = [];
          let label = 0;
          for (let gy = 0; gy < gh; gy++) for (let gx = gl; gx < gw; gx++) {
            const k = gy * gw + gx; if (!darkCell[k] || seen[k] >= 0) continue;
            const c = flood(k, label);
            if (c.maxX < gl + gw * 0.06 && c.n >= 6 && c.minY < gh * 0.6) erase.push([label, c]);
            label++;
          }
          barrier = null;
          for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gl; gx++) {
            const k = gy * gw + gx; if (!darkCell[k] || seen[k] >= 0) continue;
            const c = flood(k, label);
            if (c.n >= 40 && c.minY <= gh * 0.78) erase.push([label, c]);
            label++;
          }
          const bg = (() => { const i = (2 * W + left) * 4; const v = Math.round((px[i] + px[i + 1] + px[i + 2]) / 3); return `rgb(${v},${v},${v})`; })();
          og.fillStyle = bg;
          for (const [id, c] of erase) for (let yy = 0; yy < gh; yy++) for (let xx = c.minX; xx <= c.maxX; xx++) if (seen[yy * gw + xx] === id) og.fillRect(xx * S - 3, yy * S - 3, S + 6, S + 6);
        }
        return o.toDataURL('image/jpeg', 0.88);
      }
      const maxH = Math.round(H * 0.87);
      let w = Math.min(W - left, Math.round(maxH * aspect)), h = Math.round(w / aspect);
      if (h > maxH) { h = maxH; w = Math.round(h * aspect); }
      const x0 = Math.max(left, Math.min(W - w, Math.round(centre - w / 2)));
      const o = document.createElement('canvas'); o.width = 480; o.height = Math.round(480 / aspect);
      const og = o.getContext('2d'); og.filter = 'grayscale(1) contrast(1.04)';
      og.drawImage(img, x0, 0, w, h, 0, 0, o.width, o.height);
      return o.toDataURL('image/jpeg', 0.86);
    }, { src, aspect: ASPECT, mode, frame: FRAME });
  }
  return out;
}

function enrich(g, portraits, big = {}) {
  const companies = g.companies.filter((c) => c.note !== 'acquired or closed').map((c) => {
    const name = c.name.split(' (')[0], role = (c.name.match(/\(([^)]*)\)/) || [])[1] || '';
    const logo = logos[name]?.src ? pathToFileURL(path.join(repo, logos[name].src)).href : '';
    return { name, role, roles: (jobs[c.name]?.roles || []).length, careers: c.careers || '', logo };
  });
  return { ...g, companies, roles: companies.reduce((n, c) => n + c.roles, 0), portrait: portraits[g.name] || '', big: big[g.name] || '' };
}

const initials = (n) => n.split(/\s+/).map((w) => w[0]).slice(0, 2).join('');
const mark = (c, size) => c.logo ? `<img src="${esc(c.logo)}" alt="" width="${size}" height="${size}" style="width:${size}px;height:${size}px;object-fit:contain;flex:none;">` : `<span style="width:${size}px;height:${size}px;flex:none;display:inline-flex;align-items:center;justify-content:center;background:#ececec;font-family:'Hanken Grotesk',Arial,sans-serif;font-size:6pt;font-weight:600;">${esc(initials(c.name))}</span>`;
const portrait = (g, w) => `<img src="${g.big}" alt="" style="display:block;width:${w};height:auto;aspect-ratio:${FRAME};object-fit:cover;flex:none;">`;
const SANS = `font-family:'Hanken Grotesk',Arial,sans-serif;`;
const EYEBROW = `${SANS}font-size:6.4pt;letter-spacing:.14em;text-transform:uppercase;font-weight:500;`;

// Cover face grid: the largest frame size whose rows fit the area; rows are centred, so a short last row sits
// in the middle.
function faceGrid(issue, width, height, gapX, nameH) {
  let best = null;
  for (let cols = 1; cols <= 8; cols++) {
    const w = Math.min((width - (cols - 1) * gapX) / cols, issue.length === 1 ? 2.7 : 1.7);
    const rows = Math.ceil(issue.length / cols), h = rows * (w / FRAME + nameH) + (rows - 1) * 0.12;
    if (cols > 1 && cols < 8 && issue.length > cols && issue.length % cols === 1) continue; // no face alone on the last row
    if (h <= height) { best = { cols, w }; break; }
  }
  const w = Math.floor(best.w * 1000) / 1000; // rounded down: rounding up pushes a full row past the width and wraps it
  return `<div style="display:flex;flex-wrap:wrap;justify-content:center;gap:0.12in ${gapX}in;width:${width}in;">${issue.map((g) => `<div style="width:${w.toFixed(3)}in;">${portrait(g, '100%')}<div style="${SANS}font-size:${w > 1.4 ? 8 : 6.2}pt;font-weight:500;line-height:1.2;margin-top:4pt;color:#000;text-align:center;">${tx(g.display)}</div></div>`).join('')}</div>`;
}

// Editorial type, after the Colossus Review: a serif display face in sentence case, a light grotesque for
// summaries and labels, generous white space. Source Serif 4 and Hanken Grotesk throughout.
const SERIF = `font-family:'Source Serif 4',Georgia,serif;`;
const KICK = `${SANS}font-size:6.6pt;letter-spacing:.14em;text-transform:uppercase;font-weight:500;`;
const SMALL = `${SANS}font-size:5.8pt;letter-spacing:.12em;text-transform:uppercase;font-weight:500;color:#888;`;
// Printer's marks: curly quotes and apostrophes, a real ellipsis. Applied to every line of text we print.
const typo = (s) => String(s ?? '').replace(/\.\.\./g, '…').replace(/(^|[\s(\[…“‘])"/g, '$1“').replace(/"/g, '”').replace(/(^|[\s(\[…“])'/g, '$1‘').replace(/'/g, '’');
const tx = (s) => esc(typo(s));
const quote = tx;
function guestSpread(g, number, folio) {
  const e = editorial[g.slug];
  const photo = `<section class="page verso" style="background:#fff;">
  <div style="position:absolute;left:0.5in;top:0.55in;${SMALL}color:#777;">Photograph: episode artwork, David Senra</div>
  <div style="position:absolute;top:0.92in;left:0;right:0;bottom:0;overflow:hidden;background:#fff;">${g.big ? `<img src="${g.big}" alt="" style="display:block;width:100%;height:100%;object-fit:cover;object-position:50% 0;">` : ''}</div>
  <div style="position:absolute;inset:0 0 0 auto;width:0.35in;background:linear-gradient(to left,rgba(0,0,0,.10),transparent);"></div>
</section>`;
  const second = !!(e?.more?.length && e.pull2);
  // An optional lead-in in our own words, above a question that needs context.
  const lead = (x) => `${x.context ? `<p style="${SERIF}font-style:italic;font-size:calc(8.6pt * var(--s, 1));line-height:1.4;color:#666;margin-bottom:4pt;text-align:left;text-indent:0;">${tx(x.context)}</p>` : ''}`;
  const exchanges = e ? e.exchanges.map((x) => `${lead(x)}<p style="${SERIF}font-size:calc(10.6pt * var(--s, 1));line-height:1.55;font-weight:600;margin-bottom:8pt;text-align:left;text-indent:0;hyphens:manual;-webkit-hyphens:manual;"><span style="${SANS}font-size:6pt;letter-spacing:.12em;text-transform:uppercase;font-weight:600;margin-right:5pt;">Senra</span>${quote(x.q)}</p>
      <p style="${SERIF}font-size:calc(10.6pt * var(--s, 1));line-height:1.55;margin-bottom:8pt;text-align:left;text-indent:0;hyphens:manual;-webkit-hyphens:manual;"><span style="${SANS}font-size:6pt;letter-spacing:.12em;text-transform:uppercase;font-weight:600;margin-right:5pt;">${tx(g.display.split(' ').at(-1))}</span>${quote(x.a)}</p>`) : [];
  const books = e?.books?.length ? `<div style="${SMALL}margin-bottom:5pt;">Books that came up</div><div style="${SANS}font-size:8pt;line-height:1.5;font-weight:300;color:#222;">${e.books.map((b) => `<i style="${SERIF}font-weight:400;">${tx(typeof b === 'string' ? b : b.title)}</i>`).join(', ')}</div>` : '';
  const text = `<section class="page recto" style="background:#fff;">
  <div class="col" style="position:absolute;left:0.78in;right:0.62in;top:0.62in;bottom:0.5in;display:flex;flex-direction:column;">
    <div style="text-align:center;${KICK}">Interview &middot; No. ${number}</div>
    <div style="text-align:center;${SERIF}font-size:${e && e.headline.length > 26 ? 28 : 33}pt;line-height:1.02;font-weight:500;font-variation-settings:'opsz' 60;letter-spacing:-.012em;margin-top:12pt;">${tx(e ? e.headline : g.name)}</div>
    <div style="text-align:center;${SANS}font-size:10pt;line-height:1.42;font-weight:300;color:#333;margin:9pt .2in 0;">${tx(e ? e.dek : g.title)}</div>
    <div style="text-align:center;${SERIF}font-style:italic;font-size:7.8pt;color:#555;margin-top:8pt;">From David Senra&rsquo;s conversation with ${tx(g.display)}</div>
    <div style="text-align:center;${SMALL}margin:5pt 0 9pt;flex:none;">${esc(longDate(g.date))}</div>
    <div style="width:0.5in;border-top:1px solid #111;margin:auto auto 15pt;"></div>
    ${e ? `${exchanges[0]}
    <div style="margin:8pt 0 14pt;padding:12pt .2in;border-top:1px solid #111;border-bottom:1px solid #111;text-align:center;${SERIF}font-style:italic;font-size:calc(${e.pull.length > 70 ? 14.5 : 17}pt * var(--s, 1));line-height:1.22;font-variation-settings:'opsz' 40;">&ldquo;${quote(e.pull)}&rdquo;</div>
    ${exchanges[1]}
    <div style="${SANS}font-size:6.4pt;line-height:1.4;font-weight:300;color:#888;margin-top:2pt;margin-bottom:auto;">Excerpts lightly edited: filler words removed; cuts marked &hellip;</div>` : `<div style="margin-bottom:auto;"></div>`}
    ${books && !second ? `<div style="border-top:1px solid #dcdcdc;padding-top:8pt;flex:none;">${books}</div>` : ''}
  </div>
  <div class="folio" style="right:0.62in;bottom:0.28in;">${folio + 1}</div>
</section>`;
  if (!second) return [photo, text];
  // Second spread: two more exchanges on the left, and one line of the guest's set large on black on the right.
  const qa = (x) => `${lead(x)}<p style="${SERIF}font-size:calc(11pt * var(--s, 1));line-height:1.55;font-weight:600;margin-bottom:8pt;text-align:left;text-indent:0;hyphens:manual;-webkit-hyphens:manual;"><span style="${SANS}font-size:6pt;letter-spacing:.12em;text-transform:uppercase;font-weight:600;margin-right:5pt;">Senra</span>${quote(x.q)}</p>
      <p style="${SERIF}font-size:calc(11pt * var(--s, 1));line-height:1.55;margin-bottom:8pt;text-align:left;text-indent:0;hyphens:manual;-webkit-hyphens:manual;"><span style="${SANS}font-size:6pt;letter-spacing:.12em;text-transform:uppercase;font-weight:600;margin-right:5pt;">${tx(g.display.split(' ').at(-1))}</span>${quote(x.a)}</p>`;
  const more = `<section class="page verso" style="background:#fff;">
  <div class="col" style="position:absolute;left:0.62in;right:0.78in;top:0.62in;bottom:0.5in;display:flex;flex-direction:column;">
    <div style="display:flex;justify-content:space-between;${KICK}"><span>${tx(g.display)}</span><span style="color:#888;">Interview, continued</span></div>
    <div style="border-top:1px solid #111;margin:9pt 0 18pt;"></div>
    ${qa(e.more[0])}
    <div style="width:0.5in;border-top:1px solid #111;margin:10pt auto 16pt;"></div>
    ${qa(e.more[1])}
    <div style="${SANS}font-size:6.4pt;line-height:1.4;font-weight:300;color:#888;margin-top:2pt;margin-bottom:auto;">Excerpts lightly edited: filler words removed; cuts marked &hellip;</div>
    ${books ? `<div style="border-top:1px solid #dcdcdc;padding-top:8pt;flex:none;">${books}</div>` : ''}
  </div>
  <div class="folio" style="left:0.62in;bottom:0.28in;">${folio + 2}</div>
</section>`;
  const len = e.pull2.length;
  const line = `<section class="page recto" style="background:#0e0e0e;color:#fff;">
  <div style="position:absolute;left:0.7in;right:0.7in;top:0.62in;${SMALL}color:rgba(255,255,255,.55);">${tx(g.display)}</div>
  <div class="col" style="position:absolute;left:0.7in;right:0.7in;top:1.2in;bottom:1.2in;display:flex;flex-direction:column;justify-content:center;">
    <div style="${SERIF}font-size:60pt;line-height:.6;height:26pt;color:rgba(255,255,255,.5);">&ldquo;</div>
    <div style="${SERIF}font-size:calc(${len > 90 ? 27 : len > 60 ? 32 : len > 35 ? 38 : 46}pt * var(--s, 1));line-height:1.1;font-weight:500;letter-spacing:-.016em;font-variation-settings:'opsz' 60;hyphens:manual;-webkit-hyphens:manual;">${quote(e.pull2)}</div>
    <div style="width:0.5in;border-top:1px solid rgba(255,255,255,.6);margin:22pt 0 0;"></div>
  </div>
  <div style="position:absolute;left:0.7in;right:0.7in;bottom:0.5in;${SERIF}font-style:italic;font-size:8.6pt;line-height:1.4;color:rgba(255,255,255,.7);">${tx(g.display)}, to David Senra, ${esc(longDate(g.date))}</div>
  <div class="folio" style="right:0.62in;bottom:0.28in;color:rgba(255,255,255,.5);">${folio + 3}</div>
</section>`;
  return [photo, text, more, line];
}

// A story spread, after Humans of New York: one moment in the guest's own words. Left, the portrait filling the
// page as it does on the guest's first spread, fading to black under our title; right, the story set large. Stories come from the guest's
// editorial file and are checked word for word like every other quote.
function storySpread(g, story, folio) {
  const left = `<section class="page verso" style="background:#0e0e0e;color:#fff;">
  ${g.big ? `<img src="${g.big}" alt="" style="position:absolute;left:0;top:0;display:block;width:100%;height:auto;">` : ''}
  <div style="position:absolute;inset:0;background:linear-gradient(to bottom,rgba(14,14,14,0) 57%,rgba(14,14,14,.85) 70%,#0e0e0e 77%);"></div>
  <div style="position:absolute;left:0.6in;right:0.6in;top:6.95in;${SMALL}color:rgba(255,255,255,.6);">A story &middot; ${tx(g.display)}</div>
  <div style="position:absolute;left:0.58in;right:0.6in;top:7.2in;${SERIF}font-size:${story.title.length > 30 ? 26 : 30}pt;line-height:1.04;font-weight:500;letter-spacing:-.014em;font-variation-settings:'opsz' 60;">${tx(story.title)}</div>
  <div style="position:absolute;left:0.6in;right:0.6in;bottom:0.5in;${SERIF}font-style:italic;font-size:8.6pt;line-height:1.4;color:rgba(255,255,255,.7);">Told to David Senra, ${esc(longDate(g.date))}</div>
  <div class="folio" style="left:0.6in;bottom:0.28in;color:rgba(255,255,255,.5);">${folio}</div>
</section>`;
  const right = `<section class="page recto" style="background:#fff;">
  <div class="col" style="position:absolute;left:0.78in;right:0.7in;top:0.7in;bottom:0.6in;display:flex;flex-direction:column;">
    <div style="margin-top:auto;${SERIF}font-size:54pt;line-height:.6;height:22pt;color:#111;">&ldquo;</div>
    <p style="${SERIF}font-size:calc(${((n) => n > 150 ? 15 : n > 125 ? 16 : n > 100 ? 17 : 18)(story.text.split(/\s+/).length)}pt * var(--s, 1));line-height:1.45;text-align:left;text-indent:0;hyphens:manual;-webkit-hyphens:manual;letter-spacing:-.003em;">${quote(story.text)}</p>
    <div style="width:0.5in;border-top:1px solid #111;margin:16pt 0 9pt;"></div>
    <div style="${SMALL}color:#111;">${tx(g.display)}</div>
    <div style="${SANS}font-size:6.4pt;line-height:1.4;font-weight:300;color:#888;margin-top:4pt;margin-bottom:auto;">In the guest&rsquo;s own words, lightly edited: filler words removed; cuts marked &hellip;</div>
  </div>
  <div class="folio" style="right:0.62in;bottom:0.28in;">${folio + 1}</div>
</section>`;
  return [left, right];
}

function issueHtml(key, number, portraits, big) {
  const [year, q] = key.split('-Q').map(Number);
  const inProgress = key === currentKey;
  const quarter = `Q${q} ${year}`, span = `${MONTHS[(q - 1) * 3]} to ${MONTHS[q * 3 - 1]} ${year}`;
  const issue = dated.filter((g) => quarterOf(g.date) === key).sort((a, b) => a.date.localeCompare(b.date)).map((g) => enrich(g, portraits, big));
  const word = WORDS[number] || String(number);
  // The current quarter is an edition that runs through its latest episode.
  const last = issue.at(-1).date, through = inProgress ? `through ${Number(last.slice(8))} ${MONTHS[Number(last.slice(5, 7)) - 1]}` : '';
  const head = `David Senra &middot; ${quarter}`;
  // A guest with two interviews in the quarter has two sections, but is one face and one name on the covers.
  const people = issue.filter((g, i) => issue.findIndex((x) => x.name === g.name) === i), twice = (g) => issue.filter((x) => x.name === g.name).length > 1;
  const pages = [];

  // Cover: the top third black with the show's name set in the serif and the quarter; the lower two thirds
  // white, where the guests' portraits (white backgrounds) sit. Back and spine use the same split.
  pages.push(`<section class="page" style="background:#fff;color:#111;">
  <div style="position:absolute;top:0;left:0;right:0;height:3in;background:#0e0e0e;color:#fff;">
    <div style="position:absolute;top:0.42in;left:0.5in;right:0.5in;display:flex;justify-content:space-between;${EYEBROW}color:rgba(255,255,255,.55);"><span>No. ${number}</span><span>${quarter}${through ? ` &middot; ${through}` : ''}</span></div>
    <div style="position:absolute;left:0.47in;bottom:0.66in;${SERIF}font-size:50pt;line-height:.98;font-weight:500;letter-spacing:-.018em;font-variation-settings:'opsz' 60;color:#fff;">David Senra</div>
    <div style="position:absolute;left:0.5in;bottom:0.34in;${SERIF}font-style:italic;font-size:11pt;color:rgba(255,255,255,.75);">Guests, ${span}. A fan edition.</div>
  </div>
  <div style="position:absolute;top:3.3in;bottom:0.8in;left:0.5in;right:0.5in;display:flex;align-items:center;justify-content:center;">${faceGrid(people, 5.0, 4.9, 0.1, 0.17)}</div>
  <div style="position:absolute;bottom:0.42in;left:0.5in;right:0.5in;display:flex;justify-content:space-between;${EYEBROW}font-size:7pt;font-weight:600;color:#111;"><span>A fan edition</span><span>Not affiliated with or endorsed by David Senra</span></div>
</section>`);
  // Page 1, title (recto)
  pages.push(`<section class="page recto"><div style="position:absolute;top:2.6in;left:0.75in;right:1.1in;">
  <div style="font-size:30pt;line-height:1.05;font-weight:400;letter-spacing:-.015em;font-variation-settings:'opsz' 60;">David Senra</div>
  <div style="font-size:12pt;font-style:italic;color:#333;margin-top:10pt;">Guests, ${span}</div>
  <div style="${EYEBROW}color:var(--soft);margin-top:42pt;">A fan edition &middot; Number ${word}${through ? ` &middot; ${through}` : ''}</div>
</div></section>`);
  // Page 2, colophon (verso)
  pages.push(`<section class="page verso"><div class="block" style="top:auto;bottom:1in;"><div style="font-size:7.4pt;line-height:11pt;color:var(--soft);">
  <p style="font-size:7.4pt;line-height:11pt;text-align:left;text-indent:0;margin-bottom:6pt;">A fan edition. Not affiliated with or endorsed by David Senra, Founders, or any guest or company in it.</p>
  <p style="font-size:7.4pt;line-height:11pt;text-align:left;text-indent:0;margin-bottom:6pt;">Names, episode titles and dates are from the show&rsquo;s public episode feed; portraits are its episode artwork, cropped. Quotes are the speakers&rsquo; own words from the episodes, with filler words removed and cuts marked; headlines and summary lines are ours.${inProgress ? ` This edition covers the quarter through ${longDate(last)}.` : ''}</p>
  <p style="font-size:7.4pt;line-height:11pt;text-align:left;text-indent:0;">Set in Source Serif 4 and Hanken Grotesk.</p>
</div></div><div class="folio">2</div></section>`);
  // Page 3, contents and a short note (recto). Guest spreads then start on page 4, portrait on the left.
  const first = 4;
  // Each guest takes a spread, plus one more per story; starts[i] is the guest's first page.
  const storiesOf = (g) => editorial[g.slug]?.stories || [];
  const spreadsOf = (g) => { const e = editorial[g.slug]; return e?.more?.length && e.pull2 ? 2 : 1; };
  const starts = []; { let p = first; for (const g of issue) { starts.push(p); p += spreadsOf(g) * 2 + 2 * storiesOf(g).length; } starts.push(p); }
  const small = issue.length > 12, rowPad = issue.length > 15 ? 2.4 : issue.length > 10 ? 3.2 : 4.6;
  pages.push(`<section class="page recto"><div class="block" style="top:0.95in;display:flex;flex-direction:column;">
  <div style="${EYEBROW}color:var(--soft);margin-bottom:12pt;">Contents</div>
  <div style="font-size:${small ? 8.8 : 9.6}pt;line-height:12pt;">
    ${issue.map((g, i) => { const e = editorial[g.slug]; return `<div style="display:grid;grid-template-columns:1fr auto;gap:6pt;padding:${rowPad}pt 0;border-top:.5px solid var(--rule);align-items:baseline;"><span>${tx(g.display)}${e && (!small || twice(g)) ? `<span style="color:var(--soft);font-style:italic;"> &middot; ${tx(e.headline)}</span>` : ''}</span><span style="color:var(--soft);font-variant-numeric:oldstyle-nums;">${starts[i]}</span></div>`; }).join('')}
    <div style="display:grid;grid-template-columns:1fr auto;padding:${rowPad}pt 0;border-top:.5px solid var(--rule);border-bottom:.5px solid var(--rule);"><i>Books from this issue</i><span style="color:var(--soft);font-variant-numeric:oldstyle-nums;">${starts.at(-1)}</span></div>
  </div>
  <p style="margin-top:auto;font-size:9pt;line-height:13.5pt;text-align:left;text-indent:0;color:#333;">${people.length === 1 ? 'The guest' : `The ${people.length} guests`} David Senra spoke with from ${span}, in their own words.</p>
</div><div class="folio">3</div></section>`);
  // A spread per guest: portrait on the left (even page), the interview on the right.
  issue.forEach((g, i) => { pages.push(...guestSpread(g, number, starts[i])); storiesOf(g).forEach((st, k) => pages.push(...storySpread(g, st, starts[i] + 2 * (spreadsOf(g) + k)))); });
  // Books from this issue (verso, after the last spread): every title named in the quarter's episodes.
  const nf = starts.at(-1);
  const shelf = issue.map((g) => [g, editorial[g.slug]?.books || []]).filter(([, b]) => b.length);
  pages.push(`<section class="page verso"><div class="rh">${head}</div><div class="col" style="position:absolute;left:1.2in;right:0.7in;top:0.9in;bottom:0.8in;display:flex;flex-direction:column;">
  <div style="${EYEBROW}color:var(--soft);margin-bottom:12pt;">Books from this issue</div>
  ${shelf.map(([g, b]) => `<div style="padding:calc(${shelf.length > 12 ? 3.4 : 5}pt * var(--s, 1)) 0;border-top:.5px solid var(--rule);"><div style="${SMALL}color:#111;margin-bottom:1.5pt;">${tx(g.display)}</div><div style="${SERIF}font-style:italic;font-size:calc(${shelf.length > 12 ? 8.6 : 9.4}pt * var(--s, 1));line-height:1.36;">${b.map((x) => tx(typeof x === 'string' ? x : x.title)).join(', ')}</div></div>`).join('')}
  <p style="text-indent:0;margin-top:10pt;font-size:7.4pt;line-height:11pt;color:var(--soft);text-align:left;">Titles named in the episodes, by either speaker.</p>
</div><div class="folio">${nf}</div></section>`);
  // Back cover
  pages.push(`<section class="page" style="background:#fff;color:#111;">
  <div style="position:absolute;top:0;left:0;right:0;height:3in;background:#0e0e0e;color:#fff;">
    <div style="position:absolute;top:0.42in;left:0.5in;right:0.5in;${EYEBROW}color:rgba(255,255,255,.55);">David Senra &middot; Guests &middot; ${quarter}</div>
    <div style="position:absolute;left:0.47in;bottom:0.4in;${SERIF}font-size:26pt;line-height:1;font-weight:500;letter-spacing:-.015em;font-variation-settings:'opsz' 60;">In their own words</div>
  </div>
  <div style="position:absolute;top:3.5in;left:0.5in;right:0.5in;${SERIF}font-size:${people.length > 12 ? 11 : 13}pt;line-height:1.55;color:#111;">${people.map((g) => tx(g.display)).join(' &middot; ')}</div>
  <div style="position:absolute;bottom:0.5in;left:0.5in;right:0.5in;${SANS}font-size:7pt;line-height:10.5pt;color:rgba(0,0,0,.5);">Fan edition. Not affiliated with or endorsed by David Senra, Founders, or the guests.</div>
</section>`);
  const spine = `<section id="spine" style="width:0.5in;height:9in;background:#fff;color:#111;position:relative;">
    <div style="position:absolute;top:0;left:0;right:0;height:3in;background:#0e0e0e;display:flex;align-items:center;justify-content:center;"><span style="writing-mode:vertical-rl;${EYEBROW}color:rgba(255,255,255,.7);">No. ${number}</span></div>
    <div style="position:absolute;top:3in;bottom:0;left:0;right:0;display:flex;align-items:center;justify-content:space-between;flex-direction:column;padding:0.4in 0 0.45in;">
      <span style="writing-mode:vertical-rl;${SERIF}font-size:19pt;font-weight:500;letter-spacing:-.01em;line-height:1;">David Senra</span>
      <span style="writing-mode:vertical-rl;${EYEBROW}color:rgba(0,0,0,.6);">Fan edition &middot; ${quarter}</span>
    </div>
  </section>`;
  // Interior: white paper, black text, grey for secondary lines.
  const paperColours = ':root { --paper:#fff; --ink:#111; --soft:#6b6b6b; --faint:#9a9a9a; --gold:#111; --note:#444; --rule:#dedede; }';
  const html = `${styleHead.replace(/<title>[^<]*<\/title>/, `<title>David Senra, Guests, ${quarter}</title>`).replace('</style>', `${paperColours}\n@media print { #spine { display: none !important; } }\n</style>`)}<body>\n${pages.join('\n')}\n${spine}\n</body>\n</html>\n`;
  return { html, meta: { number, quarter, key, span, inProgress, through: inProgress ? last : '', guests: people.map((g) => ({ name: g.name, date: g.date })), pages: pages.length } };
}

// Render each issue: check the layout, print the PDF, save page images and the spine.
const { chromium } = tools('playwright-core');
const { PDFDocument } = tools('pdf-lib');
const root = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const builds = process.env.SENRA_CHROME ? [process.env.SENRA_CHROME] : fs.readdirSync(root).filter((n) => /^chromium-\d+$/.test(n)).sort((a, b) => b.slice(9) - a.slice(9)).map((b) => path.join(root, b, 'chrome-win64', 'chrome.exe')).filter((p) => fs.existsSync(p));
let browser;
for (const executablePath of builds) { try { browser = await chromium.launch({ executablePath, headless: true }); break; } catch { /* the next build */ } }
if (!browser) throw Error('No Chromium build would start');

const cropper = await browser.newPage();
await cropper.setContent('<!doctype html><title>crop</title>');
const portraits = {};
const big = await cropPortraits(cropper, [...new Set(dated.map((g) => g.name))], 'spread');
await cropper.close();

const manifestPath = path.join(repo, 'assets/paperback/issues.json');
const previous = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : [];
const manifest = [];
const work = path.join(repo, '.cache/paperback');
fs.mkdirSync(work, { recursive: true });
for (const [i, key] of keys.entries()) {
  const number = i + 1;
  if (only && number !== only) { const kept = previous.find((p) => p.number === number); if (kept) manifest.push(kept); continue; }
  const { html, meta } = issueHtml(key, number, portraits, big);
  const file = path.join(work, `issue-${number}.html`);
  fs.writeFileSync(file, html);
  const out = path.join(repo, `assets/paperback/issues/${number}`);
  fs.mkdirSync(path.join(out, 'pages'), { recursive: true });
  for (const old of fs.readdirSync(path.join(out, 'pages'))) fs.unlinkSync(path.join(out, 'pages', old));
  const page = await browser.newPage({ viewport: { width: 576, height: 864 }, deviceScaleFactor: 2.0834 });
  await page.goto(pathToFileURL(file).href, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  // Long interviews: step the text size down until the page fits, but no smaller than 80%.
  await page.evaluate(() => { for (const col of document.querySelectorAll('.col')) { let k = 1; while (col.scrollHeight > col.clientHeight + 1 && k > 0.8) { k = Math.round((k - 0.02) * 100) / 100; col.style.setProperty('--s', k); } } });
  const problems = await page.evaluate(() => [...document.querySelectorAll('.page')].flatMap((pg, n) => {
    const out = [];
    for (const b of pg.querySelectorAll('.block,.col')) if (b.scrollHeight > b.clientHeight + 1) out.push(`page ${n + 1} overflows by ${b.scrollHeight - b.clientHeight}px`);
    const box = pg.getBoundingClientRect();
    for (const el of pg.querySelectorAll('img,div')) { const r = el.getBoundingClientRect(); if (r.width && (r.bottom > box.bottom + 0.5 || r.right > box.right + 0.5)) { out.push(`page ${n + 1} has content past the trim`); break; } }
    return out;
  }));
  if (problems.length) throw Error(`Issue ${number} (${meta.quarter}): ${problems.join('; ')}`);
  // The text of every page, line by line, with where each line sits (fractions of the page): [text, x, y, width, height, font size].
  const text = await page.evaluate(() => [...document.querySelectorAll('.page')].map((pg) => {
    const box = pg.getBoundingClientRect(), lines = [], range = document.createRange();
    const walker = document.createTreeWalker(pg, NodeFilter.SHOW_TEXT);
    let cur = null;
    for (let node; (node = walker.nextNode());) {
      const cs = getComputedStyle(node.parentElement);
      if (cs.visibility === 'hidden' || cs.writingMode !== 'horizontal-tb') continue;
      const size = parseFloat(cs.fontSize);
      let firstInNode = true;
      for (const m of node.data.matchAll(/\S+/g)) {
        range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length);
        const r = range.getClientRects()[0];
        if (!r || !r.width || !r.height) continue;
        const word = cs.textTransform === 'uppercase' ? m[0].toUpperCase() : m[0];
        const gap = cur ? r.left - cur.right : 0;
        if (cur && cur.size === size && Math.abs(r.top - cur.top) < 2 && gap > -1 && gap < size * 1.5) {
          cur.text += (firstInNode && gap < size * 0.12 && !/^\s/.test(node.data) ? '' : ' ') + word; cur.right = r.right;
        } else { cur = { text: word, left: r.left, top: r.top, right: r.right, height: r.height, size }; lines.push(cur); }
        firstInNode = false;
      }
    }
    const f = (v) => Math.round(v * 1e4) / 1e4;
    return lines.map((l) => [l.text, f((l.left - box.left) / box.width), f((l.top - box.top) / box.height), f((l.right - l.left) / box.width), f(l.height / box.height), f(l.size / box.height)]);
  }));
  fs.writeFileSync(path.join(out, 'pages', 'text.json'), JSON.stringify(text) + '\n');
  const pdf = `david-senra-guests-no${number}-${key.toLowerCase()}.pdf`;
  for (const old of fs.readdirSync(out).filter((f) => f.endsWith('.pdf'))) fs.unlinkSync(path.join(out, old));
  await page.pdf({ path: path.join(out, pdf), width: '6in', height: '9in', printBackground: true, preferCSSPageSize: true });
  { // The file's own details: say what it is, not which browser printed it.
    const doc = await PDFDocument.load(fs.readFileSync(path.join(out, pdf)));
    doc.setTitle(`David Senra, Guests, ${meta.quarter} (fan edition)`); doc.setAuthor('A fan edition. Not affiliated with David Senra.');
    doc.setSubject(`The guests of David Senra's podcast, ${meta.span}, in their own words`); doc.setCreator('David Senra, Guests (fan edition)'); doc.setProducer('David Senra, Guests (fan edition)');
    fs.writeFileSync(path.join(out, pdf), await doc.save());
  }
  await page.addStyleTag({ content: 'body{padding:0!important;background:none!important}.page{margin:0!important;box-shadow:none!important}' });
  const els = await page.$$('.page');
  for (const [n, el] of els.entries()) await el.screenshot({ path: path.join(out, 'pages', `page-${String(n + 1).padStart(2, '0')}.jpg`), type: 'jpeg', quality: 82 });
  await page.locator('#spine').screenshot({ path: path.join(out, 'spine.jpg'), type: 'jpeg', quality: 88 });
  await page.close();
  { // A 1200 x 630 card for link previews: the cover on black, with the title beside it.
    const card = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    const cover = pathToFileURL(path.join(out, 'pages', 'page-01.jpg')).href;
    await card.goto(pathToFileURL(file).href, { waitUntil: 'networkidle' });
    await card.evaluate(({ cover, quarter, span, number }) => {
      document.body.innerHTML = `<div style="position:fixed;inset:0;background:#000;color:#fff;display:flex;align-items:center;gap:70px;padding:0 90px;font-family:'Source Serif 4',Georgia,serif;">
        <img src="${cover}" style="height:520px;width:auto;box-shadow:0 0 0 1px rgba(255,255,255,.12);">
        <div><div style="font:500 13px 'Hanken Grotesk',Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:rgba(255,255,255,.6);">No. ${number} &middot; ${quarter}</div>
        <div style="font-size:76px;line-height:1;font-weight:500;letter-spacing:-.02em;margin-top:18px;">David Senra</div>
        <div style="font-size:30px;font-style:italic;color:rgba(255,255,255,.8);margin-top:14px;">Guests, ${span}</div>
        <div style="font:500 14px 'Hanken Grotesk',Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase;margin-top:44px;">A fan edition &middot; not affiliated</div></div></div>`;
      document.body.style.cssText = 'margin:0;padding:0;background:#000';
    }, { cover, quarter: meta.quarter, span: meta.span, number });
    await card.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
    await card.screenshot({ path: path.join(out, 'card.jpg'), type: 'jpeg', quality: 86 });
    await card.close();
  }
  manifest.push({ ...meta, pdf: `/assets/paperback/issues/${number}/${pdf}`, pdfBytes: fs.statSync(path.join(out, pdf)).size, dir: `/assets/paperback/issues/${number}` });
  console.log(`No. ${number} ${meta.quarter}${meta.through ? ` (through ${meta.through})` : ''}: ${meta.guests.length} guest${meta.guests.length === 1 ? '' : 's'}, ${meta.pages} pages, ${(fs.statSync(path.join(out, pdf)).size / 1e6).toFixed(1)} MB`);
}
await browser.close();
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n');
console.log(`wrote ${path.relative(repo, manifestPath)} (${manifest.length} issues)`);
