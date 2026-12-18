import { api } from './api.js';
import { devSignIn, googleSignIn, initAuth, signOut } from './auth.js';
import { initChat } from './components/chat.js';
import { initPwa } from './components/pwa.js';
import { catalogueState, readSnapshot, syncCatalogue, watchForeground } from './catalogue-cache.js';
import { mountPhotoPack } from './components/photo-pack.js';
import { initFloatingActions } from './components/floating-actions.js';
import { initImageWarm } from './components/image-warm.js';
import { placeLaptop } from './components/laptop3d.js';
import { syncCompareButtons } from './components/laptopCard.js';
import { ensureFull, loadCatalogue, loadCompare, loadDevice, reloadLaptops } from './data.js';
import { startEffects } from './effects.js';
import { onClick, startEvents } from './events.js';
import { hooks } from './hooks.js';
import { MAX_COMPARE, byId, isAdmin, state, store } from './state.js';
import { $, esc, money, toast } from './utils.js';
import { modelName } from '/shared/model-name.js';
import { closeViewer, productPage, registerProductHandlers } from './views/product.js';
import { comparePage, registerCompareHandlers } from './views/compare.js';
import { footerHTML } from './views/footer.js';
import { renderAuth, renderHeader, renderTabs } from './views/header.js';
import { registerShopHandlers, shopPage } from './views/shop.js';

const TABS = ['shop', 'compare', 'admin'];
const TITLES = { shop: 'Laptopy – لابتوبي', compare: 'Compare laptops – Laptopy', admin: 'Admin – Laptopy' };
let entranceTimer;

/** #shop, #compare, #admin or #laptop/<id> */
const routeFromHash = () => {
  const [tab, id] = location.hash.slice(1).split('/');
  if (tab === 'laptop' && id) return { tab: 'laptop', id: decodeURIComponent(id) };
  return { tab: TABS.includes(tab) ? tab : 'shop', id: null };
};

let adminModule = null;

/** The admin panel is a big file nobody but the owner needs: it is downloaded the first time he opens it. */
async function ensureAdmin() {
  if (!adminModule) {
    await ensureFull(); // the inventory lists every device, hidden ones included
    adminModule = await import('./views/admin.js');
    adminModule.registerAdminHandlers();
  }
  return adminModule;
}

function pageHTML() {
  if (state.tab === 'compare') return comparePage();
  if (state.tab === 'admin') return adminModule ? adminModule.adminPage() : '<main class="wrap"><p class="mu">Loading the admin panel…</p></main>';
  if (state.tab === 'laptop') return productPage();
  return shopPage();
}

/** The last-synced line: a cached price must never look live, so it says which one it is. */
function paintSynced() {
  const el = $('#synced');
  if (!el) return;
  // a cached price must never read as live: if the device is offline the line says so, even on a cold start where
  // no sync attempt has failed yet
  const { syncedAt, offline: syncFailed } = catalogueState();
  const offline = syncFailed || navigator.onLine === false;
  if (!syncedAt) { el.hidden = true; return; }
  const time = new Date(syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  el.hidden = false;
  el.classList.toggle('is-offline', offline);
  el.textContent = offline
    ? `Offline copy · prices as of ${time}`
    : `Prices checked at ${time}`;
}

/**
 * Ask the server whether the catalogue changed. A swap updates the data and only re-renders the shop grid; an open
 * device page, the compare selection and the scroll position are left alone (the ids are stable, so they survive).
 */
function refreshCatalogue(force = false) {
  const y0 = window.scrollY;
  return syncCatalogue({
    force,
    onConfigChange: applyStoreConfig,
    onUpdate: (items) => {
      paintSynced();
      if (Array.isArray(items) && items.length) {
        // the swap writes the offline snapshot; the in-memory list the pages draw from has to move with it, or the
        // re-render below paints the same old rows. Keep the order and the row count the page already has.
        const fresh = new Map(items.map((l) => [l.id, l]));
        state.laptops = state.laptops.map((l) => fresh.get(l.id) ?? l);
        // the shop grid draws from the paged rows, not from state.laptops
        if (Array.isArray(state.page) && state.page.length) state.page = state.page.map((l) => fresh.get(l.id) ?? l);
        // An open device page keeps its DOM (no re-render, so the photo pack, scroll and compare selection survive);
        // its price is the only line that can go stale, so patch that in place.
        const open = state.tab === 'laptop' && state.laptopId ? fresh.get(state.laptopId) : null;
        const priceEl = open ? $('.pd-price') : null;
        if (priceEl) priceEl.textContent = money(open.price, store().currency);
      }
      if (state.tab === 'shop') {
        renderPage({ animate: false });
        requestAnimationFrame(() => window.scrollTo(0, y0));
        // the rows and facet counts come from the server; re-pull the page this person is looking at, then paint
        // again with the same scroll position
        loadCatalogue()
          .then(() => {
            if (state.tab !== 'shop') return;
            renderPage({ animate: false });
            requestAnimationFrame(() => window.scrollTo(0, y0));
            // the grid's images settle after the paint; put the reader back where they were once it has
            setTimeout(() => { if (state.tab === 'shop') window.scrollTo(0, y0); }, 200);
          })
          .catch(() => {});
      }
    },
  }).then(() => paintSynced());
}

/**
 * A store detail changed while the app was open (phone number, address, hours). Paint it in place: the header, the
 * footer, every tel: and wa.me link already in the document, and the shop page if that is what is showing. An open
 * device page keeps its own content, so a photo pack or a scroll position is never disturbed by a phone number.
 */
function applyStoreConfig(cfg) {
  if (!cfg?.store) return;
  state.config = cfg;
  renderHeader();
  $('#foot').innerHTML = footerHTML();
  const s = store();
  for (const a of document.querySelectorAll('a[href^="tel:"]')) a.setAttribute('href', `tel:+${s.whatsapp}`);
  for (const a of document.querySelectorAll('a[href*="wa.me/"]')) {
    const href = a.getAttribute('href') || '';
    a.setAttribute('href', href.replace(/wa\.me\/[^?]+/, `wa.me/${s.whatsapp}`));
  }
  if (state.tab === 'shop') {
    const y = window.scrollY;
    renderPage({ animate: false });
    requestAnimationFrame(() => window.scrollTo(0, y));
  }
}

/** Draws the current page. `animate` plays the entrance animation (only when the person navigates). */
function renderPage({ animate = false } = {}) {
  const page = $('#page');
  page.innerHTML = pageHTML();
  page.classList.toggle('pg', animate);
  clearTimeout(entranceTimer);
  if (animate) entranceTimer = setTimeout(() => page.classList.remove('pg'), 1800);
  if (state.tab === 'shop') placeLaptop(state.config.store.name);
  if (state.tab === 'shop') { paintSynced(); mountPhotoPack($('#photopack')); }
  const laptop = state.tab === 'laptop' ? byId(state.laptopId) : null;
  document.title = laptop ? `${laptop.brand} ${modelName(laptop)} – Laptopy` : TITLES[state.tab] ?? TITLES.shop;
}

async function go({ tab, id = null }) {
  closeViewer();
  if (tab === 'admin' && !isAdmin()) {
    tab = 'shop';
    history.replaceState(null, '', '#shop');
  }
  state.tab = tab;
  state.laptopId = id;
  // only the admin inventory needs the whole catalogue; a device page fetches its own device, compare its own few
  if (tab === 'laptop' && id) await loadDevice(id);
  else if (tab === 'compare') await loadCompare();
  else if (tab === 'admin') await ensureAdmin();
  renderTabs();
  renderPage({ animate: true });
  window.scrollTo(0, 0);
}

function setCompare(ids) {
  state.compare = ids;
  state.verdict = null;
  renderTabs();
  if (state.tab === 'compare') renderPage({ animate: true });
}

function toggleCompare(id) {
  const index = state.compare.indexOf(id);
  if (index >= 0) {
    setCompare(state.compare.filter((x) => x !== id));
  } else if (state.compare.length >= MAX_COMPARE) {
    toast(`You can compare up to ${MAX_COMPARE} laptops at once.`, 'error');
    return;
  } else {
    setCompare([...state.compare, id]);
  }
  syncCompareButtons(id);
}

async function reloadAndRender() {
  await reloadLaptops();
  renderTabs();
  renderPage({ animate: false });
}

async function refreshAfterAuth() {
  await reloadLaptops();
  renderAuth();
  renderTabs();
  if (state.tab === 'admin' && !isAdmin()) go({ tab: 'shop' });
  else if (state.tab === 'admin') ensureAdmin().then(() => renderPage({ animate: false }));
  else renderPage({ animate: false });
}

function registerHandlers() {
  onClick('nav', (el, event) => {
    event.preventDefault();
    const tab = el.dataset.tab;
    if (location.hash === `#${tab}`) go({ tab });
    else location.hash = tab;
  });
  onClick('toggle-compare', (el) => toggleCompare(el.dataset.id));
  onClick('signout', signOut);
  onClick('google-signin', googleSignIn);
  onClick('dev-login', devSignIn);
  registerShopHandlers();
  registerCompareHandlers();
  registerProductHandlers();
}

async function boot() {
  Object.assign(hooks, { renderPage, renderAuth, setCompare, toggleCompare, refreshAfterAuth, reloadAndRender });
  startEvents();
  startEffects();
  registerHandlers();

  try {
    // the catalogue page does not depend on the config, so it is fetched alongside it instead of after it:
    // one round trip less before the first card can be drawn
    const [config, me, catalogue] = await Promise.all([api.config(), api.me(), loadCatalogue()]);
    state.config = config;
    state.user = me.user;
    void catalogue;
  } catch (err) {
    // offline: the store config comes from the stored snapshot and the catalogue from its own fallback, so the app
    // still opens and browses. Only a first visit with no snapshot can end up here.
    const snap = await readSnapshot();
    if (!snap?.config) {
      $('#page').innerHTML = `<main class="wrap"><h1>We could not load the store</h1><p class="mu">${esc(err.message)}</p><a class="btn primary" href="/">Try again</a></main>`;
      return;
    }
    state.config = snap.config;
    state.user = null;
    try { await loadCatalogue(); } catch { /* an empty grid is better than a dead page */ }
  }

  const first = routeFromHash();
  state.tab = first.tab === 'admin' && !isAdmin() ? 'shop' : first.tab;
  state.laptopId = first.id;
  if (state.tab === 'laptop' && state.laptopId) await loadDevice(state.laptopId);
  else if (state.tab === 'compare') await loadCompare();
  renderHeader();
  $('#foot').innerHTML = footerHTML();
  renderPage({ animate: true });
  // the OS splash hands over to this one; it leaves on the frame after the page is painted, never on a timer
  const bootEl = document.getElementById('boot');
  if (bootEl) requestAnimationFrame(() => requestAnimationFrame(() => { bootEl.classList.add('off'); setTimeout(() => bootEl.remove(), 420); }));
  initChat();
  initPwa();
  // The first frame of the 3D intro owns the main thread for a moment, so the first catalogue check is scheduled
  // after it, with one retry, and every failure keeps the cached copy and stays silent.
  setTimeout(refreshCatalogue, 1500);
  setTimeout(() => { if (!catalogueState().syncedAt) refreshCatalogue(); }, 9000);
  watchForeground(refreshCatalogue);
  document.addEventListener('catalogue-state', paintSynced);
  // ?perf=1 exposes the catalogue refresh so the swap can be exercised without waiting for a real deploy
  if (new URLSearchParams(location.search).has('perf')) {
    window.__refreshCatalogue = () => refreshCatalogue(true);
    window.__state = state;
  }
  initFloatingActions();
  initImageWarm();
  window.addEventListener('hashchange', () => go(routeFromHash()));
  initAuth();
}

boot();
