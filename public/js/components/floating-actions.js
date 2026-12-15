/**
 * The two floating buttons (WhatsApp, Robin) are on screen from the first paint, which is how the owner wants
 * them: a visitor should see that he can ask before he scrolls anywhere.
 *
 * They start large, with their spoken line showing, and as the page scrolls they shrink to their compact size
 * and drop to a lighter opacity so they never fight the content. Only one thing still hides them: the filter
 * panel, which is dense text (headings, pills, a price slider) where a button on top of "Processor" reads as a
 * bug. Their position is inset from the screen edge and above the phone's home-bar safe area.
 */
// nothing hides them any more: the owner wants both on screen from the first paint. Over dense panels and
// cards they step back in opacity instead (see .fabs-over-card), never disappear.
const HIDE_SELECTORS = [];
const SCROLL_IDLE_MS = 700;
const SHRINK_AFTER_PX = 40;
// The spoken lines stay just long enough to be read, then fold back into the balls: they must never sit over
// the page copy for long. Six seconds, or the first scroll, whichever comes first. The balls keep their size.
const TIPS_VISIBLE_MS = 6000;

export function initFloatingActions() {
  if (typeof document === 'undefined') return;
  const body = document.body;
  let idleTimer = 0;

  const update = () => {
    body.classList.toggle('fabs-shrunk', window.scrollY > SHRINK_AFTER_PX);
    const hidden = HIDE_SELECTORS.some((sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight && r.height > 0;
    });
    body.classList.toggle('fabs-away', hidden);
    // over the catalogue a card corner sits under each button; keep the text readable through it
    const overCard = !hidden && ['.fab', '.wfab'].some((sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        .some((e) => e !== el && !el.contains(e) && e.closest && e.closest('.card'));
    });
    body.classList.toggle('fabs-over-card', overCard);
  };

  const onScroll = () => {
    // a lighter touch than before: they stay readable while the page moves, they just step back
    body.classList.add('fabs-ghost');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { body.classList.remove('fabs-ghost'); schedule(); }, SCROLL_IDLE_MS);
    schedule();
  };

  const foldTips = () => {
    body.classList.add('fabs-tips-away');
    clearTimeout(tipsTimer);
  };
  let tipsTimer = setTimeout(foldTips, TIPS_VISIBLE_MS);
  window.addEventListener('scroll', foldTips, { passive: true, once: true });

  // One measurement per frame at most: the catalogue inserts cards in bursts, and re-measuring on every DOM
  // mutation was forcing a layout each time (a long task you could feel as a stutter).
  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; update(); });
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  // the shop view is redrawn when filters change, so re-check whenever the DOM changes
  if ('MutationObserver' in window) new MutationObserver(schedule).observe(body, { childList: true, subtree: true });
  update();
}
