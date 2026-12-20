import { ICONS } from '../icons.js';
import { esc, money, orderMessage, waLink, $$ } from '../utils.js';
import { state, store } from '../state.js';
import { laptopVisual } from './laptopArt.js';
import { modelName } from '/shared/model-name.js';
import { CONDITION, WARRANTY_SHORT } from '../store-facts.js';

const DETAIL_ROWS = [
  ['cpu', 'Processor'], ['ram', 'Memory'], ['storage', 'Storage'], ['screen', 'Display'], ['gpu', 'Graphics'],
  ['battery', 'Battery'], ['weight', 'Weight'], ['os', 'Operating system'], ['color', 'Color'], ['warranty', 'Warranty'],
];

/** The four spec tiles: laptops show their display, desktops (no screen) show graphics or the device type instead. */
const keySpecs = (l) => [
  ['cpu', 'Processor'], ['ram', 'Memory'], ['storage', 'Storage'],
  l.screen ? ['screen', 'Display'] : l.gpu ? ['gpu', 'Graphics'] : ['type', 'Type'],
];

const compareLabel = (on) => (on ? `${ICONS.check} Added` : `${ICONS.plus} Compare`);

/**
 * A spec value whose last word never breaks across two lines. Without this the browser fills the line
 * greedily and splits a model number at its hyphen ("i5-" / "6440HQ", "(1920x1" / "080)"), which reads
 * as broken data in a card this narrow.
 */
const specValue = (v) => {
  const text = String(v ?? '');
  const cut = text.lastIndexOf(' ');
  if (cut < 0) return `<span class="nw">${esc(text)}</span>`;
  return `${esc(text.slice(0, cut))} <span class="nw">${esc(text.slice(cut + 1))}</span>`;
};

/** "+ Compare" toggle. `cls` lets other places (chat) reuse it with a smaller look. */
export function compareButtonHTML(id, cls = 'cmpb') {
  const on = state.compare.includes(id);
  return `<button type="button" class="${cls} ${on ? 'on' : ''}" data-action="toggle-compare" data-id="${esc(id)}" aria-pressed="${on}">${compareLabel(on)}</button>`;
}

/** Keeps every compare button for one laptop in sync (cards, chat suggestions, ...). */
export function syncCompareButtons(id) {
  const on = state.compare.includes(id);
  for (const btn of $$(`[data-action="toggle-compare"][data-id="${CSS.escape(id)}"]`)) {
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    if (!btn.classList.contains('rm')) btn.innerHTML = compareLabel(on);
  }
}

export function orderLinkHTML(l, cls = 'wab', label = 'Order on WhatsApp') {
  const s = store();
  return `<a class="${cls}" href="${esc(waLink(s.whatsapp, orderMessage(l, s.currency)))}" target="_blank" rel="noopener">${ICONS.wa} ${label}</a>`;
}

/**
 * "View photos": the Google Images search for this device, shown only when the device has no real photos
 * (the server sends an empty photosUrl when it has some).
 */
export function photosLinkHTML(l, cls = 'photos', label = 'View photos') {
  if (!l.photosUrl) return '';
  return `<a class="${cls}" href="${esc(l.photosUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)} of ${esc(l.brand)} ${esc(l.model)} (opens in a new tab)">${ICONS.photo} ${label}</a>`;
}

export function cardHTML(l, index, { cheapest, many }) {
  const cur = store().currency;
  const tag = many && l.price === cheapest ? '<span class="tag">Best price</span>' : '';
  const kind = l.type && l.type !== 'Laptop' ? `<span class="typ">${esc(l.type)}</span>` : '';
  const details = DETAIL_ROWS.filter(([key]) => l[key]).map(([key, label]) => `<b>${label}</b><span>${esc(l[key])}</span>`).join('');
  return `<article class="card" style="--i:${index}">
    <div class="pic${kind && tag ? ' both' : ''}">${laptopVisual(l)}<span class="br">${esc(l.brand)}</span>${kind}${tag}<span class="cond">${esc(CONDITION)}</span></div>
    <h3 class="nm"><a class="card-link" href="#laptop/${encodeURIComponent(l.id)}" aria-label="${esc(l.brand)} ${esc(l.model)}: full details">${esc(modelName(l))}</a></h3>
    ${l.notes ? `<p class="mu">${esc(l.notes)}</p>` : '<p class="mu">&nbsp;</p>'}
    <div class="k4">${keySpecs(l).map(([k, label]) => `<div class="${k === 'screen' ? 'disp' : k === 'cpu' ? 'cpu' : ''}"><span>${label}</span>${specValue(l[k])}</div>`).join('')}</div>
    <details><summary>Quick specs</summary><div class="sp">${details}</div></details>
    ${l.photosUrl ? `<div class="photosrow">${photosLinkHTML(l, 'photos')}</div>` : ''}
    <div class="foot"><div class="pr"><div class="price">${money(l.price, cur)}</div><span class="wrn">${esc(WARRANTY_SHORT)}</span></div>${compareButtonHTML(l.id)}</div>
    <div class="cl2 one">${orderLinkHTML(l, 'wab', 'Order')}</div>
    <p class="more" aria-hidden="true">View details ${ICONS.next}</p>
  </article>`;
}
