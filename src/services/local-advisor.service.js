import { compareLaptops, num, toGB } from '../../shared/specs.js';
import { modelName } from '../../shared/model-name.js';
import {
  cpuBrandOf,
  designationOf,
  foreignCurrency,
  GAMING_ASK,
  hasDedicatedGpu,
  isGamingGpu,
  isGamingLaptop,
  matchModelsLoose,
  parsePriceRange,
  ramOf,
  stockMatches,
  storageOf,
} from './stock-query.js';
import { isQuestion, matchPlaybook } from './robin.playbook.js';

/**
 * Rule-based advisor used when the AI provider is not configured or temporarily fails.
 * It understands Arabic and English, reads a budget or a price range, RAM / storage / Intel-or-AMD
 * requests, detects the intended use and ranks the real stock accordingly.
 * It never invents specs or prices: every line it prints comes from the catalogue.
 */

const hasArabic = (s) => /[\u0600-\u06FF]/.test(s);

/** [id, trigger, [Arabic name, English name], [Arabic tip, English tip]] */
const USES = [
  ['dev', /برمج|programm|coding|coder|developer|software|مبرمج|كود/i, ['برمجة', 'programming'],
    ['معالج قوي بأكتر من نواة، ورام 16 جيجا على الأقل، وهارد SSD سريع', 'a strong multi-core CPU, at least 16GB RAM and a fast SSD']],
  ['game', GAMING_ASK, ['جيمنج', 'gaming'],
    ['كارت شاشة مخصص (GPU)، وشاشة بتردد عالي، وتبريد كويس', 'a dedicated GPU, a high refresh-rate screen and good cooling']],
  ['eng', /هندسة|engineering|\bcad\b|solidworks|revit|matlab|ميكانيكا|مدني|معمار|mechanical|civil/i, ['هندسة', 'engineering and CAD'],
    ['معالج قوي ورام 16 جيجا على الأقل، وكارت شاشة مخصص لبرامج الـ CAD والرسم الهندسي', 'a strong CPU, at least 16GB RAM and a dedicated GPU for CAD and engineering software']],
  ['design', /تصميم|مونتاج|فوتوشوب|جرافيك|\bdesign|\bedit(ing|or)?\b|\bvideo|\b3d\b|photoshop|premiere|autocad|رسم/i, ['تصميم', 'design and video editing'],
    ['رام 16-32 جيجا، وكارت شاشة قوي، وشاشة ألوانها دقيقة', '16-32GB RAM, a strong GPU and a color-accurate screen']],
  ['study', /جامعة|جامعه|دراسة|مذاكرة|طالب|مدرسة|كلية|\bstudy|\bstudent|\bschool|\bcollege|\buniversity/i, ['دراسة', 'study'],
    ['بطارية تعيش كتير، ووزن خفيف، ورام 8-16 جيجا', 'long battery life, light weight and 8-16GB RAM']],
  ['office', /شغل|مكتب|اكسل|اوفيس|أوفيس|\boffice\b|\bwork\b|\bbusiness\b|\bexcel\b|محاسب|accounting|bookkeeping|accountant/i, ['شغل', 'office work'],
    ['بطارية كويسة، ومعالج متوسط، ورام 8-16 جيجا', 'a reliable battery, a mid-range CPU and 8-16GB RAM']],
  ['light', /خفيف|محمول|سفر|بطارية|\blight(weight)?\b|\bportable\b|\bbattery\b|\btravel/i, ['تنقل', 'portability'],
    ['وزن خفيف وبطارية بتعيش كتير', 'light weight and long battery life']],
];

/** [trigger, Arabic answer, English answer] */
const FAQ = [
  [/\bram\b|رام|ذاكرة|\d{1,3}\s*(?:gb|جيجا)\b/i,
    '**RAM** هي ذاكرة التشغيل: كل ما زادت، اللابتوب بيفتح برامج أكتر في نفس الوقت من غير بطء. 8 جيجا للاستخدام العادي و16 جيجا للبرمجة والتصميم.',
    '**RAM** is the working memory: more RAM lets you run more apps at once without slowing down. 8GB suits everyday use, 16GB suits programming and design.'],
  [/\bcpu\b|processor|معالج|بروسيسور/i,
    '**المعالج (CPU)** هو عقل اللابتوب: كل ما كان أقوى (Core i7 أو Ryzen 7 أو Apple M) كان أسرع في البرمجة والتصميم والبرامج التقيلة. Core i5 كفاية للدراسة والشغل.',
    '**The CPU** is the laptop brain: a stronger one (Core i7, Ryzen 7, Apple M) is faster for programming, design and heavy apps. Core i5 is enough for study and office work.'],
  [/\bssd\b|\bhdd\b|storage|هارد|تخزين/i,
    '**الـ SSD** أسرع بكتير من الهارد القديم: السيستم والبرامج بتفتح في ثواني. 512 جيجا مناسبة لمعظم الناس.',
    '**An SSD** is far faster than an old hard drive: the system and apps open in seconds. 512GB suits most people.'],
  [/\bgpu\b|graphics|كارت|جرافيك/i,
    '**كارت الشاشة (GPU)** مهم للجيمنج والمونتاج والتصميم ثلاثي الأبعاد. للدراسة والشغل العادي الكارت المدمج كفاية.',
    '**The GPU** matters for gaming, video editing and 3D. For study and everyday work the integrated graphics are enough.'],
  [/بطارية|battery/i,
    '**البطارية** بتتوقف على الاستخدام: الشغل المكتبي والتصفح بيخلصوا البطارية أبطأ بكتير من الجيمنج. لو محتاج بطارية طويلة، دوّر على معالج فئة U وشاشة FHD مش 4K.',
    '**Battery life** depends on the use: office work and browsing drain it far slower than gaming. For long battery life look for a U-series CPU and an FHD screen rather than 4K.'],
  [/شاشة|screen|display|resolution|دقة/i,
    '**الشاشة**: FHD (1920×1080) كفاية لمعظم الناس، و2K/4K أدق بس بتاكل البطارية. لو بتشتغل تصميم، دور على شاشة ألوانها دقيقة، ولو بتلعب دور على 144Hz أو أكتر.',
    '**The screen**: FHD (1920×1080) suits most people; 2K/4K is sharper but drains the battery. For design look for a color-accurate panel, for gaming a 144Hz or faster refresh rate.'],
  [/\bi5\b|\bi7\b|\bi9\b|فرق|difference/i,
    '**i5 و i7**: الفرق الأساسي في عدد الأنوية والسرعة. i7 (و i9) أسرع في البرمجة والرندر والمونتاج والبرامج التقيلة، وi5 كفاية للدراسة والشغل المكتبي والتصفح. لو الفرق في السعر كبير، i5 بيعمل الشغل. و Ryzen 5/7 من AMD نفس الترتيب تقريبًا.',
    '**i5 vs i7**: the difference is cores and speed. i7 (and i9) is faster for programming, rendering and video editing; i5 is enough for study, office work and browsing. If the price gap is large, an i5 does the job. AMD Ryzen 5/7 sits in the same order.'],
  [/توصيل|بتوصل|شحن|دليفري|delivery|shipping|deliver/i,
    'التوصيل متاح لكل محافظات مصر، والتكلفة والميعاد بنتفق عليهم على واتساب حسب العنوان. الدفع عند التوصيل: عربون الأول والباقي وقت الاستلام، أو تحويل بكامل المبلغ قبل التسليم. وتقدر كمان تستلم من الفرع في الهرم (الجيزة) وتدفع كاش في المحل.',
    'We deliver anywhere in Egypt; the cost and the time are agreed on WhatsApp by address. On delivery you pay a deposit first and the rest when it arrives, or transfer the full amount before handover. You can also collect from our store in Giza and pay cash there.'],
  [/مستعمل|استعمال|used|refurb|مجدد|pre-?owned|حالة الجهاز|condition/i,
    'الأجهزة استيراد: مستعملة بحالة زي الجديدة، استعمال شبه معدوم ومتفحّصة عندنا ومفيش فيها مشاكل، ومش بتيجي بكرتونتها. والضمان 3 شهور على الجهاز وشهر على البطارية.',
    'The devices are imported units: used, in near-mint condition with almost no use, checked at our store with no problems, and they do not come in their original box. The warranty is 3 months on the device plus 1 month on the battery.'],
  [/شاحن|charger|باور|power adapter/i,
    'الشاحن بنكتبه في وصف كل جهاز مع سعره لو هو زيادة، لأن بعض الأجهزة بتتباع من غير شاحن أو بشاحن أقوى بفرق سعر.',
    'The charger is written in each device description together with its price when it costs extra, because some units ship without one or with a stronger one at a higher price.'],
  [/تقسيط|installment|installments|فاليو|valU|قسط/i,
    'مفيش تقسيط عندنا. الدفع كاش أو تحويل بنكي. التوصيل متاح لكل محافظات مصر: بتدفع عربون الأول والباقي عند الاستلام، أو تحويل بكامل المبلغ قبل التسليم. الدفع كاش عند الاستلام من الفرع بس.',
    'We do not offer installments. Payment is cash or bank transfer. Delivery is available anywhere in Egypt: a deposit first and the rest on delivery, or the full amount transferred before handover. Cash on delivery only when you collect from our branch.'],
  [/ضمان|warranty|guarantee/i,
    'الضمان 3 شهور على الجهاز، وشهر على البطارية، على كل الأجهزة من غير استثناء.',
    'Every device carries a 3-month warranty, plus 1 month on the battery. No exceptions.'],
];

/** CPU strength: the family (i3 < i5 < i7 < i9, Ryzen, Xeon, Core Ultra) plus a bonus for newer generations. */
function cpuPower(cpu) {
  const s = String(cpu ?? '').toLowerCase();
  const base = /ultra 9|i9|ryzen 9/.test(s) ? 4 : /ultra 7|i7|ryzen 7|xeon/.test(s) ? 3 : /ultra 5|i5|ryzen 5/.test(s) ? 2 : 1;
  const generation = Number((s.match(/(\d{1,2})(?:st|nd|rd|th) gen/) ?? s.match(/i[3579]-(\d{1,2})\d{3}/) ?? [])[1]) || (/ultra/.test(s) ? 14 : 8);
  return base + (generation >= 12 ? 1 : generation >= 10 ? 0.6 : generation >= 8 ? 0.3 : 0);
}

/**
 * Rough strength of a dedicated card, so "the strongest" means the card first: the RTX/GTX family from the model
 * number (RTX 5060 > RTX 4060 > RTX 3060 > RTX 3050 > GTX 1660 > GTX 1050), plus a little for more VRAM.
 * 0 for integrated graphics.
 */
function gpuPower(gpu) {
  if (!hasDedicatedGpu(gpu)) return 0;
  const s = String(gpu ?? '').toLowerCase();
  const m = /(?:rtx|gtx)\s*(\d{3,4})/.exec(s);
  const vram = Number((s.match(/(\d{1,2})\s*gb/) ?? [])[1]) || 0;
  if (!m) return 0.8 + vram / 100; // a pro card (Quadro, RTX A-series, Radeon Pro) without a gaming number
  const n = Number(m[1]);
  return Math.floor(n / 1000) + (n % 1000) / 1000 + vram / 100;
}

/** How well a laptop fits a use-case; higher is better. */
export function fitScore(laptop, use) {
  const ram = num(laptop.ram) || 8;
  const storage = toGB(laptop.storage) || 256;
  const battery = num(laptop.battery) || 6;
  const weight = num(laptop.weight) || 2;
  const cpu = cpuPower(laptop.cpu);
  // a gaming laptop needs a gaming card: a Quadro/RTX A-series/RTX Pro workstation card is dedicated but wrong
  // for games, and "RTX" alone used to score it like a GeForce
  const gpu = isGamingGpu(laptop.gpu) ? 1 : hasDedicatedGpu(laptop.gpu) ? 0.2 : 0;
  const screen = /oled|retina|4k|3\.5k|2k|qhd/i.test(laptop.screen ?? '') ? 1 : 0;
  const ssd = /ssd/i.test(laptop.storage ?? '') ? 1 : 0;
  const scores = {
    dev: cpu * 3 + (ram / 8) * 2 + (storage >= 512 ? 1 : 0) + ssd,
    // for games the card decides, not the RAM: a 64GB workstation with an RTX 4050 is not a better gaming laptop
    // than an RTX 4070 machine with 16GB, and "the strongest" must not mean "the biggest spec sheet"
    game: gpuPower(laptop.gpu) * 2.2 + cpu * 2 + ram / 16 + (laptop.type === 'Gaming laptop' || /gaming/i.test(laptop.notes ?? '') ? 1 : 0),
    design: (ram / 8) * 2 + gpu * 3 + cpu * 2 + screen * 2,
    study: battery / 3 + (2.2 - weight) * 2 + (ram >= 8 ? 1 : 0) + cpu - laptop.price / 20000,
    office: battery / 3 + (2.2 - weight) * 2 + cpu * 1.2 + ssd - laptop.price / 25000,
    light: battery / 2 + (2.5 - weight) * 4 + ssd,
  };
  return scores[use] ?? cpu + ram / 8 + battery / 6;
}

/** First budget-looking number: "40 ألف" -> 40000, "40k" -> 40000, "35000" -> 35000. */
export function extractBudget(text) {
  const range = parsePriceRange(text);
  return range.max || range.min || 0;
}

export class LocalAdvisor {
  constructor({ currency = 'EGP' } = {}) {
    this.currency = currency;
  }

  /** Three real devices across price bands, used when the customer has not told us enough yet. */
  #starters(laptops) {
    const usable = laptops.filter((l) => Number(l.price) > 0 && l.cpu && l.ram && l.storage);
    if (!usable.length) return [];
    const sorted = [...usable].sort((a, b) => a.price - b.price);
    const at = (f) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))];
    const picks = [at(0.25), at(0.55), at(0.85)];
    const seen = new Set();
    return picks.filter((l) => {
      const key = `${l.brand}|${l.model}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  #money(n) {
    return `${Number(n).toLocaleString('en-US')} ${this.currency}`;
  }

  #line(l) {
    const gpu = hasDedicatedGpu(l.gpu) ? ` · ${l.gpu}` : '';
    const kind = l.type && l.type !== 'Laptop' ? ` (${l.type})` : '';
    return `- **${l.brand} ${modelName(l) || l.model}**${kind} — ${this.#money(l.price)} · ${l.cpu} · ${l.ram} · ${l.storage}${gpu}`;
  }

  /** "رام 16 جيجا · SSD 512 جيجا · Intel" - what the customer asked for, in words. */
  #wish({ range, specs }, ar, { gaming = false } = {}) {
    const bits = [];
    if (gaming) bits.push(ar ? 'للجيمنج' : 'gaming');
    if (range.min && range.max) bits.push(ar ? `من ${this.#money(range.min)} ل ${this.#money(range.max)}` : `${this.#money(range.min)} – ${this.#money(range.max)}`);
    else if (range.max) bits.push(ar ? `في حدود ${this.#money(range.max)}` : `up to ${this.#money(range.max)}`);
    else if (range.min) bits.push(ar ? `فوق ${this.#money(range.min)}` : `from ${this.#money(range.min)}`);
    if (specs.ram) bits.push(ar ? `رام ${specs.ram} جيجا أو أكتر` : `${specs.ram}GB RAM or more`);
    if (specs.storage) bits.push(ar ? `تخزين ${specs.storage} جيجا أو أكتر` : `${specs.storage}GB storage or more`);
    if (specs.cpu) bits.push(specs.cpu);
    if (specs.gpu) bits.push(ar ? 'كارت شاشة مخصص' : 'a dedicated GPU');
    if (specs.brand) bits.push(specs.brand);
    return bits.join(ar ? ' · ' : ' · ');
  }

  #rank(list, use, { byPrice = false } = {}) {
    const arr = [...list];
    if (use && !byPrice) arr.sort((a, b) => fitScore(b, use[0]) - fitScore(a, use[0]) || a.price - b.price);
    else arr.sort((a, b) => a.price - b.price);
    return arr;
  }

  /** The devices shown with a playbook answer. */
  #pickFor(kind, laptops, use, { wantsCheapest = false, wantsTop = false } = {}) {
    if (!kind || kind === 'none') return [];
    const byPrice = [...laptops].sort((a, b) => a.price - b.price);
    if (kind === 'cheap' || wantsCheapest) return byPrice.slice(0, 3);
    if (wantsTop) return [...laptops].sort((a, b) => b.price - a.price).slice(0, 3);
    if (kind === 'gpu') {
      // a gaming question gets machines with a gaming card; anything else gets a dedicated card, workstation included
      const wanted = use?.[0] === 'game' ? (l) => isGamingGpu(l.gpu) : (l) => hasDedicatedGpu(l.gpu);
      const withGpu = laptops.filter(wanted).sort((a, b) => a.price - b.price);
      return (withGpu.length ? withGpu : byPrice).slice(0, 3);
    }
    // 'use': the best fit for what the customer said; with no use, a few real devices across the range
    if (!use) return byPrice.slice(0, 3);
    return [...laptops].sort((a, b) => fitScore(b, use[0]) - fitScore(a, use[0]) || a.price - b.price).slice(0, 3);
  }

  /** Three different machines, never three RAM sizes of one model. */
  #distinct(list, count = 3) {
    const seen = new Set();
    return list
      .filter((l) => {
        const key = `${l.brand}|${modelName(l) || l.model}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, count);
  }

  /**
   * The devices shown with an answer.
   *
   * A stated budget, "the cheapest" or "the strongest" decides the order outright. Without a budget the picks are
   * spread over the price bands of the set that qualified, best fit inside each band, so the customer sees what the
   * low end and the top of the range buy. Before this, a gaming question with no budget ranked every machine that
   * had any dedicated card by power and landed on the two most expensive workstations in the catalogue.
   */
  #topPicks(pool, use, { wantsCheapest = false, wantsTop = false, wantsBest = false, spread = false } = {}) {
    const strength = (l) => cpuPower(l.cpu) * 3 + ramOf(l) / 8 + storageOf(l) / 512 + gpuPower(l.gpu) * 3;
    if (wantsCheapest) return this.#distinct([...pool].sort((a, b) => a.price - b.price));
    if (wantsTop) return this.#distinct([...pool].sort((a, b) => b.price - a.price));
    if (wantsBest) {
      // "the best" is the best FOR the use the customer named, and the strongest configuration when none was named
      const best = use ? (l) => fitScore(l, use[0]) : strength;
      return this.#distinct([...pool].sort((a, b) => best(b) - best(a) || a.price - b.price));
    }
    const ranked = this.#distinct(this.#rank(pool, use), pool.length);
    if (!spread || ranked.length <= 3) return ranked.slice(0, 3);

    // one pick per price band: the cheapest band, the middle of the range and the top of it
    const byPrice = this.#distinct([...pool].sort((a, b) => a.price - b.price), pool.length);
    const size = Math.ceil(byPrice.length / 3);
    const bands = [byPrice.slice(0, size), byPrice.slice(size, size * 2), byPrice.slice(size * 2)];
    const picks = bands.map((band) => this.#rank(band, use)[0]).filter(Boolean);
    // a band can be empty on a small set: fill up with the best fit still unused
    for (const l of ranked) {
      if (picks.length >= 3) break;
      if (!picks.includes(l)) picks.push(l);
    }
    return this.#distinct([...picks].sort((a, b) => a.price - b.price));
  }

  /** @param text everything the customer wrote so far (newest last) */
  /**
   * Every answer ends with something the customer can act on: if the reply carries no device from our
   * stock, it gets one sharp question plus three real devices instead of a dead end asking for a budget.
   */
  reply(text, laptops, { latest = '' } = {}) {
    const answer = this.#answer(text, laptops, latest || text);
    if (/\*\*.+?\*\*[^—\n]*—/.test(answer)) return answer;
    const starters = this.#starters(laptops);
    if (!starters.length) return answer;
    const ar = hasArabic(text);
    const lines = starters.map((l) => this.#line(l)).join('\n');
    const tail = ar
      ? `\n\nوعشان نبدأ من حاجة: هتستخدمه في إيه أكتر حاجة؟ ودي 3 أجهزة من اللي عندنا:\n${lines}`
      : `\n\nTo get you started: what will you use it for most? These three are in stock now:\n${lines}`;
    return `${answer}${tail}`;
  }

  /**
   * @param text   everything the customer wrote in this conversation (context: budget, specs, use)
   * @param latest the newest customer message - what is being asked right now, which is what the
   *               question-type matchers below must read
   */
  #answer(text, laptops, latest = text) {
    const ar = hasArabic(latest || text);
    if (!laptops.length) return ar ? 'لسه مفيش لابتوبات متاحة.' : 'No laptops in stock yet.';

    const asked = stockMatches(text, laptops);
    const currencyNote = foreignCurrency(text)
      ? (hasArabic(text) ? 'أسعارنا بالجنيه المصري، فلو ميزانيتك بالدولار أو اليورو قولنا الرقم بالجنيه وأنا أرشحلك في الحدود دي.\n\n' : 'Our prices are in Egyptian pounds, so if your budget is in dollars or euros tell me the figure in EGP and I will match it.\n\n')
      : '';
    const { range, specs, matches } = asked;
    const use = USES.find(([, re]) => re.test(text));
    const named = matchModelsLoose(text, laptops);
    const hasRange = range.min > 0 || range.max > 0;
    const wantsCheapest = /أرخص|ارخص|cheapest|least expensive|أقل سعر|اقل سعر/i.test(text);
    const wantsTop = /أغلى|اغلى|most expensive|أعلى سعر|اعلى سعر/i.test(text);
    const wantsBest = /أفضل|احسن|أحسن|\bbest\b|strongest|أقوى|اقوى/i.test(text) && !wantsCheapest && !wantsTop;
    const hasSpecs = Boolean(specs.ram || specs.storage || specs.cpu || specs.gpu || specs.brand);

    const withCurrency = (answer) => `${currencyNote}${answer}`;

    // ---------- a question type from the playbook (used vs new, warranty, delivery, upgrades...)
    const play = matchPlaybook(latest);
    const playIsInfo = Boolean(play?.info);
    // an informational entry must not hijack a real device request ("16 جيجا رام و 512 تخزين")
    const skipPlay = !play || (playIsInfo && (hasRange || hasSpecs) && !isQuestion(latest));
    if (!skipPlay && named.length < 2) {
      const base = ar ? play.ar : play.en;
      const devices = this.#pickFor(play.pick, laptops, use, { wantsCheapest, wantsTop });
      const tail = devices.length ? `\n${devices.map((l) => this.#line(l)).join('\n')}` : '';
      const steer = ''; // the reply() wrapper adds a useful tail when the answer carries no device
      return withCurrency(`${base}${tail}${steer}`);
    }

    // ---------- two devices named: compare them
    if (named.length >= 2) {
      // one configuration per model: the cheapest one, so the comparison is model against model
      const cheapestPerModel = new Map();
      for (const l of named) {
        const key = `${l.brand}|${designationOf(l)}`;
        const current = cheapestPerModel.get(key);
        if (!current || l.price < current.price) cheapestPerModel.set(key, l);
      }
      const picked = [...cheapestPerModel.values()].slice(0, 4);
      const head = ar ? 'مقارنة سريعة بين الأجهزة دي من المخزون:' : 'A quick comparison of these devices from our stock:';
      const lines = picked.map((l) => this.#line(l)).join('\n');
      const verdict = this.compareSummary(picked, { lang: ar ? 'ar' : 'en' });
      const tail = ar ? '\n\nقولي استخدامك وميزانيتك وأنا أقولك الأنسب فيهم.' : '\n\nTell me your use and budget and I will tell you which one suits you best.';
      return withCurrency(`${head}\n${lines}\n\n${verdict}${tail}`);
    }

    // ---------- a direct question about a spec ("is 8GB enough?", "هل 8 جيجا كفاية؟") is answered first
    const asksAboutASpec = /كفايه|كفاية|ينفع|يكفي|بتكفي|enough|\bis \d|\bdoes \d/i.test(latest);
    const faqHit = FAQ.find(([re]) => re.test(latest));

    // ---------- nothing to work with: answer a spec question, or ask for the details
    if ((asksAboutASpec && faqHit) || (!use && !hasRange && !hasSpecs && !named.length && !wantsCheapest && !wantsTop && !wantsBest)) {
      const faq = faqHit;
      if (faq) {
        // a general answer, then back to what we actually sell
        return withCurrency(`${ar ? faq[1] : faq[2]}`);
      }
      // Never a dead end: one sharp question, then three real devices from stock so the customer can
      // start looking immediately instead of being sent away to think about a budget.
      const starters = this.#starters(laptops);
      const lines = starters.map((l) => this.#line(l)).join('\n');
      const head = ar
        ? 'محتاج أعرف حاجة واحدة بس: هتستخدمه في إيه أكتر حاجة - برمجة، جيمنج، تصميم، ولا دراسة وشغل عادي؟'
        : 'I need one thing to narrow it down: what will you use it for most - programming, gaming, design, or everyday study and office work?';
      const tail = starters.length
        ? ar
          ? `\n\nوفي كل الأحوال دي 3 أجهزة مطلوبة عندنا في أكتر من سعر، تشوفها لحد ما تحدد:\n${lines}`
          : `\n\nMeanwhile, here are 3 of the devices customers buy most, across price bands:\n${lines}`
        : '';
      return withCurrency(`${head}${tail}`);
    }

    // ---------- filters: type, then the customer's own words
    const wanted = /desktop|\bpc\b|ديسكتوب|كمبيوتر مكتبي/i.test(text) ? 'Desktop' : /tower|تاور/i.test(text) ? 'Tower' : null;
    const portable = use && (use[0] === 'study' || use[0] === 'light');
    let pool = matches.filter((l) => (wanted ? l.type === wanted : portable ? (l.type ?? 'Laptop') === 'Laptop' : true));
    if (named.length === 1) pool = pool.filter((l) => l.brand === named[0].brand && l.model === named[0].model);

    // A gaming question is about the machine being built for games, not about "it has a dedicated card": a ZBook
    // with an RTX A2000 is dedicated and a poor gaming pick, and it used to win. Filter on the gaming card and on
    // the catalogue's own gaming label, so the count in the answer describes that set and not the 419-card one.
    const asksGaming = GAMING_ASK.test(text);
    if (asksGaming) {
      const gaming = pool.filter(isGamingLaptop);
      if (gaming.length) pool = gaming;
    }

    const wish = this.#wish(asked, ar, { gaming: asksGaming });
    const tip = use ? (ar ? `لل${use[2][0]} أهم حاجة: ${use[3][0]}.\n\n` : `For ${use[2][1]} focus on ${use[3][1]}.\n\n`) : '';

    // ---------- nothing matched: be honest and name the closest option above and below
    if (!pool.length) {
      const base = asksGaming
        ? laptops.filter(isGamingLaptop)
        : wanted
          ? laptops.filter((l) => l.type === wanted)
          : laptops;
      const all = base.length ? base : laptops;
      const ceiling = range.max || (range.min ? range.min : 0);
      const below = [...all].filter((l) => l.price <= ceiling).sort((a, b) => b.price - a.price)[0];
      const above = [...all].filter((l) => l.price > ceiling).sort((a, b) => a.price - b.price)[0];
      const closest = [below, above].filter(Boolean);
      const head = ar
        ? `مفيش جهاز بالمواصفات دي${wish ? ` (${wish})` : ''}، أقرب اختيار عندنا:`
        : `Nothing fits ${wish || 'that request'}, the closest option is:`;
      const tail = ar ? '\n\nقولي ميزانيتك أو وسّعها شوية وأنا أرشحلك تاني.' : '\n\nTell me your budget or widen it a little and I will suggest again.';
      return withCurrency(`${tip}${head}\n${closest.map((l) => this.#line(l)).join('\n')}${tail}`);
    }

    // ---------- the answer
    // no budget: the picks are spread over the price bands instead of all landing on one end of the range
    const spreadPicks = !hasRange && !wantsCheapest && !wantsTop && !wantsBest;
    const top = this.#topPicks(pool, use, { wantsCheapest, wantsTop, wantsBest, spread: spreadPicks });
    const total = pool.length;
    const picksPhrase = (arabic) => (arabic
      ? (top.length === 1
        ? (spreadPicks ? 'دي اختيار واحد منهم' : 'دي أحسن اختيار')
        : (spreadPicks ? `دي ${top.length} اختيارات منهم من أرخصهم لأعلى حاجة` : `دي أحسن ${top.length} اختيارات`))
      : (top.length === 1
        ? (spreadPicks ? 'here is one of them' : 'here is the best one')
        : (spreadPicks ? `here are ${top.length} of them, from the cheapest up` : `here are the best ${top.length}`)));
    const head = wantsCheapest
      ? ar ? `أرخص اللي عندنا${wish ? ` (${wish})` : ''}:` : `The cheapest we have${wish ? ` (${wish})` : ''}:`
      : wantsTop
        ? ar ? `أعلى حاجة عندنا${wish ? ` (${wish})` : ''}:` : `The top of our range${wish ? ` (${wish})` : ''}:`
        : wantsBest
          ? ar ? `أقوى الأجهزة اللي عندنا${wish ? ` (${wish})` : ''}:` : `The strongest devices we have${wish ? ` (${wish})` : ''}:`
        : !wish
        ? ar ? `أحسن اختيارات${use ? ` لل${use[2][0]}` : ''} من اللي عندنا${spreadPicks && top.length > 1 ? '، من أرخصهم لأعلى حاجة' : ''}:` : `Best matches${use ? ` for ${use[2][1]}` : ''} in our stock${spreadPicks && top.length > 1 ? ', from the cheapest of them up' : ''}:`
        : ar
          ? `طلبت: ${wish}.\nعندنا **${total}** جهاز بالمواصفات دي، ${picksPhrase(ar)}${!spreadPicks && total > top.length ? '، وفي غيرهم كمان' : ''}:`
          : `You asked for: ${wish}.\nBest matches in our stock: **${total}** ${total === 1 ? 'device matches' : 'devices match'}, ${picksPhrase(false)}${!spreadPicks && total > top.length ? ' (there are more)' : ''}:`;
    const tail = ar
      ? '\n\nتقدر تطلب مباشرة من زرار واتساب تحت اللابتوب، أو قولي ميزانيتك بالظبط وأنا أضيّق الترشيح.'
      : '\n\nYou can order directly with the WhatsApp button under each laptop, or tell me your exact budget and I will narrow it down.';
    return withCurrency(`${tip}${head}\n${top.map((l) => this.#line(l)).join('\n')}${tail}`);
  }

  /** Plain-text comparison verdict built from the numbers (used when AI is unavailable). */
  compareSummary(laptops, { lang = 'ar' } = {}) {
    const ar = lang === 'ar';
    const { rows, scores, topIndexes } = compareLaptops(laptops);
    const name = (i) => `${laptops[i].brand} ${laptops[i].model}`;
    const bestOf = (key) => {
      const row = rows.find((r) => r.key === key);
      const i = row.cells.findIndex((c) => c.best);
      return i < 0 ? null : name(i);
    };
    const labels = ar
      ? { overall: 'الأفضل إجمالاً', price: 'الأرخص', ram: 'أكبر ذاكرة', storage: 'أكبر تخزين', battery: 'أطول بطارية', weight: 'الأخف وزناً' }
      : { overall: 'Best overall', price: 'Lowest price', ram: 'Most memory', storage: 'Most storage', battery: 'Longest battery', weight: 'Lightest' };
    const lines = ['price', 'ram', 'storage', 'battery', 'weight']
      .map((k) => [k, bestOf(k)])
      .filter(([, n]) => n)
      .map(([k, n]) => `- ${labels[k]}: **${n}**`);
    const winners = topIndexes.map((i) => `**${name(i)}** (${scores[i]}/100)`).join(ar ? ' و ' : ' & ');
    return `${labels.overall}: ${winners}\n${lines.join('\n')}`;
  }
}

export { cpuBrandOf, ramOf, storageOf };
