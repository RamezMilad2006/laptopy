import { api } from './api.js';
import { isAdmin, state, visibleLaptops } from './state.js';

export const PAGE_SIZE = 24;

/**
 * Loads one page of the catalogue for the shop grid. The server filters, searches and sorts, and returns the
 * total plus the facet counts, so the phone never downloads the whole 918-row catalogue.
 */
export async function loadCatalogue({ append = false } = {}) {
  const offset = append ? state.page.length : 0;
  const page = await api.laptopsPage({ limit: PAGE_SIZE, offset, filters: state.filters });
  state.page = append ? [...state.page, ...page.items] : page.items;
  state.total = page.total;
  state.facets = page.facets;
  state.pageOffset = offset;
  return page;
}

/** The whole catalogue, for the device page, compare and the admin inventory. Loaded once, on demand. */
export async function ensureFull({ force = false } = {}) {
  if (state.fullLoaded && !force) return state.laptops;
  const { laptops } = await api.laptops({ all: isAdmin() });
  state.laptops = laptops;
  state.fullLoaded = true;
  const visible = new Set(visibleLaptops().map((l) => l.id));
  state.compare = state.compare.filter((id) => visible.has(id));
  state.verdict = null;
  return state.laptops;
}

/**
 * One device for the device page: the device itself plus one page of its brand (for the other versions of
 * the same model and the "you may also like" row). No full-catalogue download.
 */
export async function loadDevice(id) {
  const { laptop } = await api.laptop(id);
  state.device = laptop;
  state.laptops = [laptop];
  state.nearby = [];
  try {
    const brandPage = await api.laptopsPage({ limit: 24, offset: 0, filters: { brand: laptop.brand } });
    state.nearby = brandPage.items;
  } catch { /* the variants row is a bonus: the device page still renders without it */ }
  return laptop;
}

/** Compare needs the selected devices only, so each missing one is fetched by id (at most four). */
export async function loadCompare() {
  const missing = state.compare.filter((id) => !state.laptops.some((l) => l.id === id));
  const loaded = await Promise.all(missing.map(async (id) => {
    try { return (await api.laptop(id)).laptop; } catch { return null; }
  }));
  state.laptops = [...state.laptops, ...loaded.filter(Boolean)];
  return state.laptops;
}

/** After a sign-in / sign-out or an admin edit: both views are stale. */
export async function reloadLaptops() {
  state.fullLoaded = false;
  await ensureFull();
  await loadCatalogue();
}
