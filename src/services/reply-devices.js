/**
 * Which catalogue devices a Robin answer is talking about, so the chat can show them as cards.
 *
 * The model does not choose the cards. It writes the same answer it always wrote, and the server matches the names
 * in that answer against the catalogue rows it already holds. Every id therefore comes from our own row, which
 * means a device the model invents cannot produce a card, and a card can never point at something we do not sell.
 */
import { modelName } from '../../shared/model-name.js';

const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whole-word match, so "5480" never matches inside "54800" and "Dell Latitude 5480" never matches "5481". */
function names(text, needle) {
  if (!needle) return -1;
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(needle).replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu');
  const m = re.exec(text);
  return m ? m.index : -1;
}

/**
 * @param text     Robin's finished answer
 * @param primary  the rows the model was given for this question (matched first)
 * @param rest     the rest of the catalogue (matched only when the answer names something from an earlier turn)
 * @returns the matched catalogue rows, in the order the answer names them, at most `limit`
 */
export function devicesInReply(text, primary, rest = [], { limit = 5 } = {}) {
  const body = norm(text);
  if (!body) return [];
  const hits = [];
  const seen = new Set();
  for (const row of [...primary, ...rest]) {
    if (!row?.id || seen.has(row.id)) continue;
    // The catalogue's model field is the whole configuration ("Latitude 5480 Intel Core I5-6440HQ 14 Inch FHD")
    // while a reply names the device the way a person does ("Dell Latitude 5480"). Try the longest form first, then
    // the display name the site's cards use, then the bare model on its own.
    const short = modelName(row);
    const candidates = [
      norm(`${row.brand ?? ''} ${row.model ?? ''}`),
      norm(`${row.brand ?? ''} ${short}`),
      norm(row.model ?? ''),
      norm(short),
    ].filter(Boolean);
    let at = -1;
    for (const needle of candidates) { at = names(body, needle); if (at >= 0) break; }
    if (at < 0) continue;
    seen.add(row.id);
    hits.push({ row, at });
  }
  hits.sort((a, b) => a.at - b.at);

  // One card per model: a model sold in several configurations shows the one whose price the answer quotes, or the
  // cheapest of them when it quotes none. This is the same rule the site has always used for its suggestion chips.
  const byModel = new Map();
  for (const hit of hits) {
    // group by the name a person reads, not by the full configuration string: the same model sold in two
    // configurations must not produce two cards
    const key = `${hit.row.brand}|${modelName(hit.row)}|${hit.row.type ?? ''}`;
    if (!byModel.has(key)) byModel.set(key, []);
    byModel.get(key).push(hit);
  }
  const picked = [];
  for (const group of byModel.values()) {
    const quotesPrice = group.find((h) => {
      const p = Number(h.row.price) || 0;
      return p > 0 && (body.includes(String(p)) || body.includes(p.toLocaleString('en-US')));
    });
    const chosen = quotesPrice ?? [...group].sort((a, b) => (Number(a.row.price) || 0) - (Number(b.row.price) || 0))[0];
    picked.push(chosen);
  }
  picked.sort((a, b) => a.at - b.at);
  return picked.slice(0, limit).map((h) => h.row);
}
