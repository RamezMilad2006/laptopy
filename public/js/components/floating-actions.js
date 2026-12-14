/**
 * Keeps the two floating buttons (WhatsApp, Robin) out of the way of text.
 *
 * They are fixed to the bottom corners, so on a phone they always sit over something. Two rules fix the
 * cases that actually hurt:
 *   - while the hero is on screen they are hidden: the hero has its own "Chat with Robin" and "WhatsApp"
 *     buttons, so the floating pair adds nothing there and only covers the hero's own chips;
 *   - while the filter panel is on screen they are hidden: that panel is dense text (headings, pills, a
 *     price slider) and a button on top of "Processor" reads as a bug.
 * Everywhere else they fade to a ghost while the page is scrolling and come back to full strength when the
 * visitor stops, which is when they are actually tappable.
 */
const HIDE_SELECTORS = ['.lap3d', '.side'];
const SCROLL_IDLE_MS = 700;

export function initFloatingActions() {
  if (typeof document === 'undefined') return;
  const body = document.body;
  let idleTimer = 0;

  const update = () => {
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
    body.classList.add('fabs-ghost');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => body.classList.remove('fabs-ghost'), SCROLL_IDLE_MS);
    update();
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', update, { passive: true });
  // the shop view is redrawn when filters change, so re-check whenever the DOM changes
  if ('MutationObserver' in window) new MutationObserver(update).observe(body, { childList: true, subtree: true });
  update();
}
