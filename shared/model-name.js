/**
 * The name a card shows under the photo: the bare model name, with the specs stripped out.
 *
 * The catalogue's `model` string is the full configuration name - "Latitude 5480 Intel Core I5-6440HQ
 * 14 Inch FHD" - because that is what tells two configurations apart in the admin and in search. The card
 * already shows the CPU, memory, storage and display in their own tiles, so the title repeats them and
 * wraps over several lines. Here the specs are removed from the title using the device's own fields (never
 * by cutting at a fixed word), which keeps the brand's model name and nothing else.
 *
 * `model` itself is untouched: the detail page, the search and the Excel import keep using it.
 */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SPEC_WORDS = /\b(ram|storage|ssd|hdd|nvme|emmc|inch|in\.)\b/gi;

export function modelName(l) {
  const full = String(l?.model ?? '').trim();
  if (!full) return full;
  let s = ` ${full} `;

  // remove each spec exactly as the device states it, case-insensitively
  for (const field of [l.cpu, l.gpu, l.screen, l.ram, l.storage]) {
    const value = String(field ?? '').trim();
    if (!value) continue;
    // word-bounded, or a bare "8GB" would eat the tail of "128GB" and leave "12" in the title
    s = s.replace(new RegExp(`\\s*(?<![\\w])${escapeRe(value)}(?![\\w])\\s*`, 'gi'), ' ');
    // the same value without its type suffix ("16GB DDR4 3200 MHz" -> "16GB", "512GB SSD" -> "512GB")
    const bare = value.split(/\s+/)[0];
    // The bare token is only stripped when it stands alone: "16GB DDR4" -> "16GB" is removed, but the "16" inside
    // "Victus 16-d0000" is not, because that would leave "Victus -d0000" on the card. Hyphen and word characters
    // both count as part of a token here, so a model series is never eaten by a screen size.
    if (bare && bare !== value && /\d/.test(bare)) s = s.replace(new RegExp(`\\s*(?<![\\w-])${escapeRe(bare)}(?![\\w-])\\s*`, 'gi'), ' ');
  }

  s = s.replace(SPEC_WORDS, ' ');
  s = s.replace(/\b\d+(\.\d+)?\s*(gb|tb)\b/gi, ' ');        // any leftover capacity
  s = s.replace(/\b\d+(\.\d+)?\s*["”]?\s*(inch|in)\b/gi, ' '); // any leftover screen size
  // screen vocabulary and GPU families, which the tiles already carry
  s = s.replace(/\b(full\s*hd|fhd|qhd|uhd|wuxga|wxga|4k|2k|hd\+?|touch|ips|oled|retina|anti-?glare)\b/gi, ' ');
  s = s.replace(/\b(nvidia|geforce|quadro|rtx|gtx|radeon(\s+pro)?|iris(\s+xe)?|uhd\s+graphics|graphics|max-?q)\b/gi, ' ');
  s = s.replace(/\b\d+\s*gb\b/gi, ' ');
  // GPU model numbers the family words leave behind: "AMD R7 M465", "AMD 560X", "930MX", "RTX 3050"
  // a GPU model number, but never the tail of a model series: "16-r0000" must not lose its "r0000"
  s = s.replace(/(?<![-\w])(R|RX|RTX|GTX|MX)\s?\d{3,4}\b/gi, ' ');
  s = s.replace(/\bR\d\s?M\s?\d{3,4}X?\b/gi, ' ');   // "R7 M465", "R7 M365X"
  s = s.replace(/\bM\d{3}X?\b/gi, ' ');              // a bare "M465"
  s = s.replace(/\b\d{3,4}\s?MX\b/gi, ' ');
  s = s.replace(/\b\d{3,4}X\b/gi, ' ');
  s = s.replace(/\bVega\s?\d+\b/gi, ' ');
  s = s.replace(/\bAMD\b/gi, ' ');
  // The GPU's own words when they are what the name ends on: "Blade 15 4070", "Quadro P520" -> "P520",
  // "Quadro M1000M" -> "M1000M", "RTX 4000 Ada". A token only goes if this device's gpu field uses it and it
  // carries a digit or is a GPU-only word, so a model word is never eaten. The gpu tile keeps the full string.
  const GPU_ONLY = /^(ada|blackwell|ti|super|wx|quadro|firepro|pro|max-q)$/i;
  const GEN_NUM = /^(10|16|20|30|40|50)\d0$/;
  if (String(l?.gpu ?? '').trim()) {
    const gpuWords = new Set(String(l.gpu).toUpperCase().match(/[A-Z0-9][A-Z0-9-]*/g) || []);
    for (let i = 0; i < 4; i += 1) {
      const parts = s.trim().split(/\s+/);
      const last = parts[parts.length - 1] ?? '';
      if (parts.length < 2 || !last) break;
      const inGpu = gpuWords.has(last.toUpperCase());
      const genOk = GEN_NUM.test(last) && parts.length >= 3;
      if (!(inGpu && (/\d/.test(last) || GPU_ONLY.test(last))) && !genOk) break;
      s = parts.slice(0, -1).join(' ');
    }
  }
  // Last fragments the field matching misses because the sheet words them differently: an integrated GPU
  // ("Radeon 740M" written as "740M", "Radeon RX", "RTX 4060", a refresh rate) or a stranded "Intel".
  // Only on names of three words or more, so a bare model number like "Latitude 5410" is never touched.
  for (let i = 0; i < 3; i += 1) {
    const parts = s.trim().split(/\s+/);
    const last = parts[parts.length - 1] ?? '';
    if (parts.length < 3 || !last) break;
    if (!/^(intel|amd|nvidia|rx|(10|16|20|30|40|50)\d0|\d{2,4}g|\d{3,4}[a-z]{1,2}|\d{3,4}hz)$/i.test(last)) break;
    s = parts.slice(0, -1).join(' ');
  }
  s = s.replace(/\s+\.\d+\s*$/, '');
  s = s.replace(/\(\s*\)/g, ' ').replace(/\[\s*\]/g, ' ');
  s = s.replace(/\s{2,}/g, ' ').trim();
  s = s.replace(/[\-–—,·|/]+\s*$/, '').trim();
  s = s.replace(/[\-–—,·|/]+\s*$/, '').trim();
  // safety net for the few configurations whose spec text does not match its own field exactly:
  // a model name never begins at a CPU or GPU family word
  const cut = s.search(/\b(intel\s+core|core\s+ultra|celeron|pentium|athlon|ryzen|xeon|snapdragon|nvidia|geforce|rtx|gtx|radeon|iris|apple\s+m\d)\b/i);
  if (cut > 0) s = s.slice(0, cut).trim().replace(/[\-–—,·|/]+\s*$/, '').trim();
  return s || full;
}
