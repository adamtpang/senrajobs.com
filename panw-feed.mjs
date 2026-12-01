// Palo Alto Networks' own job site, https://jobs.paloaltonetworks.com, lists every public role in
// server-built pages. Its results endpoint returns the same list as JSON ({results: "<html>"}),
// 100 roles a page, with the advertised total in data-total-results. Since November 2026 the
// Workday API answers 429 to the daily refresh, so this official site is the source instead.
// Only public listing fields are projected: title, location, posted date and the job page URL.
export const PANW_ORIGIN = 'https://jobs.paloaltonetworks.com';
export const PANW_CAREERS = `${PANW_ORIGIN}/en/search-jobs`;
export const PANW_PAGE_SIZE = 100;
export const panwPageUrl = (page) => `${PANW_ORIGIN}/en/search-jobs/results?ActiveFacetID=0&CurrentPage=${page}&RecordsPerPage=${PANW_PAGE_SIZE}&Distance=50&RadiusUnitType=0&ShowRadius=False&IsPagination=True&SearchResultsModuleName=Search+Results&SearchFiltersModuleName=Search+Filters&SortCriteria=0&SortDirection=0&SearchType=5&ResultsType=0`;
const decode = (value) => String(value || '').replace(/<[^>]*>/g, '')
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

export function parsePanw(html, observedAt, sourceUrl = panwPageUrl(1)) {
  if (typeof html !== 'string') throw Error('Public results HTML missing');
  const totalMatch = html.match(/data-total-results="(\d+)"/);
  const rows = [], seen = new Set();
  let invalid = 0, duplicates = 0, raw = 0;
  for (const item of html.matchAll(/<a href="(\/en\/job\/[^"]+)" data-job-id="(\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    raw++;
    const [, path, id, inner] = item;
    const title = decode(inner.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)?.[1]);
    const location = decode(inner.match(/class="job-location"[^>]*>([\s\S]*?)<\/span>/)?.[1]);
    const posted = decode(inner.match(/class="job-date-posted"[^>]*>([\s\S]*?)<\/span>/)?.[1]);
    let url;
    try { url = new URL(path, PANW_ORIGIN); } catch { url = null; }
    if (!title || !url || url.hostname !== 'jobs.paloaltonetworks.com' || !url.pathname.endsWith(`/${id}`)) { invalid++; continue; }
    if (seen.has(url.href)) { duplicates++; continue; }
    seen.add(url.href);
    const date = posted.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    const publishedAt = date ? new Date(Date.UTC(+date[3], +date[1] - 1, +date[2])).toISOString() : '';
    rows.push({
      id, title, url: url.href,
      location, secondaryLocations: [],
      locations: location ? [{ raw: location, sourceUrl, observedAt, source: 'employer-public-feed', confidence: 'published' }] : [],
      locationStatus: location ? 'published' : 'unknown', locationSource: 'employer-public-feed',
      ...(publishedAt ? { publishedAt } : {}),
      sourceUrl, sourceStatus: 'current', observedAt, employerBrand: 'Palo Alto Networks', sourceJobIdentity: `panw-careers:${id}`,
    });
  }
  return { rows, invalid, duplicates, raw, total: totalMatch ? Number(totalMatch[1]) : null };
}

const wait = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : null);

export async function fetchPanw({ request, observedAt = new Date().toISOString(), maxPages = 40, delayMs = 600 } = {}) {
  const rows = [], seen = new Set(), pageReceipts = [], failedPages = [];
  let total = null, invalid = 0, duplicates = 0, pages = 0;
  for (let page = 1; page <= maxPages; page++) {
    if (total !== null && (page - 1) * PANW_PAGE_SIZE >= total) break;
    if (page > 1) await wait(delayMs);
    const url = panwPageUrl(page);
    let parsed = null, error = '';
    for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
      if (attempt) await wait(delayMs * 3);
      let result;
      try { result = await request(url, { headers: { 'x-requested-with': 'XMLHttpRequest' } }); } catch (e) { result = { ok: false, error: e.message }; }
      if (!result?.ok) { error = result?.error || 'Public results page unavailable'; continue; }
      try { parsed = parsePanw(result.data?.results, observedAt, url); } catch (e) { error = e.message; }
    }
    if (!parsed) { failedPages.push(page); pageReceipts.push({ url, page, ok: false, error, observedAt }); if (total === null) break; continue; }
    pages++;
    if (parsed.total !== null) total = parsed.total;
    let added = 0;
    for (const row of parsed.rows) { if (seen.has(row.url)) { duplicates++; continue; } seen.add(row.url); rows.push(row); added++; }
    invalid += parsed.invalid; duplicates += parsed.duplicates;
    pageReceipts.push({ url, page, ok: true, raw: parsed.raw, rows: added, advertisedTotal: parsed.total, observedAt });
    if (!parsed.raw) break;
  }
  const base = { endpoint: PANW_CAREERS, observedAt, pages, total, pageReceipts, invalid, duplicates };
  if (!rows.length) return { ...base, rows: [], status: 'failed', reason: failedPages.length ? `Public results page ${failedPages[0]} failed: ${pageReceipts.find((r) => !r.ok)?.error}` : 'No usable public roles returned' };
  const tail = `${invalid} invalid and ${duplicates} duplicate records excluded.`;
  if (failedPages.length || total === null || rows.length < total) {
    const notes = [failedPages.length ? `page(s) ${failedPages.join(', ')} failed` : '', total === null ? 'no advertised total' : rows.length < total ? `collected ${rows.length} of ${total} advertised roles` : ''].filter(Boolean);
    return { ...base, rows, status: 'partial', reason: `Palo Alto Networks job site partially collected: ${notes.join('; ')}. ${tail}` };
  }
  return { ...base, rows, status: 'complete', reason: `Palo Alto Networks job site collected in full: ${rows.length} of ${total} advertised roles over ${pages} pages. ${tail}` };
}
