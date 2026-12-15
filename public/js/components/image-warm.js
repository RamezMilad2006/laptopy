/**
 * Card photos are the only heavy thing left in a scroll: the browser fetches them lazily, then decodes them on the
 * frame where they finally enter the viewport, which is where a 30-50 ms frame came from.
 *
 * This watches the catalogue with a generous margin - four screens ahead - and for every photo that is
 * about to arrive it asks for the fetch now and calls decode() so the work finishes before the card is painted.
 * Nothing is decoded far away: only the cards close to the viewport are warmed, the rest keep native lazy loading.
 */
const MARGIN = '400% 0px';

let io = null;

function warm(img) {
  if (!img || img.dataset.warmed === '1') return;
  img.dataset.warmed = '1';
  io.unobserve(img);
  img.loading = 'eager';
  if (typeof img.decode === 'function') img.decode().catch(() => {});
}

function scan() {
  if (!io || !('IntersectionObserver' in window)) return;
  document.querySelectorAll('.card img:not([data-warmed])').forEach((img) => io.observe(img));
}

// Warming is drained a couple of photos per frame: decoding eight at once put all of that work into a single
// frame, which is the 36-41 ms frame that appeared while typing in the search box (the grid is rebuilt, so every
// card's photo is new and has to be decoded again).
const queue = [];
let draining = false;
function drain() {
  const batch = queue.splice(0, 2);
  for (const img of batch) warm(img);
  if (queue.length) requestAnimationFrame(drain);
  else draining = false;
}
function enqueue(img) {
  if (!img || img.dataset.warmed === '1' || queue.includes(img)) return;
  queue.push(img);
  if (!draining) { draining = true; requestAnimationFrame(drain); }
}

export function initImageWarm() {
  if (typeof document === 'undefined' || !('IntersectionObserver' in window)) return;
  io = new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting) enqueue(entry.target);
  }, { rootMargin: MARGIN });

  scan();
  // the shop re-renders when filters change or more cards load, so look again after the DOM settles
  let frame = 0;
  new MutationObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; scan(); });
  }).observe(document.body, { childList: true, subtree: true });
}
