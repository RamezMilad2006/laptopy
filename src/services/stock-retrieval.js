import { GAMING_ASK, hasCapableGpu, isGamingGpu, matchModelsLoose, ramOf, stockMatches } from './stock-query.js';

/**
 * Which slice of the catalogue goes into Robin's prompt.
 *
 * Sending all 918 configurations with every message costs roughly 40k input tokens, which burns a free-tier
 * key in a few dozen questions and makes every reply slower. Instead the customer's own message decides what
 * Robin sees: the configurations that match the budget and specs they mentioned, the model they named, or a
 * spread across the price range when they asked nothing specific. The full catalogue still drives the summary
 * line (how many devices, which brands, what prices) and the rule-based advisor, so nothing is lost.
 */

/** How many configurations the model sees at most. Enough to choose from, small enough to stay cheap. */
export const PROMPT_STOCK_LIMIT = 18;

const USES = [
  {
    id: 'gaming',
    // Egyptian customers write the borrowed word every way there is: جيمنج, جيمينج, جيمنق, جيمينق, جيمنغ, جيمينغ.
    // GAMING_ASK holds every spelling, and isGamingGpu keeps a Quadro / RTX A-series workstation card out.
    test: GAMING_ASK,
    want: (l) => isGamingGpu(l.gpu),
  },
  {
    id: 'engineering',
    test: /هندسة|engineering|\bcad\b|solidworks|revit|matlab|ميكانيكا|مدني|معمار|mechanical|civil/i,
    want: (l) => hasCapableGpu(l.gpu) && ramOf(l) >= 16,
  },
  {
    id: 'design',
    // both, not either: "16GB or a card" let eight 16GB office laptops with integrated graphics into the design
    // shortlist, and the answer then told the customer they all had a dedicated GPU
    test: /تصميم|مونتاج|فوتوشوب|ادوبي|design|editing|editor|photoshop|premiere|illustrator|render|3d|autocad/i,
    want: (l) => hasCapableGpu(l.gpu) && ramOf(l) >= 16,
  },
  { id: 'office', test: /شغل|مكتب|اكسل|اوفيس|أوفيس|office|work|business|excel|محاسب|accounting/i, want: (l) => ramOf(l) >= 8 },
  { id: 'programming', test: /برمجة|مبرمج|كود|programming|developer|coding|code|software/i, want: (l) => ramOf(l) >= 16 },
  { id: 'study', test: /جامعة|دراسة|مذاكرة|طالب|مدرسة|كلية|study|student|school|college|university|browsing|internet/i, want: (l) => l.price <= 15000 },
];

const useOf = (text) => USES.find((u) => u.test.test(text)) ?? null;

/** The cheapest configuration of each model, so a shortlist covers models rather than one model's variants. */
function onePerModel(list) {
  const seen = new Map();
  for (const l of [...list].sort((a, b) => a.price - b.price)) {
    const key = `${l.brand}|${l.model}|${l.type ?? 'Laptop'}`;
    if (!seen.has(key)) seen.set(key, l);
  }
  return [...seen.values()];
}

/** A spread across the price range: cheapest, middle and premium, so "what do you have?" still gets real rows. */
function spread(list, limit) {
  const models = onePerModel(list).sort((a, b) => a.price - b.price);
  if (models.length <= limit) return models;
  const out = [];
  const step = (models.length - 1) / (limit - 1);
  for (let i = 0; i < limit; i += 1) out.push(models[Math.round(i * step)]);
  return [...new Map(out.map((l) => [l.id, l])).values()];
}

/** Higher is a better fit for what the customer said: the use they named, then room inside their budget. */
function fitScore(l, { use, range }) {
  let score = 0;
  if (use && use.want(l)) score += 5;
  if (range.max && l.price <= range.max) score += 3;
  if (range.max) score -= (range.max - l.price) / (range.max * 4); // cheapest machine that still fits wins ties
  return score;
}

/**
 * @returns {{ items: object[], reason: string, asked: string, use: string|null }} the configurations to put in the
 *          prompt, plus a short note (used in logs and tests) describing why those were chosen, what the customer
 *          asked for, and which use case it read from the message.
 */
export function retrieveStock({ laptops, customer = '', limit = PROMPT_STOCK_LIMIT }) {
  if (!laptops.length) return { items: [], reason: 'empty catalogue', asked: '' };

  const picked = new Map();
  const reasons = [];
  const add = (rows, why, max = limit) => {
    let added = 0;
    for (const l of rows) {
      if (picked.size >= limit || added >= max) break;
      if (picked.has(l.id)) continue;
      picked.set(l.id, l);
      added += 1;
    }
    if (added) reasons.push(`${why} (${added})`);
  };

  // 1. a device the customer named, verbatim ("do you have the ZBook 15 G5?")
  const named = matchModelsLoose(customer, laptops);
  if (named.length) add(onePerModel(named).sort((a, b) => a.price - b.price), 'named model', 6);

  // 2. the budget and specs they mentioned
  const { range, specs, matches } = stockMatches(customer, laptops);
  const asked = [
    range.min || range.max ? 'price' : '',
    specs.ram ? 'ram' : '',
    specs.storage ? 'storage' : '',
    specs.cpu ? 'cpu' : '',
    specs.brand ? 'brand' : '',
    specs.gpu ? 'gpu' : '',
  ].filter(Boolean);
  const budget = Boolean(range.min || range.max);
  if (asked.length && matches.length) {
    // A budget on its own says nothing about what the machines are, so the twelve cheapest would show the customer
    // the bottom of the range as if it were the answer: "gaming up to 40,000" came back as 9,000 EGP office laptops.
    // A price-only request gets a spread across the budget instead, which is also what the prompt then says it is.
    const priceOnly = asked.length === 1 && asked[0] === 'price';
    add(
      priceOnly ? spread(matches, 12) : onePerModel(matches).sort((a, b) => a.price - b.price),
      priceOnly ? 'a spread across the price' : `matches the ${asked.join('/')}`,
      12,
    );
  }

  // 3. the use they described (gaming, design, programming, study) decides the shortlist: only machines that
  //    actually suit it, so a workstation card is never offered for gaming just because it is cheap.
  //    `matches` is everything the customer's own words allowed (budget, RAM, card, brand), so a machine that
  //    reaches the shortlist can never contradict a filter the answer states.
  const use = useOf(customer);
  const useFit = use ? matches.filter((l) => use.want(l)) : [];
  if (useFit.length) {
    picked.clear();
    reasons.length = 0;
    // a spread over the price bands of the qualifying set, cheapest first: the model sees what the low end and the
    // top of the range buy instead of only the cheapest rows
    add(spread(useFit, 8), `fits "${use.id}"`, 8);
    // fewer than three that suit it: top up from everything the customer's words allowed, so Robin still has
    // three real options. Three that suit it are enough, and topping up a gaming shortlist with the workstations
    // that share the "dedicated GPU" wording is exactly the mistake this branch exists to avoid.
    if (picked.size < 3) add(spread(matches, 3), 'inside what the customer asked for', 3);
  }

  // 4. no use named, or nothing suits it: a spread over the price range. A named model already answers the
  //    question, so it is not diluted with alternatives unless it turned out not to exist in the stock.
  if (!useFit.length && (!asked.length || !matches.length) && !named.length) {
    const cap = asked.length ? limit : Math.min(limit, 12);
    add(spread(asked.length ? matches : laptops, cap), asked.length ? 'also inside the budget' : 'spread over the price range');
  }

  // 5. nothing inside the budget at all: the nearest options above it, so Robin can say what the next step up costs
  if (budget && !matches.length) {
    add([...laptops].sort((a, b) => a.price - b.price).slice(0, 4), 'nothing inside the budget, nearest options');
  }
  // 6. a very narrow filter that still left almost nothing: widen, but never past a budget the customer set
  if (!use && !named.length && picked.size < Math.min(6, laptops.length) && !budget) add(spread(laptops, limit), 'widened to the catalogue');

  const items = [...picked.values()]
    .map((l) => ({ l, score: fitScore(l, { use, range }) }))
    .sort((a, b) => b.score - a.score || a.l.price - b.l.price)
    .slice(0, limit)
    .map(({ l }) => l);

  return { items, reason: reasons.join(', ') || 'default', asked: asked.join('/'), use: use?.id ?? null };
}
