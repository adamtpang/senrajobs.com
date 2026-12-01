// Fixture checks for the Snap and Palo Alto Networks official-site feeds, and for first-seen
// dates surviving a source switch. Run: node scripts/check-snap-panw-feeds.mjs
import assert from 'node:assert/strict';
import { parseSnap } from '../snap-feed.mjs';
import { parsePanw } from '../panw-feed.mjs';
import { retainBoard } from '../ats.mjs';

const at = '2026-11-29T20:00:00.000Z';

// Snap: the job index embedded in careers.snap.com/jobs.
const job = (id, extra = {}) => ({ _source: { External_Posting: '1', id, title: `Role ${id}`, departments: 'Engineering', employment_type: 'Regular', absolute_url: `https://wd1.myworkdaysite.com/recruiting/snapchat/snap/job/Los-Angeles-California/Role_${id}`, offices: [{ location: 'Los Angeles, California' }, { location: 'New York, New York' }], ...extra } });
const page = (body) => `<script>window.ASYNC_DATA_CONTROLLER_CACHE={"jobs--{}":{"data":{"body":${JSON.stringify(body)}}}};</script>`;
const snap = parseSnap(page([job('R0000001'), job('R0000001'), job('R0000002', { External_Posting: '0' }), job('R0000003', { absolute_url: 'https://example.com/job/R0000003' }), job('R0000004', { title: '  ' }), job('R0000005', { title: 'He said "hi" \\ ok' })]), at);
assert.deepEqual(snap.rows.map((r) => r.id), ['R0000001', 'R0000005']);
assert.equal(snap.duplicates, 1); assert.equal(snap.internal, 1); assert.equal(snap.invalid, 2);
assert.equal(snap.rows[0].location, 'Los Angeles, California');
assert.deepEqual(snap.rows[0].secondaryLocations, ['New York, New York']);
assert.equal(snap.rows[1].title, 'He said "hi" \\ ok');
assert.throws(() => parseSnap('<html>no index</html>', at), /no longer embeds/);

// Palo Alto Networks: the results endpoint HTML.
const li = (id, title, loc, date) => `<li><a href="/en/job/city/slug/47263/${id}" data-job-id="${id}"><h2>${title}</h2><span class="job-location">${loc}</span><span class="job-date-posted">${date}</span></a></li>`;
const panw = parsePanw(`<section data-total-results="3">${li('101', 'C&#x2B;&#x2B; Engineer &amp; Lead', 'Santa Clara, CA', '11/24/2026')}${li('101', 'dup', 'x', '')}${li('102', '', 'Austin, TX', '')}</section>`, at);
assert.equal(panw.total, 3); assert.equal(panw.duplicates, 1); assert.equal(panw.invalid, 1);
assert.equal(panw.rows[0].title, 'C++ Engineer & Lead');
assert.equal(panw.rows[0].url, 'https://jobs.paloaltonetworks.com/en/job/city/slug/47263/101');
assert.equal(panw.rows[0].publishedAt, '2026-11-24T00:00:00.000Z');

// Source switch: no old rows retained on a partial result; first seen follows the posting.
const previous = { source: 'workday:x|wd1|y', roles: [
  { id: 'R1', url: 'https://old/1', title: 'Account Manager', location: 'Office - Israel - Tel Aviv', firstSeen: '2026-10-01T00:00:00.000Z' },
  { id: 'R2', url: 'https://old/2', title: 'Unique Title', location: 'Somewhere', firstSeen: '2026-10-02T00:00:00.000Z' },
  { id: 'R3', url: 'https://old/3', title: 'Stale', location: 'Gone', firstSeen: '2026-10-03T00:00:00.000Z' },
] };
const rows = [
  { id: '9001', url: 'https://new/1', title: 'Account Manager', location: 'Tel Aviv, Tel Aviv', observedAt: at },
  { id: '9002', url: 'https://new/2', title: 'Unique Title', location: 'Elsewhere', observedAt: at },
  { id: '9003', url: 'https://new/3', title: 'Brand New', location: 'Austin, TX', publishedAt: '2026-11-20T00:00:00.000Z', observedAt: at },
  { id: '9004', url: 'https://new/4', title: 'Also New', location: 'Austin, TX', observedAt: at },
];
const board = retainBoard(previous, { source: 'panw-public:paloaltonetworks', status: 'partial', rows, endpoint: 'e' }, at);
const seen = Object.fromEntries(board.roles.map((r) => [r.url, r.firstSeen]));
assert.equal(board.roles.length, 4, 'old source rows are not retained after a switch');
assert.equal(seen['https://new/1'], '2026-10-01T00:00:00.000Z', 'title plus a shared place word');
assert.equal(seen['https://new/2'], '2026-10-02T00:00:00.000Z', 'only earlier row with that title');
assert.equal(seen['https://new/3'], '2026-11-20T00:00:00.000Z', 'unmatched: posted date');
assert.equal(seen['https://new/4'], at, 'unmatched, no posted date: now');
// Same source, same id at a new address keeps its date too.
const same = retainBoard({ source: 's', roles: [{ id: 'R9', url: 'https://a/9', firstSeen: '2026-09-09T00:00:00.000Z' }] }, { source: 's', status: 'complete', rows: [{ id: 'R9', url: 'https://b/9', observedAt: at }], endpoint: 'e' }, at);
assert.equal(same.roles[0].firstSeen, '2026-09-09T00:00:00.000Z');

console.log('PASS: Snap and Palo Alto Networks feeds parse official-site listings; first-seen dates survive a source switch.');
