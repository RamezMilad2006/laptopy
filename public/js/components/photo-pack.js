/**
 * The one explicit, cancellable, resumable photo download.
 *
 * The catalogue itself is tiny (about 18 KB gzipped) and always precached, so the app installs, opens offline and
 * browses every device with placeholders before this is ever touched. The photos are the only big thing, so they
 * are downloaded only when the visitor taps, after the real size is on screen, and never on a metered or slow
 * connection without that tap. It skips whatever is already stored, so tapping again resumes.
 */
const CACHE = 'laptopy-photos';
const DIR = '/photos-small/';

let manifest = null;
let running = false;
let abort = null;

const cacheOpen = () => caches.open(CACHE);

export async function packInfo() {
  if (!manifest) {
    try { manifest = await (await fetch(`${DIR}manifest.json`, { cache: 'no-cache' })).json(); } catch { manifest = null; }
  }
  if (!manifest) return null;
  let stored = 0;
  try {
    const cache = await cacheOpen();
    stored = (await cache.keys()).length;
  } catch { /* no cache support: report nothing stored */ }
  return { total: manifest.count, bytes: manifest.bytes, stored: Math.min(stored, manifest.count), files: manifest.files };
}

const human = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);

export async function startPhotoPack(onProgress) {
  if (running) return;
  const info = await packInfo();
  if (!info) return;
  running = true;
  abort = new AbortController();
  const cache = await cacheOpen();
  let done = info.stored;
  onProgress?.({ done, total: info.total, state: 'running' });
  for (const file of info.files) {
    if (abort.signal.aborted) break;
    const url = DIR + file;
    const hit = await cache.match(url);
    if (hit) continue;
    try {
      const res = await fetch(url, { signal: abort.signal });
      if (res.ok) { await cache.put(url, res.clone()); done += 1; onProgress?.({ done, total: info.total, state: 'running' }); }
    } catch { if (abort.signal.aborted) break; /* one bad photo must not stop the pack */ }
  }
  running = false;
  onProgress?.({ done, total: info.total, state: abort.signal.aborted ? 'cancelled' : 'done' });
  abort = null;
}

export function stopPhotoPack() { abort?.abort(); }

/** Mounts the small line in the catalogue header: real size, tap to start, progress, cancel. */
export async function mountPhotoPack(el) {
  if (!el) return;
  const info = await packInfo();
  if (!info) { el.hidden = true; return; }
  const connection = navigator.connection;
  const metered = connection?.saveData === true || /2g|slow-2g|3g/.test(connection?.effectiveType ?? '');
  const paint = ({ done = info.stored, total = info.total, state = 'idle' } = {}) => {
    el.hidden = false;
    if (done >= total && total > 0) { el.innerHTML = `<span class="pp-ok">Device photos ready offline · ${human(info.bytes)}</span>`; return; }
    if (state === 'running') {
      const pct = Math.round((done / total) * 100);
      el.innerHTML = `<span class="pp-bar"><i style="width:${pct}%"></i></span><span class="pp-t">${done} / ${total}</span><button type="button" class="pp-x" data-photo-pack="stop">Cancel</button>`;
      return;
    }
    el.innerHTML = `<button type="button" class="pp-b" data-photo-pack="start">Save device photos for offline · ${human(info.bytes)}</button>${metered ? '<span class="pp-w">mobile data</span>' : ''}`;
  };
  el.addEventListener('click', (e) => {
    const action = e.target.closest('[data-photo-pack]')?.dataset.photoPack;
    if (action === 'start') { paint({ state: 'running' }); startPhotoPack(paint); }
    if (action === 'stop') { stopPhotoPack(); paint({ state: 'cancelled' }); }
  });
  paint();
}
