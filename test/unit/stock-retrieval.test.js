import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PROMPT_STOCK_LIMIT, retrieveStock } from '../../src/services/stock-retrieval.js';
import { robinSystemPrompt } from '../../src/prompts/robin.prompts.js';

const mk = (id, model, price, ram, gpu, brand = 'Lenovo') => ({
  id,
  brand,
  model,
  type: 'Laptop',
  price,
  cpu: 'Intel Core i5-1235U',
  ram,
  storage: '512GB SSD',
  screen: '15.6" FHD',
  gpu,
  designation: model,
});

const catalogue = [
  mk('a1', 'IdeaPad Slim 3', 12000, '8GB', 'Integrated'),
  mk('a2', 'IdeaPad Slim 3', 14500, '16GB', 'Integrated'),
  mk('b1', 'ThinkPad E14', 18000, '8GB', 'Integrated'),
  mk('b2', 'ThinkPad E14', 21000, '16GB', 'Integrated'),
  mk('c1', 'TUF Gaming F15', 38000, '16GB', 'RTX 3050 4GB', 'ASUS'),
  mk('c2', 'TUF Gaming F15', 44000, '16GB', 'RTX 4050 6GB', 'ASUS'),
  mk('d1', 'Victus 15', 33000, '16GB', 'GTX 1650 4GB', 'HP'),
  mk('e1', 'MacBook Air M2', 52000, '8GB', '10-core GPU', 'Apple'),
  mk('f1', 'ZBook 15 G5', 26000, '16GB', 'Quadro P600 4GB', 'HP'),
  mk('g1', 'EliteBook 840 G8', 24000, '16GB', 'Integrated', 'HP'),
  mk('h1', 'Legion 5 Pro', 61000, '32GB', 'RTX 4060 8GB', 'Lenovo'),
  mk('i1', 'Chromebook 14', 9000, '4GB', 'Integrated', 'Acer'),
];

describe('stock retrieval', () => {
  it('sends only what fits the budget the customer named', () => {
    const { items, asked } = retrieveStock({ laptops: catalogue, customer: 'عايز لابتوب في حدود 20000 جنيه' });
    assert.ok(items.length > 0 && items.length <= PROMPT_STOCK_LIMIT);
    assert.ok(items.every((l) => l.price <= 20000), 'nothing above the budget');
    assert.equal(asked, 'price');
    assert.ok(items.some((l) => l.price === 12000), 'the cheapest option survives');
  });

  it('keeps a model the customer names by name', () => {
    const { items } = retrieveStock({ laptops: catalogue, customer: 'عندكم ZBook 15 G5؟' });
    assert.ok(items.some((l) => l.model === 'ZBook 15 G5'), 'the named model is in the prompt');
  });

  it('puts the machines that suit a gaming question first', () => {
    const { items } = retrieveStock({ laptops: catalogue, customer: 'عايز لابتوب للجيمنج' });
    assert.match(items[0].gpu, /rtx|gtx|radeon rx/i, `first pick is a gaming GPU: ${items[0].gpu}`);
    assert.ok(items.slice(0, 3).every((l) => /rtx|gtx|radeon rx/i.test(l.gpu)), 'the top three all have gaming graphics');
    assert.ok(!items.slice(0, 3).some((l) => /quadro/i.test(l.gpu)), 'a workstation card is not offered for gaming');
  });

  it('offers the nearest options when the budget buys nothing', () => {
    const { items } = retrieveStock({ laptops: catalogue, customer: 'لابتوب ب 5000 جنيه' });
    assert.ok(items.length > 0);
    assert.equal(Math.min(...items.map((l) => l.price)), 9000, 'the closest machine above the budget is there');
  });

  it('still offers a spread when the question names nothing', () => {
    const { items } = retrieveStock({ laptops: catalogue, customer: 'عندكم لابتوبات؟' });
    assert.ok(items.length > 1 && items.length <= PROMPT_STOCK_LIMIT);
    const prices = items.map((l) => l.price);
    assert.ok(Math.min(...prices) <= 12000, 'includes the cheapest');
    assert.ok(Math.max(...prices) >= 52000, 'includes a premium machine');
  });

  it('never returns more than the limit, however big the catalogue', () => {
    const big = Array.from({ length: 918 }, (_, i) => mk(`x${i}`, `Model ${i % 116}`, 9000 + i * 60, i % 2 ? '16GB' : '8GB', 'Integrated'));
    const { items } = retrieveStock({ laptops: big, customer: 'لابتوب للبرمجة' });
    assert.ok(items.length <= PROMPT_STOCK_LIMIT, `at most ${PROMPT_STOCK_LIMIT}: ${items.length}`);
    assert.ok(items.length >= 3, 'still enough to pick three from');
  });

  it('leaves the summary describing the whole catalogue, and asks for three picks at most', () => {
    const { items } = retrieveStock({ laptops: catalogue, customer: 'عايز لابتوب للجامعة' });
    const prompt = robinSystemPrompt({ storeName: 'Laptopy', currency: 'EGP', laptops: items, catalogue, customer: 'عايز لابتوب للجامعة' });
    assert.ok(prompt.includes(String(catalogue.length)), 'the total count is still in the prompt');
    assert.match(prompt, /AT MOST THREE devices/);
    assert.match(prompt, /ordered cheapest first/, 'the list order the prompt claims is the order it is in');
    assert.match(prompt, /Never four or five/);
    // the real catalogue stores one model string per configuration, so 918 rows make 918 prompt lines
    const big = Array.from({ length: 918 }, (_, i) => mk(`y${i}`, `Model ${i} i5 8GB 512GB`, 9000 + i * 60, i % 2 ? '16GB' : '8GB', 'Integrated'));
    const full = robinSystemPrompt({ storeName: 'Laptopy', currency: 'EGP', laptops: big, customer: '' });
    assert.ok(prompt.length < full.length / 10, `shortlist prompt is much smaller: ${prompt.length} vs ${full.length}`);
  });
});

describe('the gaming word in every spelling', () => {
  const variants = ['جيمنج', 'جيمينج', 'جيمنق', 'جيمينق', 'جيمنغ', 'جيمينغ'];
  for (const word of variants) {
    it(`reads "${word}" as a gaming question`, () => {
      const { items, reason } = retrieveStock({ laptops: catalogue, customer: `عايز لاب ${word} بسعر 40000 جنيه` });
      assert.match(reason, /fits "gaming"/);
      assert.match(items[0].gpu, /rtx|gtx|radeon rx/i);
    });
  }

  it('sends the real gaming stock for his exact question, not the cheapest office laptops', () => {
    const { items, reason } = retrieveStock({ laptops: catalogue, customer: 'عايز لاب جيمينج بسعر 40000 جنيه' });
    assert.match(reason, /fits "gaming"/);
    assert.ok(items.every((l) => l.price <= 40000), 'nothing above the budget');
    assert.ok(items.some((l) => l.price >= 33000 && /rtx|gtx/i.test(l.gpu)), 'a 33,000+ gaming machine is on the list');
    assert.ok(items.slice(0, 2).every((l) => /rtx|gtx|radeon rx/i.test(l.gpu)), 'the picks at the top are gaming machines');
  });
});

describe('a budget on its own', () => {
  const big = Array.from({ length: 60 }, (_, i) => mk(`z${i}`, `Model ${i}`, 8000 + i * 500, '8GB', 'Integrated'));

  it('spreads across the whole budget instead of taking the cheapest rows', () => {
    const { items, reason } = retrieveStock({ laptops: big, customer: 'ميزانيتي 30000 جنيه' });
    assert.match(reason, /spread across the price/);
    const prices = items.map((l) => l.price);
    assert.ok(Math.min(...prices) <= 10000, `includes the cheap end: ${Math.min(...prices)}`);
    assert.ok(Math.max(...prices) >= 25000, `includes the top of the budget: ${Math.max(...prices)}`);
  });

  it('never tells the model that the spread is everything that matches', () => {
    const customer = 'ميزانيتي 30000 جنيه';
    const { items } = retrieveStock({ laptops: big, customer });
    const prompt = robinSystemPrompt({ storeName: 'Laptopy', currency: 'EGP', laptops: items, catalogue: big, customer });
    assert.match(prompt, /sit inside that budget/);
    assert.match(prompt, /spread across the range/);
    assert.match(prompt, /does not mean we do not have it/);
    assert.doesNotMatch(prompt, /configuration\(s\) in our stock match it/);
    assert.match(prompt, /never say the store does not have it/, 'the gaming rule no longer turns a missing card into an empty store');
  });

  it('still matches on a RAM request', () => {
    const { items, reason } = retrieveStock({ laptops: catalogue, customer: 'عايز لابتوب 16 جيجا رام' });
    assert.match(reason, /ram/);
    // the filter is "16GB or more", so a 32GB machine belongs here too
    assert.ok(items.every((l) => Number.parseInt(l.ram, 10) >= 16), `only 16GB or more: ${items.map((l) => l.ram).join(', ')}`);
  });

  it('still keeps a named device', () => {
    const { items, reason } = retrieveStock({ laptops: catalogue, customer: 'عندكم ZBook 15 G5؟' });
    assert.match(reason, /named model/);
    assert.ok(items.some((l) => l.model === 'ZBook 15 G5'));
  });
});

describe('the candidate set matches the answer it is used for', () => {
  it('never puts a workstation card in a gaming shortlist', () => {
    const { items, use } = retrieveStock({ laptops: catalogue, customer: 'عايز لاب جيمينج بكارت قوي' });
    assert.equal(use, 'gaming');
    assert.ok(items.length > 0);
    assert.ok(!items.some((l) => /quadro/i.test(l.gpu)), 'a Quadro is dedicated but not a gaming card');
    assert.ok(items.every((l) => /rtx|gtx|radeon rx/i.test(l.gpu)), `every row carries a gaming card: ${items.map((l) => l.gpu).join(', ')}`);
  });

  it('keeps every design row on a real card and 16GB', () => {
    const { items, use } = retrieveStock({ laptops: catalogue, customer: 'لاب للتصميم والجرافيك' });
    assert.equal(use, 'design');
    assert.ok(items.length > 0);
    for (const l of items) {
      assert.ok(!/integrated/i.test(l.gpu), `${l.model} has no card: ${l.gpu}`);
      assert.ok(Number.parseInt(l.ram, 10) >= 16, `${l.model} has ${l.ram}`);
    }
  });

  it('counts the matches inside the shortlist, not over the whole catalogue', () => {
    const customer = 'عايز لاب جيمنج بكارت قوي';
    const { items } = retrieveStock({ laptops: catalogue, customer });
    const prompt = robinSystemPrompt({ storeName: 'Laptopy', currency: 'EGP', laptops: items, catalogue, customer, use: 'gaming' });
    assert.match(prompt, /a dedicated graphics card, a machine built for gaming/, 'the ask is spelled out');
    assert.match(prompt, /of the configurations above match every point of it/, 'the count describes the list above it');
    assert.doesNotMatch(prompt, /configuration\(s\) in our stock match it/, 'never a catalogue-wide count under a shortlist');
    assert.doesNotMatch(prompt, /^- .*\| graphics: Integrated/m, 'no integrated-GPU row in a gaming shortlist');
  });

  it('says plainly when nothing on the list matches what was asked', () => {
    const customer = 'عايز لاب 64 جيجا رام';
    const { items } = retrieveStock({ laptops: catalogue, customer });
    const prompt = robinSystemPrompt({ storeName: 'Laptopy', currency: 'EGP', laptops: items, catalogue, customer });
    assert.match(prompt, /NONE of the configurations above matches every point of it/);
    assert.match(prompt, /Do not say they do/);
  });

  it('gives every row its own graphics label, so a spec claim can be checked against it', () => {
    const customer = 'عايز لاب للبرمجة';
    const { items } = retrieveStock({ laptops: catalogue, customer });
    const prompt = robinSystemPrompt({ storeName: 'Laptopy', currency: 'EGP', laptops: items, catalogue, customer });
    assert.match(prompt, /graphics: /);
    assert.match(prompt, /never describe it as having one/);
    assert.match(prompt, /not a gaming card/);
  });
});

describe('the condition line Robin may use', () => {
  it('bans the Egyptian phrases that mean brand new', () => {
    const prompt = robinSystemPrompt({ storeName: 'Laptopy', currency: 'EGP', laptops: catalogue, catalogue, customer: '' });
    assert.match(prompt, /وارد خارج، مستعمل بحالة ممتازة/, 'the allowed wording is spelled out');
    assert.match(prompt, /never write «زيرو»/, 'the word زيرو is banned by name');
    assert.match(prompt, /«كسر الزيرو»/, 'كسر الزيرو is banned by name');
  });
});
