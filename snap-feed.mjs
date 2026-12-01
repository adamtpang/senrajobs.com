// Snap's own careers site, https://careers.snap.com/jobs, embeds its full public job index in the
// page (window.ASYNC_DATA_CONTROLLER_CACHE, key "jobs--..."), refreshed by Snap. Since November 2026
// the Workday API answers 429 to the daily refresh, so this official page is the source instead.
// Only public listing fields are projected. Each role links to the official Workday posting URL
// that Snap's own page publishes; applying still happens there.
export const SNAP_CAREERS = 'https://careers.snap.com/jobs';
const text = (value) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

// Return the JSON array or object that starts at `start`, honouring strings and escapes.
function valueAt(source, start) {
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < source.length; i++) {
    const c = source[i];
    if (inString) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (depth === 0) return source.slice(start, i + 1); }
  }
  return null;
}

export function parseSnap(html, observedAt, sourceUrl = SNAP_CAREERS) {
  const cache = html.indexOf('ASYNC_DATA_CONTROLLER_CACHE');
  if (cache < 0) throw Error('Snap careers page no longer embeds its job index');
  const key = html.indexOf('"jobs--', cache);
  const at = key < 0 ? -1 : html.indexOf('"body":[', key);
  const raw = at < 0 ? null : valueAt(html, at + 7);
  let body;
  try { body = JSON.parse(raw); } catch { body = null; }
  if (!Array.isArray(body)) throw Error('Snap careers page job index could not be read');
  const rows = [], seen = new Set();
  let invalid = 0, duplicates = 0, internal = 0;
  for (const entry of body) {
    const job = entry?._source || {};
    if (job.External_Posting !== '1') { internal++; continue; }
    const id = text(job.id), title = text(job.title);
    let url;
    try { url = new URL(job.absolute_url); } catch { url = null; }
    const host = url && ['wd1.myworkdaysite.com', 'snapchat.wd1.myworkdayjobs.com'].includes(url.hostname);
    if (!/^[A-Z0-9-]{4,20}$/i.test(id) || !title || !url || url.protocol !== 'https:' || !host || !url.pathname.includes('/snap/job/') || !url.pathname.includes(id)) { invalid++; continue; }
    if (seen.has(url.href)) { duplicates++; continue; }
    seen.add(url.href);
    const places = (Array.isArray(job.offices) ? job.offices : []).map((office) => text(office?.location)).filter((v, i, a) => v && a.indexOf(v) === i);
    rows.push({
      id, title, url: url.href,
      location: places[0] || '', secondaryLocations: places.slice(1),
      locations: places.map((value) => ({ raw: value, sourceUrl, observedAt, source: 'employer-public-feed', confidence: 'published' })),
      locationStatus: places.length ? 'published' : 'unknown', locationSource: 'employer-public-feed',
      department: text(job.departments), employmentType: text(job.employment_type),
      sourceUrl, sourceStatus: 'current', observedAt, employerBrand: 'Snap', sourceJobIdentity: `snap-careers:${id}`,
    });
  }
  return { rows, invalid, duplicates, internal, raw: body.length };
}

export async function fetchSnap({ request, observedAt = new Date().toISOString() } = {}) {
  let result;
  try { result = await request(SNAP_CAREERS); } catch (error) { result = { ok: false, error: error.message }; }
  const base = { endpoint: SNAP_CAREERS, observedAt, pages: 1 };
  if (!result?.ok) return { ...base, rows: [], status: 'failed', reason: result?.error || 'Snap careers page unavailable' };
  let parsed;
  try { parsed = parseSnap(result.text || '', observedAt); } catch (error) { return { ...base, rows: [], status: 'failed', reason: error.message }; }
  if (!parsed.rows.length) return { ...base, rows: [], status: 'failed', reason: 'Snap careers page listed no public roles; treat as a source change and reverify' };
  const reason = `Snap's official careers page index collected in full: ${parsed.rows.length} public roles. ${parsed.invalid} invalid, ${parsed.duplicates} duplicate and ${parsed.internal} internal-only records excluded.`;
  return { ...base, rows: parsed.rows, status: 'complete', total: parsed.rows.length, reason, invalid: parsed.invalid, duplicates: parsed.duplicates, pageReceipts: [{ url: SNAP_CAREERS, page: 1, ok: true, raw: parsed.raw, rows: parsed.rows.length, observedAt }] };
}
