import { cardHTML } from '../components/laptopCard.js';
import { applySliderInput, priceRange, priceSliderHTML } from '../components/priceSlider.js';
import { onChange, onClick, onInput } from '../events.js';
import { hooks } from '../hooks.js';
import { ICONS, ROBOT } from '../icons.js';
import { $, $$, debounce, esc } from '../utils.js';
import { state, store } from '../state.js';
import { loadCatalogue } from '../data.js';
import { heroHTML } from './hero.js';
import { visitHTML } from './visit.js';

const PAGE = 24;
const EMPTY_FILTERS = () => ({ q: '', type: '', brand: '', sort: '', ram: '', storage: '', cpu: '', min: null, max: null });
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const TYPE_LABELS = { Laptop: 'Laptops', Desktop: 'Desktops', Tower: 'Towers' };

const RAM_SIZES = [4, 8, 16, 32, 64];
const STORAGE_SIZES = [128, 256, 512, 1024, 2048];
const sizeLabel = (gb) => (gb >= 1024 ? `${gb / 1024}TB` : `${gb}GB`);

/**
 * The cards to draw. The server has already applied the search, the pills, the price range and the sort,
 * so this is just the page it sent back.
 */
export function filteredLaptops() {
  return state.page;
}

const countText = (n) => `${n} device${n === 1 ? '' : 's'} · prices in ${store().currency}`;

function cardsHTML(list) {
  const cheapest = state.facets?.priceMin ?? Math.min(...list.map((l) => l.price));
  const ctx = { cheapest, many: state.total > 1 };
  return list.map((l, i) => cardHTML(l, i, ctx)).join('');
}

function moreBarHTML() {
  const shown = state.page.length;
  if (state.total <= PAGE) return '';
  return `<span class="mu">Showing ${shown} of ${state.total}</span>${shown < state.total ? `<button type="button" class="btn" data-action="show-more">Show ${Math.min(PAGE, state.total - shown)} more</button>` : ''}`;
}

function emptyHTML() {
  return `<div class="empty"><p>No devices match your filters.</p><button type="button" class="btn" data-action="reset-filters">Reset filters</button></div>`;
}

/** Re-draws only the grid and the counter (filters stay untouched, so typing and dragging stay smooth). */
/** Asks the server for the first page that matches the current filters, then redraws the grid. */
export async function updateGrid({ animate = false } = {}) {
  await loadCatalogue();
  paintGrid({ animate });
}

/** Draws whatever page is in state now (no fetching). */
let paintToken = 0;
function paintGrid({ animate = false } = {}) {
  const list = state.page;
  const box = $('#gbox');
  if (!box) return;
  const token = (paintToken += 1); // a newer paint cancels the rest of an older one
  $('#cnt').textContent = countText(state.total);
  if (!list.length) {
    box.innerHTML = emptyHTML();
    $('#more').innerHTML = moreBarHTML();
    return;
  }
  // Building all 24 cards in one task costs a frame while the visitor is typing in the search box. The first
  // screenful goes in immediately and the rest follows a chunk per frame, so no single frame carries the whole
  // rebuild. The index is the card's position in the list, which is what drives the staggered entrance.
  const CHUNK = 4;
  const cheapest = state.facets?.priceMin ?? Math.min(...list.map((l) => l.price));
  const ctx = { cheapest, many: state.total > 1 };
  const first = list.slice(0, CHUNK).map((l, i) => cardHTML(l, i, ctx)).join('');
  let at = CHUNK;
  const step = () => {
    if (token !== paintToken) return;
    if (at >= list.length) {
      $('#more').innerHTML = moreBarHTML();
      if (animate && !reducedMotion()) {
        box.classList.remove('pg');
        void box.offsetWidth; // restart the entrance animation
        box.classList.add('pg');
        setTimeout(() => box.classList.remove('pg'), 1500);
      }
      return;
    }
    box.insertAdjacentHTML('beforeend', list.slice(at, at + CHUNK).map((l, k) => cardHTML(l, at + k, ctx)).join(''));
    at += CHUNK;
    requestAnimationFrame(step);
  };
  // The first chunk goes in with the fetch's own task on purpose: deferring it to the next frame was measured and
  // made the worst frame larger (57-68 ms against 41-49 ms), because the old grid then had to be torn down on the
  // same frame that built the new one. Chunking the rest is what helped, so that is what stays.
  box.innerHTML = first;
  step();
}

function pills(items, current, action, dataKey) {
  return items
    .map(([value, label]) => {
      const on = current === value;
      return `<button type="button" class="${on ? 'on' : ''}" data-action="${action}" data-${dataKey}="${esc(value)}" aria-pressed="${on}">${esc(label)}</button>`;
    })
    .join('');
}

/** On a phone the panel starts closed, so inside it only Brand is open; a desktop shows every group. */
const phoneLayout = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 860px)').matches;

/** One filter group. Collapsed groups keep the panel short on a phone; the title is still the section name. */
const group = (title, body, open = !phoneLayout()) =>
  `<details class="fgroup"${open ? ' open' : ''}><summary>${title}</summary><div class="fgroup-b">${body}</div></details>`;

function typePillsHTML() {
  const f = state.facets;
  if (!f) return '';
  const present = ['Laptop', 'Desktop', 'Tower'].filter((t) => f.type[t]);
  if (present.length < 2) return '';
  return group('Type', `<div class="pills" id="types">${pills([['', `All types (${f.total})`], ...present.map((t) => [t, `${TYPE_LABELS[t]} (${f.type[t]})`])], state.filters.type, 'filter-type', 'type')}</div>`);
}

function brandPillsHTML() {
  const f = state.facets;
  if (!f) return '';
  const brands = Object.keys(f.brand).sort();
  return pills([['', 'All brands'], ...brands.map((b) => [b, `${b} (${f.brand[b]})`])], state.filters.brand, 'filter-brand', 'brand');
}

/** RAM sizes that are actually in stock: 8GB, 16GB, 32GB... */
function ramPillsHTML() {
  const f = state.facets;
  if (!f) return '';
  const present = RAM_SIZES.filter((gb) => f.ram[gb]);
  if (!present.length) return '';
  return group('Memory (RAM)', `<div class="pills" id="rams">${pills(
    [['', 'All sizes'], ...present.map((gb) => [String(gb), `${sizeLabel(gb)} (${f.ram[gb]})`])],
    state.filters.ram,
    'filter-ram',
    'ram',
  )}</div>`);
}

/** Storage sizes that are actually in stock: 256GB, 512GB, 1TB, 2TB... */
function storagePillsHTML() {
  const f = state.facets;
  if (!f) return '';
  const present = STORAGE_SIZES.filter((gb) => f.storage[gb]);
  if (!present.length) return '';
  return group('Storage', `<div class="pills" id="storages">${pills(
    [['', 'All sizes'], ...present.map((gb) => [String(gb), `${sizeLabel(gb)} (${f.storage[gb]})`])],
    state.filters.storage,
    'filter-storage',
    'storage',
  )}</div>`);
}

/** Intel or AMD, whichever are in stock. */
function cpuPillsHTML() {
  const f = state.facets;
  if (!f) return '';
  const present = ['Intel', 'AMD'].filter((b) => f.cpu[b]);
  if (present.length < 2) return '';
  return group('Processor', `<div class="pills" id="cpus">${pills(
    [['', 'All processors'], ...present.map((b) => [b, `${b} (${f.cpu[b]})`])],
    state.filters.cpu,
    'filter-cpu',
    'cpu',
  )}</div>`);
}

/** How many pill filters are on (shown on the collapsed panel button). */
function activeFilterCount() {
  const f = state.filters;
  return [f.type, f.brand, f.ram, f.storage, f.cpu].filter(Boolean).length;
}

/** Keeps the number on the panel button in sync while the customer clicks the pills. */
function refreshFilterBadge() {
  const label = document.querySelector('.ftog span');
  if (!label) return;
  const n = activeFilterCount();
  label.innerHTML = `${ICONS.filter} Filters${n ? ` <b class="fcnt">${n}</b>` : ''}`;
}

function filtersToggleHTML() {
  const n = activeFilterCount();
  return `<button type="button" class="ftog" data-action="toggle-filters" aria-expanded="${state.filtersOpen ? 'true' : 'false'}" aria-controls="side-body">
    <span>${ICONS.filter} Filters${n ? ` <b class="fcnt">${n}</b>` : ''}</span><span class="chev" aria-hidden="true">${ICONS.next}</span>
  </button>`;
}

export function shopPage() {
  const list = filteredLaptops();
  const s = state.filters.sort;
  return `${heroHTML()}
  <main class="wrap" id="catalogue">
    <div class="sh"><h2>Our devices</h2><p class="mu">Every laptop in stock, with full specs and clear prices. Compare models side by side, or ask Robin to pick for you.</p>
      <div class="synced" id="synced" hidden></div>
      <div class="photopack" id="photopack" hidden></div>
    </div>
    <div class="qbar">
      <input id="qtop" type="search" placeholder="Search model, processor or RAM" value="${esc(state.filters.q)}" data-input="qtop" autocomplete="off" aria-label="Search devices">
      <button type="button" class="qclear" data-action="clear-search" aria-label="Clear search">${ICONS.close}</button>
    </div>
    <div class="shopw">
      <aside class="side${state.filtersOpen ? '' : ' closed'}" aria-label="Filters">
        ${filtersToggleHTML()}
        <div class="side-body" id="side-body">
          <h4><label for="search">Search</label></h4>
          <input id="search" type="search" placeholder="Model, processor, RAM…" value="${esc(state.filters.q)}" data-input="search" autocomplete="off">
          <h4><label for="sort">Sort by</label></h4>
          <select id="sort" data-change="sort">
            <option value="">Featured</option>
            <option value="asc" ${s === 'asc' ? 'selected' : ''}>Price: low to high</option>
            <option value="desc" ${s === 'desc' ? 'selected' : ''}>Price: high to low</option>
          </select>
          ${typePillsHTML()}
          ${group('Brand', `<div class="pills" id="brands">${brandPillsHTML()}</div>`, true)}
          ${ramPillsHTML()}
          ${storagePillsHTML()}
          ${cpuPillsHTML()}
          ${group('Price range', priceSliderHTML())}
          <button type="button" class="rs" data-action="reset-filters">Reset filters</button>
        </div>
      </aside>
      <section aria-label="Devices">
        <p class="cnt" id="cnt" role="status">${countText(state.total)}</p>
        <div class="grid" id="gbox">${list.length ? cardsHTML(list) : emptyHTML()}</div>
        <div class="morebar" id="more">${moreBarHTML()}</div>
      </section>
    </div>
    ${visitHTML()}
    <section class="nova">
      <div class="orb" aria-hidden="true">${ROBOT}</div>
      <div><h3>Not sure which one to pick?</h3><p>Robin, our AI expert, will ask about your budget and needs, then recommend the best match from our stock.</p></div>
      <button type="button" class="btn" data-action="open-chat">Chat with Robin</button>
    </section>
  </main>`;
}

function syncPills(containerId, attr, value) {
  for (const pill of $$(`#${containerId} button`)) {
    const on = pill.dataset[attr] === value;
    pill.classList.toggle('on', on);
    pill.setAttribute('aria-pressed', String(on));
  }
}

export function registerShopHandlers() {
  /** The visible search bar and the filter panel's own field are one value: typing in either fills the other. */
  const setSearch = (value) => {
    state.filters.q = value;
    for (const id of ['qtop', 'search']) {
      const field = $(`#${id}`);
      if (field && field.value !== value) field.value = value;
    }
    updateGrid();
  };

  onInput('qtop', debounce((el) => setSearch(el.value), 120));
  onInput('search', debounce((el) => setSearch(el.value), 120));
  onClick('clear-search', () => {
    setSearch('');
    $('#qtop')?.focus();
  });

  onInput('price', (el) => {
    applySliderInput(el);
    updateGrid();
  });

  onChange('sort', (el) => {
    state.filters.sort = el.value;
    updateGrid({ animate: true });
  });

  onClick('filter-type', (el) => {
    state.filters.type = el.dataset.type;
    syncPills('types', 'type', state.filters.type);
    refreshFilterBadge();
    updateGrid({ animate: true });
  });

  onClick('filter-brand', (el) => {
    state.filters.brand = el.dataset.brand;
    syncPills('brands', 'brand', state.filters.brand);
    refreshFilterBadge();
    updateGrid({ animate: true });
  });

  onClick('filter-ram', (el) => {
    state.filters.ram = el.dataset.ram;
    syncPills('rams', 'ram', state.filters.ram);
    refreshFilterBadge();
    updateGrid({ animate: true });
  });

  onClick('filter-storage', (el) => {
    state.filters.storage = el.dataset.storage;
    syncPills('storages', 'storage', state.filters.storage);
    refreshFilterBadge();
    updateGrid({ animate: true });
  });

  onClick('filter-cpu', (el) => {
    state.filters.cpu = el.dataset.cpu;
    syncPills('cpus', 'cpu', state.filters.cpu);
    refreshFilterBadge();
    updateGrid({ animate: true });
  });

  /** The filter panel opens and closes (the choice is remembered while the page is open). */
  onClick('toggle-filters', (el) => {
    state.filtersOpen = !state.filtersOpen;
    el.closest('.side')?.classList.toggle('closed', !state.filtersOpen);
    el.setAttribute('aria-expanded', String(state.filtersOpen));
  });

  onClick('show-more', async (el) => {
    // a second tap while the next page is still loading used to append the same rows twice
    if (el.dataset.busy === '1') return;
    el.dataset.busy = '1';
    el.setAttribute('aria-disabled', 'true');
    const before = state.page.length;
    await loadCatalogue({ append: true });
    const added = state.page.slice(before);
    if (added.length) $('#gbox').insertAdjacentHTML('beforeend', cardsHTML(added).replaceAll(/--i:\d+/g, '--i:0'));
    $('#more').innerHTML = moreBarHTML();
    $('#cnt').textContent = countText(state.total);
  });

  onClick('reset-filters', async () => {
    state.filters = EMPTY_FILTERS();
    await loadCatalogue();
    hooks.renderPage({ animate: false });
  });

  onClick('scroll-shop', () => {
    $('#catalogue')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' });
  });
}
