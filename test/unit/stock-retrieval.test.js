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
    assert.match(prompt, /best fit first/);
    assert.match(prompt, /Never four or five/);
    // the real catalogue stores one model string per configuration, so 918 rows make 918 prompt lines
    const big = Array.from({ length: 918 }, (_, i) => mk(`y${i}`, `Model ${i} i5 8GB 512GB`, 9000 + i * 60, i % 2 ? '16GB' : '8GB', 'Integrated'));
    const full = robinSystemPrompt({ storeName: 'Laptopy', currency: 'EGP', laptops: big, customer: '' });
    assert.ok(prompt.length < full.length / 10, `shortlist prompt is much smaller: ${prompt.length} vs ${full.length}`);
  });
});
