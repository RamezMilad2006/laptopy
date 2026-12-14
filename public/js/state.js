/** Single source of truth for the page. Views read from it; handlers change it and re-render. */
export const state = {
  config: null, // { store, googleClientId, devAuth, aiEnabled }
  laptops: [], // the whole catalogue, loaded only for the device page, compare and admin
  page: [], // the cards the catalogue is showing right now (one page from the server)
  total: 0, // how many devices match the current filters
  facets: null, // per-brand / type / RAM / storage / CPU counts for the filter pills
  device: null, // the one device the device page shows, fetched by id
  nearby: [], // the same brand's page of devices, used for variants and "you may also like"
  pageOffset: 0,
  fullLoaded: false,
  user: null, // { email, name, picture, isAdmin } | null
  tab: 'shop', // 'shop' | 'compare' | 'admin' | 'laptop'
  laptopId: null, // which laptop the detail page shows
  filters: { q: '', type: '', brand: '', ram: '', storage: '', cpu: '', sort: '', min: null, max: null },
  // open on a desktop, closed on a phone (the panel would push the devices off the screen);
  // the customer's own choice is kept for the rest of the visit
  filtersOpen: !(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 860px)').matches),
  shown: 24, // how many cards the catalogue shows ("Show more" adds 24)
  invQ: '', // admin inventory filter
  invShown: 40,
  compare: [], // laptop ids, in selection order
  verdict: null, // { text, mode } | null
  editingId: null,
  import: null, // Excel import in progress: { name, buffer, replace, report, done }
};

export const MAX_COMPARE = 4;
export const isAdmin = () => Boolean(state.user?.isAdmin);
export const visibleLaptops = () => state.laptops.filter((l) => l.inStock !== false);
export const byId = (id) => state.laptops.find((l) => l.id === id);
/** Looks in every list the app keeps: the catalogue page, the loaded device, its brand page, the full list. */
export const findLaptop = (id) =>
  state.device?.id === id ? state.device : (state.nearby ?? []).find((l) => l.id === id) ?? state.page.find((l) => l.id === id) ?? state.laptops.find((l) => l.id === id);
export const nearby = () => state.nearby ?? [];
export const store = () => state.config.store;
