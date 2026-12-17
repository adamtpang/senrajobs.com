// The Underlined reader on senrajobs.com/paperback: every page of the current issue as a book you can
// page through. Desktop shows spreads with a page turn; narrow screens show one page at a time.
// Opens from the "Read it" button, from a click on the 3D book (paperback.js fires 'open-reader'),
// or from the still cover when WebGL is unavailable.
const reader = document.getElementById('reader');
const PAGES = Number(reader.dataset.pages), DIR = reader.dataset.dir;
const src = (n) => `${DIR}/pages/page-${String(n).padStart(2, '0')}.jpg`;
// Page 1 is the front cover (alone, on the right), page 2 the title page (a recto, alone),
// then verso/recto pairs, and page 19 the back cover (alone, on the left).
const SPREADS = [[null, 1], [null, 2]];
for (let n = 3; n < PAGES; n += 2) SPREADS.push([n, n + 1 < PAGES ? n + 1 : null]);
SPREADS.push([PAGES, null]);

const book = reader.querySelector('.reader-book');
const left = reader.querySelector('[data-side="left"] img');
const right = reader.querySelector('[data-side="right"] img');
const counter = reader.querySelector('.reader-count');
// The numbers shown are the ones printed in the book: the cover is not counted, so image 2 is page 1.
const LAST = PAGES - 2;
const label = (n) => (n === 1 ? 'Cover' : n === PAGES ? 'Back cover' : `Page ${n - 1}`);
const prevButton = reader.querySelector('[data-turn="prev"]');
const nextButton = reader.querySelector('[data-turn="next"]');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const single = matchMedia('(max-width: 760px)');

let spread = 0, page = 1, turning = null;
const preload = new Set();
const warm = (n) => { if (n && n >= 1 && n <= PAGES && !preload.has(n)) { preload.add(n); const i = new Image(); i.src = src(n); } };

// Each page's text and where its lines sit (written by scripts/paperback/make-issues.mjs). It is laid over the
// page image as invisible, selectable text, so a page can be copied from, searched and read by a screen reader.
let TEXT = null;
fetch(`${DIR}/pages/text.json`).then((r) => (r.ok ? r.json() : null)).then((t) => { TEXT = t; if (reader.open) render(); }).catch(() => {});
function fit(layer) {
  // Stretch each line to the width it has in print (the layer uses a stand-in font).
  const width = layer.getBoundingClientRect().width;
  if (!width) return;
  const spans = [...layer.children], measured = spans.map((s) => s.getBoundingClientRect().width / (Number(s.dataset.k) || 1));
  spans.forEach((s, i) => { if (measured[i]) { const k = (Number(s.dataset.w) * width) / measured[i]; s.dataset.k = k; s.style.transform = `scaleX(${k})`; } });
}
function setText(holder, n) {
  let layer = holder.querySelector('.reader-text');
  if (!layer) { layer = document.createElement('div'); layer.className = 'reader-text'; holder.appendChild(layer); }
  if (layer.dataset.page === String(n || '')) { fit(layer); return; }
  layer.dataset.page = n || ''; layer.textContent = '';
  for (const [text, x, y, w, h, size] of (n && TEXT && TEXT[n - 1]) || []) {
    const s = document.createElement('span');
    s.textContent = text + ' '; s.dataset.w = w;
    s.style.cssText = `left:${x * 100}%;top:${y * 100}%;height:${h * 100}%;font-size:${size * 100}cqh;line-height:${h * 100}cqh;`;
    layer.appendChild(s);
  }
  fit(layer);
}
function setImg(img, n) {
  img.parentElement.hidden = !n;
  if (n) { img.src = src(n); img.alt = n === 1 ? 'Front cover' : label(n); }
  if (TEXT) setText(img.parentElement, n);
}
function render() {
  if (single.matches) {
    book.classList.add('single');
    setImg(left, null); setImg(right, page);
    counter.textContent = page === 1 || page === PAGES ? label(page) : `${label(page)} of ${LAST}`;
    prevButton.disabled = page === 1; nextButton.disabled = page === PAGES;
    warm(page + 1); warm(page - 1);
  } else {
    book.classList.remove('single');
    const [l, r] = SPREADS[spread];
    setImg(left, l); setImg(right, r);
    book.dataset.edge = l && r ? 'spread' : r ? 'front' : 'back';
    counter.textContent = l && r ? (r === PAGES ? `${label(l)} of ${LAST}` : `Pages ${l - 1} and ${r - 1} of ${LAST}`) : (l || r) === 1 || (l || r) === PAGES ? label(l || r) : `${label(l || r)} of ${LAST}`;
    prevButton.disabled = spread === 0; nextButton.disabled = spread === SPREADS.length - 1;
    for (const n of [...(SPREADS[spread + 1] || []), ...(SPREADS[spread - 1] || [])]) warm(n);
  }
  // A disabled button swallows key presses: at either end, hand the focus to the other one so the arrow keys still work.
  if (reader.open) { if (nextButton.disabled && document.activeElement !== prevButton) prevButton.focus(); else if (prevButton.disabled && document.activeElement !== nextButton) nextButton.focus(); }
}

// A leaf that turns over the right page (forward) or the left page (back), then the spread updates.
function turn(direction) {
  if (turning) return;
  if (single.matches) {
    const target = page + direction;
    if (target < 1 || target > PAGES) return;
    page = target; render(); if (reader.classList.contains('zoomed')) { stageEl.scrollTop = 0; } return;
  }
  const target = spread + direction;
  if (target < 0 || target >= SPREADS.length) return;
  const [l, r] = SPREADS[spread], [nl, nr] = SPREADS[target];
  if (reduceMotion) { spread = target; render(); return; }
  turning = true;
  const leaf = document.createElement('div');
  leaf.className = `reader-leaf ${direction > 0 ? 'forward' : 'back'}`;
  const face = (n, cls) => { const d = document.createElement('div'); d.className = cls; if (n) { const i = new Image(); i.src = src(n); i.alt = ''; d.appendChild(i); } return d; };
  if (direction > 0) { leaf.append(face(r, 'leaf-front'), face(nl, 'leaf-back')); setImg(right, nr); }
  else { leaf.append(face(l, 'leaf-front'), face(nr, 'leaf-back')); setImg(left, nl); }
  book.appendChild(leaf);
  // Force a layout so the turn animates from flat, then finish on transitionend or after a safety timeout
  // (animations can stall in background tabs, and a stuck turn must never lock the reader).
  void leaf.getBoundingClientRect();
  leaf.classList.add('turned');
  const finish = () => { if (turning?.leaf !== leaf) return; clearTimeout(turning.timer); leaf.remove(); turning = null; spread = target; render(); };
  turning = { leaf, timer: setTimeout(finish, 900) };
  leaf.addEventListener('transitionend', finish, { once: true });
}

// Jumps and closing cancel a turn in progress so it cannot land afterwards.
function cancelTurn() { if (turning) { clearTimeout(turning.timer); turning.leaf.remove(); turning = null; } }
function open() {
  if (reader.open) return;
  render();
  reader.showModal();
  render();
  nextButton.focus();
  if (window.posthog?.capture) window.posthog.capture('paperback_reader_opened');
}
document.addEventListener('open-reader', open);
document.querySelectorAll('[data-open-reader]').forEach((el) => el.addEventListener('click', open));
reader.querySelector('[data-close]').addEventListener('click', () => reader.close());
reader.addEventListener('close', () => { cancelTurn(); reader.classList.remove('zoomed'); });
prevButton.addEventListener('click', () => turn(-1));
nextButton.addEventListener('click', () => turn(1));
reader.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); turn(1); }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); turn(-1); }
  if (e.key === 'Home') { cancelTurn(); spread = 0; page = 1; render(); }
  if (e.key === 'End') { cancelTurn(); spread = SPREADS.length - 1; page = PAGES; render(); }
});
// Tap the right half to go on, the left half to go back; swipe on touch screens.
const stageEl = reader.querySelector('.reader-stage');
function setZoom(on, e) {
  // Where the tap landed on the page, so the same spot stays under the finger after zooming.
  const box = book.getBoundingClientRect(), fx = e ? (e.clientX - box.left) / box.width : 0.5, fy = e ? (e.clientY - box.top) / box.height : 0;
  reader.classList.toggle('zoomed', on);
  if (on) { const z = book.getBoundingClientRect(); stageEl.scrollLeft = z.width * 0.124; stageEl.scrollTop = fy * z.height - innerHeight / 3; }
  else { stageEl.scrollLeft = 0; stageEl.scrollTop = 0; }
}
// Wide screens: click the right half to go on, the left half to go back. Phones: tap to zoom in and out.
book.addEventListener('click', (e) => {
  if (!getSelection().isCollapsed) return; // a drag that selected text is not a page turn
  if (single.matches) { setZoom(!reader.classList.contains('zoomed'), e); return; }
  const box = book.getBoundingClientRect(); turn(e.clientX > box.left + box.width / 2 ? 1 : -1);
});
let touchX = null;
book.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
book.addEventListener('touchend', (e) => { if (touchX === null || reader.classList.contains('zoomed')) { touchX = null; return; } const dx = e.changedTouches[0].clientX - touchX; touchX = null; if (!getSelection().isCollapsed) return; /* a drag that selected text is not a swipe */ if (Math.abs(dx) > 40) { e.preventDefault(); turn(dx < 0 ? 1 : -1); } });
// Keep the same place when the layout switches between spreads and single pages.
single.addEventListener('change', () => {
  if (single.matches) { const [l, r] = SPREADS[spread]; page = r || l; }
  else { spread = Math.max(0, SPREADS.findIndex(([l, r]) => l === page || r === page)); }
  reader.classList.remove('zoomed');
  if (reader.open) render();
});

// Details panel and the issue row (both work without WebGL).
const details = document.getElementById('details'), detailsToggle = document.getElementById('details-toggle');
if (details && detailsToggle) {
  const set = (open) => { details.hidden = !open; detailsToggle.setAttribute('aria-expanded', String(open)); detailsToggle.textContent = open ? 'Details [–]' : 'Details [+]'; };
  detailsToggle.addEventListener('click', (e) => { e.stopPropagation(); set(details.hidden); });
  document.addEventListener('click', (e) => { if (!details.hidden && !details.contains(e.target)) set(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !details.hidden) { set(false); detailsToggle.focus(); } });
}
const current = document.querySelector('.issues [aria-current="page"]');
if (current) current.scrollIntoView({ block: 'nearest', inline: 'center' });

// Left and right arrow keys step between issues while the book is closed.
document.addEventListener('keydown', (e) => {
  if (reader.open || e.altKey || e.ctrlKey || e.metaKey) return;
  const link = e.key === 'ArrowLeft' ? document.querySelector('a.step.prev') : e.key === 'ArrowRight' ? document.querySelector('a.step.next') : null;
  if (link) location.href = link.href;
});
