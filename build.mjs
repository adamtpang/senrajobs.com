// Compile GUESTS.md (research source of truth) into guests.json for the page.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { compileRoles, compileCompanies } from './board-data.mjs';
import { buildSectorPages, SECTORS } from './sector-pages.mjs';
import { discoveryReports } from './discovery-reports.mjs';
import { clientRole } from './client-data.mjs';
import { careerResearch } from './career-research.mjs';
import { createExtractPrompt } from './assistant/extract-prompt.mjs';
import {matchesLocation,displayLocation} from './location-utils.mjs';
import {applyCompanyConnections} from './company-connections.mjs';
import { isInWindow, feedItem, formatPay, trackIds, isRemote } from './feed.mjs';
import { matchCatalog, normalize } from './founders-catalog.mjs';
const out = [];
let g = null;
for (const line of fs.readFileSync("GUESTS.md", "utf8").split(/\r?\n/)) {
  const h = line.match(/^## (.+?) \(episodes?: (.+?), (\d{4}-\d{2}-\d{2}), (https?:[^\s)]+)/);
  if (h) { g = { name: h[1], episode: { title: `${h[2]} (${h[3]})`, url: h[4] }, companies: [] }; out.push(g); continue; }
  const c = line.match(/^- ([^:]+?): (.+)$/);
  if (!c || !g) continue;
  const url = (c[2].match(/https?:\/\/[^\s;)]+/) || [])[0];
  const dead = /404|no public careers|no careers/i.test(c[2]);
  if (url && !dead) g.companies.push({ name: c[1], careers: url });
  else if (/defunct|acquired|skipped/i.test(c[2])) g.companies.push({ name: c[1], note: "acquired or closed" });
  else g.companies.push({ name: c[1], note: "no public careers page yet" });
}
applyCompanyConnections(out,JSON.parse(fs.readFileSync('company-connections.json','utf8')));
fs.writeFileSync("guests.json", JSON.stringify(out, null, 2) + "\n");
console.log(out.length, "guests,", out.reduce((n, x) => n + x.companies.filter(c => c.careers).length, 0), "careers links");

// Prerender the page so crawlers and assistants see the full list without JavaScript.
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ext = 'target="_blank" rel="noopener"';
const jobs = fs.existsSync("jobs.json") ? JSON.parse(fs.readFileSync("jobs.json", "utf8")) : {};
const photos = fs.existsSync("photos.json") ? JSON.parse(fs.readFileSync("photos.json", "utf8")) : {};
const logos = fs.existsSync('company-logos.json') ? JSON.parse(fs.readFileSync('company-logos.json', 'utf8')) : {};
const boardRoles = compileRoles(out, jobs);
const targets = fs.existsSync('targets.json') ? JSON.parse(fs.readFileSync('targets.json','utf8')) : [];
const knownUrls = new Set(boardRoles.map(role => role.url));
for (const target of targets) {
  const board = jobs[target.name];
  if (!board?.roles?.length) continue;
  for (const role of board.roles) {
    if (!role?.url || knownUrls.has(role.url)) continue;
    knownUrls.add(role.url);
    const { pageReceipts, partitionReceipt, ...roleCoverage } = board.coverage || { status: 'complete' };
    boardRoles.push({ ...role, company: target.name, careers: target.careers || board.careersUrl || '', founders: [], companyAssociations: [target.name], coverage: role.coverage?.status ? role.coverage : roleCoverage, fetched: board.fetched, observedAt: role.observedAt || board.fetched, sourceUrl: role.sourceUrl || board.sourceUrl || role.url, sourceStatus: role.sourceStatus || 'current' });
  }
}
for (const role of boardRoles) role.logo = logos[role.company.split(' (')[0]]?.src || '';
const companyRows = compileCompanies(out, boardRoles, logos);
// Per-company freshness: the last successful board fetch, and whether the latest attempt failed.
for (const row of companyRows) {
  const boards = Object.entries(jobs).filter(([name, board]) => name.split(' (')[0] === row.name && board?.fetched && Number.isFinite(Date.parse(board.fetched)));
  if (!boards.length) continue;
  const oldest = boards.map(([, board]) => board).sort((x, y) => Date.parse(x.fetched) - Date.parse(y.fetched))[0];
  row.checked = oldest.fetched;
  row.stale = boards.some(([, board]) => board.refreshFailed === true || board.coverage?.status === 'failed');
}
for (const target of targets) {
  const board = jobs[target.name];
  if (!board?.roles?.length || companyRows.some(row => row.name === target.name)) continue;
  companyRows.push({ name: target.name, logo: '', guests: [], connections: [], careers: target.careers || '', note: target.boardName ? `Board name: ${target.boardName}` : 'Target company', roles: boardRoles.filter(role => role.company === target.name) });
}
const discovery=discoveryReports(out,jobs,boardRoles);
fs.mkdirSync('data',{recursive:true});fs.mkdirSync('reports',{recursive:true});
fs.writeFileSync('data/texas-roles.json',JSON.stringify(discovery.inventory,null,2)+'\n');
const csvCell=value=>'"'+String(value??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
const texasCsv=[['Title','Company','Guests','Austin','Published locations','Work arrangement','Official posting','Observed at','Source status','Coverage'],...boardRoles.filter(role=>matchesLocation(role,'Texas')).map(role=>[role.title,role.company.split(' (')[0],role.founders.map(f=>f.name).join('; '),matchesLocation(role,'Austin, Texas')?'Yes':'No',displayLocation(role),role.workplace||'Unknown',role.url,role.observedAt,role.sourceStatus,role.coverage.status])].map(row=>row.map(csvCell).join(',')).join('\r\n');
fs.writeFileSync('data/texas-roles.csv',texasCsv+'\r\n');
fs.writeFileSync('data/coverage.json',JSON.stringify(discovery.coverage,null,2)+'\n');
fs.writeFileSync('reports/coverage.md',discovery.markdown);
// Portraits fill a card up to 322px wide, so a fixed 200px file looks soft, most of all on
// high-density screens. Offer several widths and let the browser pick the smallest sharp one.
const PORTRAIT_WIDTHS = [240, 400, 640, 960];
const PORTRAIT_SIZES = "(max-width:650px) calc(50vw - 24px), (max-width:950px) calc(33vw - 32px), min(322px, calc(25vw - 38px))";
const APPLE_SIZE = /\/\d+x\d+bb(\.[a-z]+)?$/i;
function portraitAt(url, width) {
  if (APPLE_SIZE.test(url)) return url.replace(APPLE_SIZE, `/${width}x${width}bb$1`);
  // Every portrait is the Apple Podcasts episode artwork, so all share one source and one set of sizes.
  throw new Error(`Portrait is not Apple Podcasts episode artwork: ${url}`);
}
function portraitSources(url) {
  if (!url) return { src: "", srcset: "" };
  return { src: portraitAt(url, 400), srcset: PORTRAIT_WIDTHS.map((w) => `${portraitAt(url, w)} ${w}w`).join(", ") };
}
const initials = (n) => n.split(" ").map((w) => w[0]).slice(0, 2).join("");
// Open roles per guest: unique role URLs across that guest's current companies, the same set the
// guest's company page shows.
const guestRoleUrls = new Map();
for (const row of companyRows) for (const guest of row.guests) {
  if (!guestRoleUrls.has(guest)) guestRoleUrls.set(guest, new Set());
  for (const role of row.roles) guestRoleUrls.get(guest).add(role.url);
}
const roleCountLabel = (n, g) => n ? `${n.toLocaleString('en-US')} open role${n === 1 ? '' : 's'}` : g.companies.some(c => c.careers && c.note !== 'acquired or closed') ? 'Roles on their careers page' : 'No careers page yet';
const list = out.map((g) => {
  const portrait = portraitSources(photos[g.name]);
  const photo = portrait.src
    ? `<img src="${esc(portrait.src)}"${portrait.srcset ? ` srcset="${esc(portrait.srcset)}" sizes="${PORTRAIT_SIZES}"` : ""} alt="${esc(g.name)}" width="400" height="400" loading="lazy" decoding="async">`
    : `<span class="ph" aria-hidden="true">${esc(initials(g.name))}</span>`;
  const current = g.companies.filter(c => c.note !== 'acquired or closed');
  // Divisions that share one brand mark (for example the Fanatics boards) show it once.
  const shownMarks = new Set();
  const marks = current.map(c => {
    const name=c.name.split(' (')[0],src=logos[name]?.src;
    if (src) { if (shownMarks.has(src)) return ''; shownMarks.add(src); }
    return src ? `<img src="${esc(src)}" alt="${esc(name)}" title="${esc(name)}" width="32" height="32" loading="lazy" decoding="async">` : `<span class="guest-company-initials" role="img" aria-label="${esc(name)}" title="${esc(name)}">${esc(initials(name))}</span>`;
  }).join('');
  const href = `?view=companies&guest=${encodeURIComponent(g.name)}`;
  return `<a class="founder" data-guest="${esc(g.name)}" href="${esc(href)}" aria-label="Explore companies connected to ${esc(g.name)}"><span class="guest-photo">${photo}</span><span class="who"><b>${esc(g.name)}<span class="guest-arrow" aria-hidden="true">→</span></b><span class="guest-count">${roleCountLabel(guestRoleUrls.get(g.name)?.size || 0, g)}</span><span class="guest-companies">${marks}</span></span></a>`;
}).join("");
const companies = new Set(out.flatMap((x) => x.companies.filter((c) => c.careers).map((c) => c.name.split(" (")[0]))).size;
const fetchedDates = Object.values(jobs).filter(Boolean).map(j => Date.parse(j.fetched)).filter(Number.isFinite);
const fetchedAt = fetchedDates.length ? new Date(Math.max(...fetchedDates)) : null;
const updatedIso = fetchedAt ? fetchedAt.toISOString() : "";
const updated = fetchedAt
  ? new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(fetchedAt)
  : "unavailable";
// Static sector and ranking pages (see sector-pages.mjs). The analytics snippet is reused byte for byte
// from the home template so it matches the Content-Security-Policy hash.
const sectorLabels = fs.existsSync('company-sectors.json') ? JSON.parse(fs.readFileSync('company-sectors.json', 'utf8')) : null;
const analyticsSnippet = fs.readFileSync('template.html', 'utf8').split('\r').join('').match(/<script data-posthog-fleet>.*?<\/script>/s)?.[0] || '';
// The Underlined paperback: a shelf at /paperback and one three.js page per issue at /paperback/<n>, from the
// manifest that scripts/paperback/make-issues.mjs writes. Both share the home page's analytics snippet.
if (fs.existsSync('assets/paperback/issues.json')) {
  const issues = JSON.parse(fs.readFileSync('assets/paperback/issues.json', 'utf8'));
  const names = (list) => list.length <= 2 ? list.join(' and ') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
  const ordinal = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const issueTemplate = fs.readFileSync('paperback-template.html', 'utf8');
  fs.rmSync('paperback', { recursive: true, force: true });
  fs.mkdirSync('paperback');
  for (const issue of issues) {
    const guestNames = issue.guests.map((g) => g.name);
    const count = guestNames.length === 1 ? 'the one guest' : `the ${guestNames.length} guests`;
    const lede = `The guests of David Senra&rsquo;s podcast, one quarter at a time, as a paperback. Number ${ordinal[issue.number] || issue.number} holds ${count} from ${esc(issue.span)}${issue.inProgress ? ' so far' : ''}: their faces, their episodes, the companies they built, and where those companies are hiring.`;
    const contents = [
      [guestNames.length === 1 ? 'A page for the guest' : 'A page for every guest', 'Portrait, episode, companies and open roles, with ruled lines for your notes'],
      [guestNames.length === 1 ? guestNames[0] : `From ${guestNames[0]} to ${guestNames.at(-1)}`, guestNames.length > 2 ? `${names(guestNames.slice(1, 6))}${guestNames.length > 7 ? ' and more' : ''}` : 'One conversation, on paper'],
      ['The quarter in numbers', `${issue.guests.length} ${issue.guests.length === 1 ? 'guest' : 'guests'}, ${issue.companies} ${issue.companies === 1 ? 'company' : 'companies'}, ${issue.roles.toLocaleString('en-US')} open roles as of ${esc(issue.asOf)}`],
    ].map(([a, b]) => `<li>${esc(a)}<span>${esc(b)}</span></li>`).join('');
    const nav = issues.map((other) => `<li><a href="/paperback/${other.number}"${other.number === issue.number ? ' aria-current="page"' : ''}>No. ${other.number} &middot; ${esc(other.quarter)}</a></li>`).join('');
    const title = `Underlined, No. ${issue.number}, ${issue.quarter}`;
    const page = issueTemplate
      .replace('__ANALYTICS__', () => analyticsSnippet)
      .replaceAll('__TITLE__', esc(title))
      .replaceAll('__DESCRIPTION__', esc(`The guests of David Senra's podcast from ${issue.span}${issue.inProgress ? ' so far' : ''}, as a paperback you can open, read and download. A fan concept, not affiliated with David Senra or Founders.`))
      .replaceAll('__PATH__', `/paperback/${issue.number}`)
      .replaceAll('__COVER__', `${issue.dir}/pages/page-01.jpg`)
      .replaceAll('__LEDE__', lede)
      .replaceAll('__ISSUE_LINE__', `No. ${issue.number} &middot; ${esc(issue.quarter)}${issue.inProgress ? ' &middot; in progress' : ''} &middot; ${issue.pages} pages, 6 &times; 9 in`)
      .replaceAll('__CONTENTS__', contents)
      .replaceAll('__ISSUE_NAV__', nav)
      .replaceAll('__PDF__', issue.pdf)
      .replaceAll('__DIR__', issue.dir)
      .replaceAll('__PAGES__', String(issue.pages))
      .replaceAll('__THICKNESS__', (0.18 + issue.pages * 0.014).toFixed(3))
      .replaceAll('__QUARTER__', esc(issue.quarter))
      .replaceAll('__N__', String(issue.number));
    fs.writeFileSync(`paperback/${issue.number}.html`, page);
  }
  const shelf = [...issues].reverse().map((issue) => `<li><a href="/paperback/${issue.number}"><img src="${issue.dir}/pages/page-01.jpg" alt="Cover of Underlined, No. ${issue.number}, ${esc(issue.quarter)}" width="900" height="1350" loading="lazy" decoding="async"><b>No. ${issue.number} &middot; ${esc(issue.quarter)}</b><span>${issue.guests.length} ${issue.guests.length === 1 ? 'guest' : 'guests'}${issue.inProgress ? ', in progress' : ''}</span></a></li>`).join('');
  fs.writeFileSync('paperback.html', fs.readFileSync('paperback-shelf-template.html', 'utf8')
    .replace('__ANALYTICS__', () => analyticsSnippet)
    .replaceAll('__TITLE__', 'Underlined, a paperback of David Senra&rsquo;s guests')
    .replaceAll('__DESCRIPTION__', esc("The guests of David Senra's podcast, one quarter at a time, as paperbacks you can open, read and download. A fan concept, not affiliated with David Senra or Founders."))
    .replaceAll('__COVER__', `${issues.at(-1).dir}/pages/page-01.jpg`)
    .replaceAll('__SHELF__', shelf)
    .replaceAll('__AS_OF__', esc(issues.at(-1).asOf)));
}
const sectorPages = buildSectorPages({ companyRows, labels: sectorLabels, generated: updated, analytics: analyticsSnippet });
if (sectorPages.missing.length) throw new Error(`company-sectors.json has no sector for: ${sectorPages.missing.join(', ')}`);
const career = careerResearch(JSON.parse(fs.readFileSync('reports/guest-career-history.json', 'utf8')));
fs.writeFileSync('research.html', career.html);
const jsonld = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", "@id": "https://senrajobs.com/#site", url: "https://senrajobs.com/", name: "Senra Jobs",
      description: "Find jobs at David Senra’s guests’ companies. Free, independent fan project.",
      publisher: { "@id": "https://senrajobs.com/#org" }, author: { "@id": "https://senrajobs.com/#adam" },
      potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: "https://senrajobs.com/?view=roles&q={search_term_string}" }, "query-input": "required name=search_term_string" } },
    { "@type": "Organization", "@id": "https://senrajobs.com/#org", name: "Senra Jobs", url: "https://senrajobs.com/", logo: "https://senrajobs.com/og.png",
      sameAs: ["https://github.com/adamtpang/senrajobs.com", "https://x.com/adamtpang"] },
    { "@type": "Person", "@id": "https://senrajobs.com/#adam", name: "Adam Pang", sameAs: ["https://x.com/adamtpang", "https://github.com/adamtpang"] }
  ]
};
const html = fs.readFileSync("template.html", "utf8")
  .replaceAll('__CAREER_CONFIRMED__', career.confirmed).replaceAll('__CAREER_COHORT__', career.cohort).replaceAll('__CAREER_PERCENT__', career.percent)
  .replace('__SECTOR_LINKS__', () => sectorPages.homeLinks)
  .replace('__SECTOR_OPTIONS__', () => SECTORS.map(([slug, label]) => `<option value="${esc(slug)}">${esc(label)}</option>`).join(''))
  .replaceAll("__GUESTS__", out.length).replaceAll("__COMPANIES__", companies).replaceAll("__UPDATED_ISO__", updatedIso).replaceAll("__UPDATED__", updated).replaceAll("__ROLES__", boardRoles.length.toLocaleString("en-US"))
  .replace("__JSONLD__", JSON.stringify(jsonld).replace(/</g, "\u003c"))
  .replace('__NO_SCRIPT__', companyRows.filter(c => c.careers).map(c => `<li><a href="${esc(c.careers)}" ${ext}>${esc(c.name)} careers ↗</a>${c.connections.map(connection=>` · <a href="${esc(connection.source)}" ${ext}>${esc(connection.label)}</a>`).join('')}</li>`).join(''))
  .replace("__LIST__", list);
// Keep controls and data in one content-hashed script so preview caches cannot mix releases,
// while the HTML document stays small enough for crawlers and fast first paint.
const stripModule = file => fs.readFileSync(file,'utf8').replace(/^\uFEFF/, '').replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'');
const clientScript = ['job-utils.mjs','role-emoji.mjs','location-utils.mjs','board.js'].map(stripModule).join('\n');
const boardData = {
  'role-data': boardRoles.map(clientRole),
  'company-data': companyRows.map(({ roles, ...company }) => ({ ...company, sector:(s => s === 'unknown' ? 'other' : s)(sectorLabels?.[company.name]?.sector || 'other'), roleUrls:roles.map(role => role.url) })),
  'coverage-data': discovery.coverage
};
const assistantScript = ['assistant/profile.mjs','assistant/interview-guide.mjs','assistant-ui.js'].map(stripModule).join('\n');
const appBundle = `(() => {\nconst __senraData = ${JSON.stringify(boardData)};\n${clientScript}\n})();\n(() => {\n${assistantScript}\n})();\n`;
const appHash = createHash('sha256').update(appBundle).digest('hex').slice(0, 16);
fs.rmSync('assets/app', { recursive: true, force: true });
fs.mkdirSync('assets/app', { recursive: true });
fs.writeFileSync(`assets/app/app.${appHash}.js`, appBundle);
const rendered = html
  .replace('__GUEST_DATA__', () => JSON.stringify(out.map(guest => ({name:guest.name, episode:guest.episode, photo:portraitSources(photos[guest.name]).src, companies:guest.companies.filter(c => c.note !== 'acquired or closed').map(c => c.name.split(' (')[0])}))).replace(/</g,'\\u003c'))
  .replace('__APP_SCRIPT__', `/assets/app/app.${appHash}.js`);
// The CSP in vercel.json allows the inline analytics loader by hash. Fail the build if they drift.
const analyticsInline = rendered.match(/<script data-posthog-fleet>([\s\S]*?)<\/script>/)?.[1];
if (analyticsInline !== undefined) {
  const analyticsHash = `'sha256-${createHash('sha256').update(analyticsInline).digest('base64')}'`;
  const csp = JSON.parse(fs.readFileSync('vercel.json','utf8')).headers.flatMap(rule => rule.headers).find(h => h.key === 'Content-Security-Policy')?.value || '';
  if (!csp.includes(analyticsHash)) throw new Error(`vercel.json Content-Security-Policy must allow the analytics loader: ${analyticsHash}`);
}
fs.writeFileSync("index.html", rendered);
fs.writeFileSync('interview-prompt.txt',createExtractPrompt()+'\n');
// Keep .js helpers available for direct board.js module debugging.
fs.mkdirSync('assets', { recursive:true });
fs.copyFileSync('job-utils.mjs', 'assets/job-utils.js');
fs.copyFileSync('role-emoji.mjs', 'assets/role-emoji.js');
fs.writeFileSync("robots.txt", "User-agent: *\nAllow: /\n\nSitemap: https://senrajobs.com/sitemap.xml\n");
const anchorMs = Math.max(0, ...boardRoles.map(role => Date.parse(role.observedAt || role.fetched || role.firstSeen || "")).filter(Number.isFinite), ...Object.values(jobs).filter(Boolean).map(board => Date.parse(board.fetched)).filter(Number.isFinite));
const anchor = new Date(anchorMs || Date.now());
const seenUrls = new Set();
const fresh = [];
for (const role of boardRoles) {
  if (!role?.url || seenUrls.has(role.url) || !isInWindow(role, anchor.getTime())) continue;
  seenUrls.add(role.url);
  fresh.push(feedItem(role));
}
fresh.sort((a, b) => (Date.parse(b.postedAt || b.firstSeen) || 0) - (Date.parse(a.postedAt || a.firstSeen) || 0) || a.company.localeCompare(b.company) || a.title.localeCompare(b.title));
fs.writeFileSync("new.json", JSON.stringify({ generatedAt: anchor.toISOString(), windowHours: 48, page: "https://senrajobs.com/new", json: "https://senrajobs.com/new.json", rss: "https://senrajobs.com/new.xml", roles: fresh }) + "\n");
const xmlEsc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const rssItems = fresh.map((role) => {
  const payText = formatPay(role.pay);
  const bits = [role.location, role.remote === true ? "Remote" : "", payText ? `Pay posted: ${payText}` : "", role.firstSeen ? `First seen ${role.firstSeen}` : "", role.postedAt ? `Posted ${role.postedAt}` : ""].filter(Boolean);
  const when = role.postedAt || role.firstSeen || anchor.toISOString();
  return `  <item>\n    <title>${xmlEsc(`${role.company} — ${role.title}`)}</title>\n    <link>${xmlEsc(role.url)}</link>\n    <guid isPermaLink="true">${xmlEsc(role.url)}</guid>\n    <pubDate>${xmlEsc(new Date(when).toUTCString())}</pubDate>\n    <description>${xmlEsc(bits.join(" · "))}</description>\n  </item>`;
}).join("\n");
fs.writeFileSync("new.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0">\n<channel>\n  <title>Senra Jobs — new roles</title>\n  <link>https://senrajobs.com/new</link>\n  <description>Roles first seen or posted in the 48 hours before ${xmlEsc(anchor.toISOString())}.</description>\n  <lastBuildDate>${xmlEsc(anchor.toUTCString())}</lastBuildDate>\n${rssItems}\n</channel>\n</rss>\n`);
const generatedLabel = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(anchor);
const rows = fresh.map((role) => {
  const austin = /\baustin\b|\btexas\b|\btx\b/i.test(role.location || "");
  const tracks = trackIds(role.title).join(" ");
  const payText = formatPay(role.pay);
  const place = [role.location || "Location not listed", role.remote === true && !/remote/i.test(role.location || "") ? "Remote" : ""].filter(Boolean).join(" · ");
  const seen = role.postedAt ? `Posted ${String(role.postedAt).slice(0, 10)}` : role.firstSeen ? `First seen ${String(role.firstSeen).slice(0, 10)}` : "";
  return `<li data-austin="${austin ? "1" : "0"}" data-remote="${role.remote === true ? "1" : "0"}" data-tracks="${esc(tracks)}" data-pay="${payText ? "1" : "0"}"><a class="role" href="${esc(role.url)}" ${ext}>${esc(role.title)}</a><span class="facts"><span class="company">${esc(role.company)}</span><span class="place">${esc(place)}</span><span class="pay${payText ? "" : " none"}">${esc(payText || "Pay not listed")}</span>${seen ? `<span class="seen">${esc(seen)}</span>` : ""}</span></li>`;
}).join("");
fs.writeFileSync("new.html", fs.readFileSync("new-template.html","utf8").replaceAll("__COUNT__", fresh.length.toLocaleString("en-US")).replaceAll("__GENERATED__", esc(generatedLabel)).replaceAll("__PAY_COUNT__", fresh.filter((role) => formatPay(role.pay)).length.toLocaleString("en-US")).replace("__LIST__", rows));
const foundersCatalog = JSON.parse(fs.readFileSync('data/founders-episodes.json', 'utf8'));
const foundersEpisodes = matchCatalog(foundersCatalog.episodes, out);
const foundersDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const durationLabel = seconds => {
  if (!seconds) return '';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
};
const foundersList = foundersEpisodes.map(episode => {
  const when = episode.published ? `<time datetime="${esc(episode.published)}">${esc(foundersDate.format(new Date(episode.published)))}</time>` : '';
  const length = durationLabel(episode.durationSeconds);
  const meta = [when, length].filter(Boolean).join(' · ');
  const official = episode.url
    ? `<a href="${esc(episode.url)}" ${ext}>Episode page ↗</a>`
    : `<a href="${esc(foundersCatalog.show)}" ${ext}>Show page ↗</a><span class="ep-gap">No episode page in the public sitemap.</span>`;
  const people = episode.guests.map(name => `<a href="/?view=companies&amp;guest=${encodeURIComponent(name)}">${esc(name)} on the board</a>`);
  const companies = episode.companies.map(company => `<a href="/?view=roles&amp;company=${encodeURIComponent(company.name)}">${esc(company.name)} roles</a>`);
  const board = episode.companies.length ? '1' : '0';
  const search = normalize([episode.number, episode.title, episode.subject, episode.summary, ...episode.guests, ...episode.companies.map(company => company.name)].filter(Boolean).join(' '));
  return `<article class="episode" data-board="${board}" data-search="${esc(search)}"><p class="ep-num">${episode.number ? esc(String(episode.number)) : '—'}</p><div class="episode-body"><h2>${esc(episode.subject)}</h2>${meta ? `<p class="ep-meta">${meta}</p>` : ''}${episode.summary ? `<p class="ep-summary">${esc(episode.summary)}</p>` : ''}<p class="ep-links">${official}${people.join('')}${companies.join('')}</p></div></article>`;
}).join('');
const foundersFetched = foundersCatalog.fetchedOn ? foundersDate.format(new Date(foundersCatalog.fetchedOn)) : 'the catalog date';
fs.writeFileSync('founders.html', fs.readFileSync('founders-template.html', 'utf8')
  .replaceAll('__COUNT__', foundersEpisodes.length.toLocaleString('en-US'))
  .replaceAll('__LINKED__', foundersEpisodes.filter(episode => episode.url).length.toLocaleString('en-US'))
  .replaceAll('__FETCHED__', esc(foundersFetched))
  .replaceAll('__FEED__', esc(foundersCatalog.feed))
  .replace('__LIST__', foundersList));
fs.writeFileSync("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://senrajobs.com/</loc><lastmod>${anchor.toISOString().slice(0, 10)}</lastmod></url><url><loc>https://senrajobs.com/founders</loc><lastmod>${(foundersCatalog.fetchedOn || anchor.toISOString()).slice(0, 10)}</lastmod></url><url><loc>https://senrajobs.com/new</loc><lastmod>${anchor.toISOString().slice(0, 10)}</lastmod></url><url><loc>https://senrajobs.com/about.html</loc></url><url><loc>https://senrajobs.com/privacy.html</loc></url><url><loc>https://senrajobs.com/research.html</loc></url>${sectorPages.paths.map(p => `<url><loc>https://senrajobs.com/${p}</loc><lastmod>${anchor.toISOString().slice(0, 10)}</lastmod></url>`).join('')}</urlset>\n`);
fs.writeFileSync("llms.txt", `# Senra Jobs\n\n> Free directory of the ${out.length} guests interviewed on the David Senra podcast, including founders and company leaders, their associated companies, and careers links. Join a great company, learn from inside, then build your own.\n\nFounders podcast episodes, with jobs only when the episode title names a person or company already on this board: https://senrajobs.com/founders\n\nNew roles from the 48 hours before the latest observation: https://senrajobs.com/new.json (page https://senrajobs.com/new, RSS https://senrajobs.com/new.xml). Pay is included only when the board posted it.\n\n` +
  (sectorPages.paths.length ? `Browse companies by sector: ${sectorPages.paths.map((p) => `https://senrajobs.com/${p}`).join(', ')}\n\n` : '') +
  out.map((g) => `## ${g.name}\n` + g.companies.map((c) => `- ${c.name}: ${c.careers || c.note}`).join("\n")).join("\n\n") +
  (targets.length ? `\n\n## Target companies\n` + targets.map((t) => `- ${t.name}: ${t.careers}${t.boardName ? ` (board name: ${t.boardName})` : ""}`).join("\n") : "") + "\n");
