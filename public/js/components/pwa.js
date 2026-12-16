/**
 * Makes the site installable on a phone home screen, and nothing else.
 *
 * The service worker is registered after load so it never competes with the intro. Documents are never cached by
 * the worker (see public/sw.js), so an installed app always shows the deployed site.
 *
 * iOS has no install prompt: Safari only offers Share then "Add to Home Screen". That hint is shown once, to iOS
 * Safari only, and never inside the installed app itself.
 */
const IOS_HINT_KEY = 'laptopy-ios-hint';

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Chrome, Firefox, Edge and Opera on iOS cannot add to the home screen: only Safari can
const isIosSafari = () => isIos() && /Safari/.test(navigator.userAgent) && !/(CriOS|FxiOS|EdgiOS|OPiOS|GSA)/.test(navigator.userAgent);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

function showIosHint() {
  if (!isIosSafari() || isStandalone()) return;
  try { if (localStorage.getItem(IOS_HINT_KEY)) return; } catch { /* private mode: show it once per visit */ }
  const el = document.createElement('div');
  el.className = 'ios-add';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Add Laptopy to your Home Screen');
  el.innerHTML = `
    <div class="ios-add-t">Add Laptopy to your Home Screen</div>
    <div class="ios-add-b">Tap <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0L8 8m4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg> Share, then <b>Add to Home Screen</b>.</div>
    <button type="button" class="ios-add-x" aria-label="Dismiss">${'\u00d7'}</button>`;
  const close = () => {
    try { localStorage.setItem(IOS_HINT_KEY, '1'); } catch { /* ignore */ }
    el.remove();
  };
  el.querySelector('.ios-add-x').addEventListener('click', close);
  document.body.appendChild(el);
  setTimeout(close, 14000);
}

export function initPwa() {
  if (typeof navigator === 'undefined') return;
  if ('serviceWorker' in navigator) {
    // register now if the page has already loaded: the boot code runs after a heavy first frame, and the load
    // event may be long gone by then (that is why the worker never registered before)
    const register = () => navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* works without it */ });
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
    // A new deploy takes over on the next open. Reload once when it does, and only if this page had a controller
    // already, so a first install never reloads under the visitor.
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      if (document.visibilityState === 'visible') location.reload();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showIosHint, { once: true });
  else showIosHint();
}
