import { num, toGB } from '../../shared/specs.js';

/**
 * Reading what a customer asks for, out of plain Arabic or English text:
 * a price range ("بين 20 و 30 ألف", "under 25,000", "من 15000 ل 25000"), a RAM or storage
 * size, an Intel/AMD preference, a brand, or a device name. Pure functions, no dependencies.
 *
 * The numbers come from the message only - nothing here invents a budget or a spec.
 */

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** "٣٠٠٠٠" -> "30000" (people type Arabic-Indic digits too). */
export const normalizeDigits = (text) => String(text ?? '').replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));

const MONEY_WORDS = /جنيه|ج\.?م|egp|le\b|budget|ميزانية|ميزانيتي|سعر|price|cost/i;
const RANGE_WORDS = /between|from|بين|من|ما بين/i;
const UNDER_WORDS = /under|below|less than|up to|cheaper than|maximum|max|budget|أقل من|اقل من|تحت|في حدود|حدود|بحد أقصى|ميزانية|ميزانيتي/i;
const OVER_WORDS = /over|above|more than|at least|starting|أكتر من|اكتر من|أكثر من|اكثر من|فوق|يبدأ من/i;
const AROUND_WORDS = /around|about|approximately|حوالي|تقريبا|تقريباً/i;

const inThousands = (n) => (n > 0 && n < 1000 ? n * 1000 : n);

/** "35,000" -> "35000" (a comma between digits is a thousands separator, not a decimal point). */
const stripThousands = (text) => normalizeDigits(text).replace(/(\d)[,٬](\d{3})(?!\d)/g, '$1$2');

/** Drops the numbers that are specs, not money: "RTX 3050", "32GB", "i7-12850HX", "13.3 inch". */
const stripSpecNumbers = (text) =>
  text
    .replace(/\([^)]*\)/g, ' ')                                  // "(UX3407)", "(S5452)"
    .replace(/\b(ryzen|core|i)\s?\d\s?[- ]\s?\d{4}[a-z]{0,2}\b/gi, ' ') // "Ryzen 7-5800H"
    .replace(/\b[a-z]{1,3}\d{3,5}[a-z]{0,2}\b/gi, ' ')             // "UX3407", "S5452"
    .replace(/\b\d+(?:\.\d+)?\s*(?:ghz|mhz)\b/gi, ' ')          // "3.2GHz"
    .replace(/\b(720p|1080p|1440p|2160p|[2458]k)\b/gi, ' ')        // "4K", "1440p"
    .replace(/\b\d{1,2}(?:st|nd|rd|th)?\s*gen\b/gi, ' ')          // "11th gen"
    .replace(/(rtx|gtx|quadro|radeon|arc|a|p|t)\s?\d{3,4}\b/gi, ' ')
    .replace(/\b\d{1,2}(?:\.\d)?\s*(?:gb|tb|جيجا|تيرا)\b/gi, ' ')
    .replace(/\bi[3579][- ]\d{4,5}[a-z]{0,2}\b/gi, ' ')
    .replace(/\b\d{1,2}(?:\.\d)?\s*(?:inch|بوصة|")/gi, ' ');

/** Prices are in EGP: a question written in dollars/euros cannot be matched against the stock. */
export const foreignCurrency = (text) => /[$€£]|\b(usd|dollars?|eur|euros?|gbp|pounds?)\b/i.test(text);

/** Every number in the text, with "20k" / "20 ألف" read as 20000. */
function numbersIn(text) {
  const found = [];
  for (const m of stripThousands(text).matchAll(/(\d+(?:[.,]\d+)?)\s*(k|ألف|الف|thousand)?/gi)) {
    const raw = Number(m[1].replace(',', '.'));
    if (Number.isFinite(raw)) found.push({ value: m[2] ? raw * 1000 : raw, big: Boolean(m[2]), index: m.index });
  }
  return found;
}

/**
 * The price range in the message.
 * @returns {{min: number, max: number}} 0 means "not given"
 */
export function parsePriceRange(text) {
  // "under $500" or "$300-600" is not an EGP budget: leave it to the advisor to say so
  if (foreignCurrency(text)) return { min: 0, max: 0 };
  const t = stripSpecNumbers(stripThousands(text));
  if (!t.trim()) return { min: 0, max: 0 };

  // two numbers joined by "to / and / - / ل / إلى / و": a range
  const pair = /(\d+(?:[.,]\d+)?)\s*(k|ألف|الف|thousand)?\s*(?:-|–|~|to|and|ل|إلى|الى|و)\s*(\d+(?:[.,]\d+)?)\s*(k|ألف|الف|thousand)?/i.exec(t);
  if (pair) {
    let a = Number(pair[1].replace(',', '.'));
    let b = Number(pair[3].replace(',', '.'));
    const big = Boolean(pair[2] || pair[4]);
    const looksLikeSpecs = a < 1000 && b < 1000 && !big;
    // "8-16GB ram" is a memory range, not a budget: ignore it unless money or "between" is mentioned
    if (!looksLikeSpecs || MONEY_WORDS.test(t) || RANGE_WORDS.test(t)) {
      if (big) {
        a = inThousands(a);
        b = inThousands(b);
      } else if (a < 1000 && b < 1000) {
        a = inThousands(a);
        b = inThousands(b);
      }
      const min = Math.min(a, b);
      const max = Math.max(a, b);
      if (max >= 1000) return { min, max };
    }
  }

  const all = numbersIn(t);
  if (!all.length) return { min: 0, max: 0 };
  const biggest = all.reduce((best, n) => (n.value > best.value ? n : best), all[0]);
  // only a number that can be money counts: "40 ألف" (scaled) or 3000 and above. "16GB ram" is not a budget.
  if (!biggest.big && biggest.value < 3000) return { min: 0, max: 0 };
  const value = biggest.value;
  if (AROUND_WORDS.test(t)) return { min: Math.round(value * 0.85), max: Math.round(value * 1.15) };
  if (UNDER_WORDS.test(t)) return { min: 0, max: value };
  if (OVER_WORDS.test(t)) return { min: value, max: 0 };
  return { min: 0, max: value };
}

const BRANDS = [
  ['HP', /\bhp\b|إتش بي|اتش بي/i],
  ['Dell', /\bdell\b|ديل/i],
  ['Lenovo', /\blenovo\b|لينوفو|thinkpad|ثينك باد/i],
  ['Apple', /\bapple\b|\bmacbook\b|ماك بوك|أبل|ابل/i],
  ['Microsoft', /\bmicrosoft\b|\bsurface\b|سيرفس/i],
  ['Razer', /\brazer\b|ريزر/i],
  ['Dynabook', /\bdynabook\b|دينابوك/i],
  ['ASUS', /\basus\b|أسوس|اسوس/i],
  ['Acer', /\bacer\b|ايسر|أيسر/i],
  ['MSI', /\bmsi\b/i],
];

/** RAM size, storage size, Intel/AMD, a dedicated graphics card, a brand. */
export function parseSpecs(text) {
  const t = normalizeDigits(text).toLowerCase();
  const specs = { ram: 0, storage: 0, cpu: '', gpu: false, brand: '' };

  const ram = /(\d{1,3})\s*(?:gb|جيجا|جيجابايت)\s*(?:ram|رام|ذاكرة|ميموري|memory)/.exec(t)
    ?? /(?:ram|رام|ذاكرة|ميموري|memory)[^\d]{0,14}(\d{1,3})\s*(?:gb|جيجا|جيجابايت|g)?/.exec(t)
    ?? /(\d{1,3})\s*(?:gb|جيجا)\s*(?:ram|رام|ذاكرة)/.exec(t);
  if (ram) specs.ram = Number(ram[1]);

  const storage = /(\d{2,4})\s*(?:gb|جيجا)\s*(?:ssd|hdd|هارد|تخزين)/.exec(t)
    ?? /(\d{2,4})\s*(?:gb|جيجا)?\s*(?:ssd|hdd|هارد|تخزين)/.exec(t)
    ?? /(?:ssd|hdd|storage|هارد|تخزين|disk)[^\d]{0,14}(\d{2,4})\s*(?:gb|جيجا)?/.exec(t);
  if (storage) specs.storage = Number(storage[1]);
  else {
    const tb = /(\d(?:\.\d)?)\s*(?:tb|تيرا)/.exec(t);
    if (tb) specs.storage = Math.round(Number(tb[1]) * 1024);
  }

  if (/\bamd\b|ryzen|رايزن|رایزن/i.test(t)) specs.cpu = 'AMD';
  else if (/\bintel\b|انتل|إنتل|core i[3579]|سنترينو/i.test(t)) specs.cpu = 'Intel';

  specs.gpu = /كارت شاشة|كارت|جرافيك|جرافكس|\bgpu\b|rtx|gtx|quadro|radeon|dedicated/i.test(t);
  specs.brand = BRANDS.find(([, re]) => re.test(t))?.[0] ?? '';
  return specs;
}

/** Devices whose name the customer wrote ("Dell Precision 7550", "zbook fury"). */
export function matchModels(text, laptops) {
  const t = normalizeDigits(text).toLowerCase().replace(/\s+/g, ' ');
  const found = new Map();
  for (const l of laptops) {
    const full = `${l.brand} ${l.model}`.toLowerCase();
    const model = String(l.model ?? '').toLowerCase();
    const hit = t.includes(full) || (model.length >= 6 && t.includes(model));
    if (!hit) continue;
    const key = `${l.brand}|${l.model}`;
    if (!found.has(key)) found.set(key, l);
  }
  return [...found.values()];
}

/** The product designation of a model: the text before its CPU ("Precision 7550", "ZBook Fury 16 G10"). */
export const designationOf = (laptop) => {
  const model = String(laptop.model ?? '');
  const m = /\b(intel|amd)\b/i.exec(model);
  return (m ? model.slice(0, m.index) : model).trim();
};

/**
 * Devices the customer named, allowing the short name people actually type:
 * "precision 7550", "zbook fury 16", "macbook pro 15", "thinkpad a485".
 */
export function matchModelsLoose(text, laptops) {
  const exact = matchModels(text, laptops);
  if (exact.length) return exact;
  const t = normalizeDigits(text).toLowerCase().replace(/\s+/g, ' ');
  const hits = [];
  for (const l of laptops) {
    const designation = designationOf(l).toLowerCase();
    const words = designation.split(' ');
    // people type a short name: "precision 7550", "zbook fury 16" - try the full name and its prefixes
    let best = '';
    for (let n = Math.min(4, words.length); n >= 2; n--) {
      const candidate = words.slice(0, n).join(' ');
      if (candidate.length >= 5 && t.includes(candidate)) { best = candidate; break; }
    }
    if (!best && t.includes(`${l.brand.toLowerCase()} ${designation}`)) best = `${l.brand.toLowerCase()} ${designation}`;
    if (best) hits.push({ laptop: l, best });
  }
  // "zbook fury" (from the 15-inch) must not ride along when the customer typed "zbook fury 16"
  const kept = hits.filter((hit) => !hits.some((other) => other !== hit && other.best !== hit.best && other.best.startsWith(`${hit.best} `)));
  const found = new Map();
  for (const { laptop } of kept) found.set(`${laptop.brand}|${laptop.model}`, laptop);
  return [...found.values()];
}

export const cpuBrandOf = (laptop) =>
  /amd|ryzen|athlon/i.test(laptop.cpu ?? '') ? 'AMD' : /intel|core|xeon|celeron|pentium|ultra/i.test(laptop.cpu ?? '') ? 'Intel' : '';
export const ramOf = (laptop) => num(laptop.ram);
export const storageOf = (laptop) => toGB(laptop.storage);
export const hasDedicatedGpu = (gpu) =>
  /rtx|gtx|quadro|nvidia|radeon rx|radeon pro|firepro|arc a|dedicated|\bt\d{3,4}\b|\bp\d{4}\b|\ba\d{4}\b/i.test(gpu ?? '') &&
  !/^(intel|amd) graphics$/i.test(String(gpu ?? '').trim());

/**
 * A card sold for games: a GeForce GTX/RTX or a Radeon RX. A Quadro, an RTX A-series ("RTX A2000"), an
 * "RTX 3500 Ada" or an RTX Pro is a workstation card - dedicated, but the wrong card for a gaming answer.
 * "RTX" alone matched all of them, which is how a ZBook with an RTX A2000 outranked every gaming laptop.
 */
export const isGamingGpu = (gpu) => {
  const s = String(gpu ?? '');
  if (!/(?:gtx|rtx|radeon\s*rx|\brx\s*\d{3,4}|arc\s*a\d)/i.test(s)) return false;
  return !/quadro|rtx\s*a\d|rtx\s*pro|rtx\s*\d{3,4}\s*ada|radeon\s*pro|firepro/i.test(s);
};

/** A card with real compute behind it: a gaming card, or a professional Quadro / RTX A / RTX Pro / Radeon Pro. */
export const hasCapableGpu = (gpu) =>
  isGamingGpu(gpu) || /quadro|radeon\s*pro|firepro|rtx\s*a\d|rtx\s*pro|\bt\d{3,4}\b|\bp\d{4}\b|\ba\d{4}\b/i.test(String(gpu ?? ''));

/** Every spelling of the borrowed word Egyptian customers use, plus the plain words for games. */
export const GAMING_ASK = /ج(?:ي)?م(?:ي)?ن(?:ج|ق|غ)|ج(?:ي)?م(?:ي)?ز|[اأ]لعاب|لعب|gaming|gamer|game|fps|pubg|valorant|fifa/i;

/** A machine sold as a gaming laptop (the catalogue's own category or note), or one that carries a gaming card. */
export const isGamingLaptop = (laptop) =>
  laptop?.type === 'Gaming laptop' || /gaming/i.test(laptop?.notes ?? '') || isGamingGpu(laptop?.gpu);

/**
 * The devices that match what the customer asked for.
 * @returns {{range: {min: number, max: number}, specs: object, matches: object[]}}
 */
export function stockMatches(text, laptops) {
  const range = parsePriceRange(text);
  const specs = parseSpecs(text);
  const matches = laptops.filter(
    (l) =>
      (!range.min || l.price >= range.min) &&
      (!range.max || l.price <= range.max) &&
      (!specs.ram || ramOf(l) >= specs.ram) &&
      (!specs.storage || storageOf(l) >= specs.storage) &&
      (!specs.cpu || cpuBrandOf(l) === specs.cpu) &&
      (!specs.gpu || hasDedicatedGpu(l.gpu)) &&
      (!specs.brand || l.brand === specs.brand),
  );
  return { range, specs, matches };
}

/** A short human sentence for the range, used in answers. */
export function rangeLabel(range, money) {
  if (range.min && range.max) return `${money(range.min)} – ${money(range.max)}`;
  if (range.max) return `≤ ${money(range.max)}`;
  if (range.min) return `≥ ${money(range.min)}`;
  return '';
}
