/**
 * The offline copy of the catalogue, and the "did anything change?" check that keeps it honest.
 *
 * The whole catalogue is 17.5 KB gzipped, so the app keeps one snapshot of it in Cache Storage. On open it renders
 * from that snapshot first (so an offline start is instant and complete), then asks the server for a version
 * fingerprint. If the version moved it fetches the list and swaps it in without a reload; if the network is down it
 * keeps the snapshot and says so. Nothing here caches the Robin API or the HTML.
 */
const CACHE = 'laptopy-catalogue';
const KEY = '/__catalogue/snapshot.json';
const FOREGROUND_MS = 5 * 60 * 1000;

let version = '';
let syncedAt = 0;
let offline = false;
let lastCheck = 0;
// the store details that are stored alongside the catalogue, so a change to them can be noticed on its own
let snapshotConfig = null;

export const catalogueState = () => ({ version, syncedAt, offline });

async function cacheOpen() {
  try { return await caches.open(CACHE); } catch { return null; }
}

export async function readSnapshot() {
  const cache = await cacheOpen();
  if (!cache) return null;
  const hit = await cache.match(KEY);
  if (!hit) return null;
  try {
    const snap = await hit.json();
    if (!Array.isArray(snap.items) || !snap.items.length) return null;
    version = snap.version || '';
    syncedAt = snap.syncedAt || 0;
    snapshotConfig = snap.config || null;
    // the UI paints the last-synced line from this state, and it may have painted before the snapshot was read
    document.dispatchEvent(new Event('catalogue-state'));
    return snap;
  } catch { return null; }
}

async function writeSnapshot(items, v, config) {
  const cache = await cacheOpen();
  syncedAt = Date.now();
  version = v || '';
  snapshotConfig = config ?? null;
  if (!cache) return;
  const body = JSON.stringify({ version, syncedAt, items, config: config ?? null });
  await cache.put(KEY, new Response(body, { headers: { 'content-type': 'application/json' } }));
  document.dispatchEvent(new Event('catalogue-state'));
}

async function fetchConfig() {
  const res = await fetch('/api/config', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`config ${res.status}`);
  return res.json();
}

/** Stores a new config over the catalogue rows already in the snapshot, without waiting for the catalogue to move. */
async function writeConfigOnly(config) {
  const cache = await cacheOpen();
  const hit = cache ? await cache.match(KEY) : null;
  const snap = hit ? await hit.json() : null;
  if (!Array.isArray(snap?.items) || !snap.items.length) return false;
  await writeSnapshot(snap.items, version, config);
  return true;
}

async function fetchVersion() {
  const res = await fetch('/api/laptops/version', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`version ${res.status}`);
  return (await res.json()).version;
}

/**
 * Ask the server whether the catalogue moved. `onUpdate(items)` is called only when it really did, and only after
 * the new list is stored, so the caller can decide whether a re-render is safe.
 */
export async function syncCatalogue({ onUpdate, onConfigChange, force = false } = {}) {
  if (!force && Date.now() - lastCheck < 20000) return false;
  lastCheck = Date.now();
  try {
    const remote = await fetchVersion();
    offline = false;
    if (remote && remote === version) {
      // The catalogue did not move, but the store details might have: a changed phone number, address or opening
      // hours is exactly what an installed app would otherwise keep painting from its offline copy for ever, because
      // nothing else ever rewrites the snapshot. Compare the config on every check and store it when it differs.
      try {
        const cfg = await fetchConfig();
        if (JSON.stringify(cfg?.store ?? null) !== JSON.stringify(snapshotConfig?.store ?? null)) {
          if (await writeConfigOnly(cfg)) onConfigChange?.(cfg);
        }
      } catch { /* the version check already succeeded; a config hiccup must not mark the app offline */ }
      return false;
    }
    const [res, cfgRes] = await Promise.all([
      fetch('/api/laptops', { cache: 'no-store', signal: AbortSignal.timeout(15000) }),
      fetch('/api/config', { cache: 'no-store', signal: AbortSignal.timeout(15000) }).catch(() => null),
    ]);
    if (!res.ok) throw new Error(`list ${res.status}`);
    const { laptops } = await res.json();
    if (!Array.isArray(laptops) || !laptops.length) return false;
    let config = null;
    if (cfgRes?.ok) { try { config = await cfgRes.json(); } catch { config = null; } }
    const configMoved = JSON.stringify(config?.store ?? null) !== JSON.stringify(snapshotConfig?.store ?? null);
    await writeSnapshot(laptops, remote, config);
    onUpdate?.(laptops);
    // a catalogue move carries the config with it; if the store details moved too, the header and footer have to be
    // repainted even though the grid re-render alone would not touch them
    if (configMoved && config) onConfigChange?.(config);
    return true;
  } catch (err) {
    offline = true;
    return false;
  }
}

/** Back in the foreground: check again, but not more often than every five minutes. */
export function watchForeground(onCheck) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastCheck < FOREGROUND_MS) return;
    onCheck();
  });
}

// ---------------------------------------------------------------- offline queries
const num = (s) => {
  const m = String(s ?? '').match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
};
const storageGb = (s) => {
  const n = num(s);
  if (n == null) return null;
  return /tb/i.test(String(s)) ? n * 1024 : n;
};
const vendor = (cpu) => (/amd|ryzen|athlon/i.test(cpu || '') ? 'AMD' : /intel|core|xeon|celeron|pentium|ultra/i.test(cpu || '') ? 'Intel' : '');

/** The same filters the server applies, run over the snapshot when there is no network. */
export function localPage(items, filters = {}, limit = 24, offset = 0) {
  const q = String(filters.q ?? '').trim().toLowerCase();
  const hay = (l) => [l.brand, l.model, l.cpu, l.ram, l.storage, l.gpu, l.type].filter(Boolean).join(' ').toLowerCase();
  const rows = items.filter((l) => {
    if (l.inStock === false) return false;
    if (q && !hay(l).includes(q)) return false;
    if (filters.type && (l.type || 'Laptop') !== filters.type) return false;
    if (filters.brand && l.brand !== filters.brand) return false;
    if (filters.ram && num(l.ram) !== Number(filters.ram)) return false;
    if (filters.storage && storageGb(l.storage) !== Number(filters.storage)) return false;
    if (filters.cpu && vendor(l.cpu) !== filters.cpu) return false;
    if (filters.min != null && filters.min !== '' && Number(l.price) < Number(filters.min)) return false;
    if (filters.max != null && filters.max !== '' && Number(l.price) > Number(filters.max)) return false;
    return true;
  });
  if (filters.sort === 'asc') rows.sort((a, b) => a.price - b.price);
  if (filters.sort === 'desc') rows.sort((a, b) => b.price - a.price);
  // same shape as the server's facets: { brand, type, ram, storage, cpu, total, priceMin, priceMax }
  const facets = { brand: {}, type: {}, ram: {}, storage: {}, cpu: {}, total: rows.length, priceMin: 0, priceMax: 0 };
  for (const l of rows) {
    if (l.brand) facets.brand[l.brand] = (facets.brand[l.brand] ?? 0) + 1;
    const r = num(l.ram); if (r != null) facets.ram[r] = (facets.ram[r] ?? 0) + 1;
    const st = storageGb(l.storage); if (st != null) facets.storage[st] = (facets.storage[st] ?? 0) + 1;
    const v = vendor(l.cpu); if (v) facets.cpu[v] = (facets.cpu[v] ?? 0) + 1;
    const t = l.type || 'Laptop'; facets.type[t] = (facets.type[t] ?? 0) + 1;
    const price = Number(l.price) || 0;
    if (price && (!facets.priceMin || price < facets.priceMin)) facets.priceMin = price;
    if (price > facets.priceMax) facets.priceMax = price;
  }
  return { items: rows.slice(offset, offset + limit), total: rows.length, facets, limit, offset };
}
