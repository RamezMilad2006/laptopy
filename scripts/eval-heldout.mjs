import fs from 'node:fs/promises';
import path from 'node:path';
import { LocalAdvisor } from '../src/services/local-advisor.service.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const laptops = JSON.parse(await fs.readFile(path.join(ROOT, 'seed/laptops.seed.json'), 'utf8'));
const advisor = new LocalAdvisor({ currency: 'EGP' });

const raw = await fs.readFile(process.argv[2], 'utf8');
const items = raw.split('\n').filter((l) => l.trim() && !l.startsWith('#'))
  .map((l) => { const [cat, q] = l.split('|'); return { cat: (cat ?? 'other').trim(), q: (q ?? '').trim() }; })
  .filter((x) => x.q);

const byName = new Map();
for (const l of laptops) {
  const k = `${l.brand} ${l.model}`.toLowerCase();
  if (!byName.has(k)) byName.set(k, new Set());
  byName.get(k).add(l.price);
}
const priceOf = new Map(laptops.map((l) => [l.id, l.price]));
const hasArabic = (s) => /[\u0600-\u06FF]/.test(s);
const money = (s) => [...s.matchAll(/([\d,]{3,})\s*EGP/g)].map((m) => Number(m[1].replace(/,/g, '')));
const POLICY = /(ضمان\s*(سنة|سنتين|6 شهور)|سنة ضمان|14 يوم|30 يوم|\bwarranty (is|of) \d|\d+[- ]day return)/i;
const BARE_FALLBACK = /(قولي ميزانيتك بالظبط|tell me your budget and what you will use it for)/i;

const results = [];
for (const { cat, q } of items) {
  let text = '';
  try {
    const out = advisor.reply(q, laptops);
    text = Array.isArray(out) ? out.join('') : String(out ?? '');
  } catch (err) {
    results.push({ cat, q, text: '', fail: `threw: ${err.message}` });
    continue;
  }
  const fails = [];
  if (!text.trim()) fails.push('empty answer');
  // device lines must be real catalogue devices at their real price
  const lines = [...text.matchAll(/-\s*\*\*(.+?)\*\*[^\n]*?—\s*([\d,]+)\s*EGP/gu)];
  for (const [, name, price] of lines) {
    const clean = name.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
    const prices = byName.get(clean);
    if (!prices) fails.push(`invented device: ${name}`);
    else if (!prices.has(Number(price.replace(/,/g, '')))) fails.push(`wrong price for ${name}: said ${price}, real ${[...prices].join('/')}`);
  }
  if (POLICY.test(text)) fails.push('stated a warranty/return policy the shop has not given');
  if (hasArabic(q) && !hasArabic(text)) fails.push('question in Arabic, answer not in Arabic');
  if (!hasArabic(q) && hasArabic(text)) fails.push('question in English, answer in Arabic');
  const useful = lines.length > 0 || /(\?|؟)/.test(text);
  if (!useful) fails.push('no devices and no question back');
  if (BARE_FALLBACK.test(text) && lines.length === 0) fails.push('dead-end fallback (asked for budget, showed nothing)');
  results.push({ cat, q, text, fails });
}

const cats = {};
for (const r of results) {
  cats[r.cat] ??= { n: 0, pass: 0, fails: [] };
  cats[r.cat].n += 1;
  if (!r.fails.length) cats[r.cat].pass += 1;
  else cats[r.cat].fails.push(r);
}
const total = results.length;
const passed = results.filter((r) => !r.fails.length).length;

const out = [];
out.push(`Robin held-out evaluation - ${total} questions, never used to write the patterns`);
out.push('');
for (const [cat, v] of Object.entries(cats)) out.push(`${cat}: ${v.pass}/${v.n} (${Math.round((v.pass / v.n) * 100)}%)`);
out.push('');
out.push(`TOTAL ${passed}/${total} (${Math.round((passed / total) * 100)}%)`);
out.push('');
out.push('--- failures, verbatim ---');
for (const r of results.filter((x) => x.fails.length)) {
  out.push('');
  out.push(`[${r.cat}] Q: ${r.q}`);
  out.push(`  WHAT ROBIN SAID: ${r.text.replace(/\n+/g, ' ').slice(0, 420)}`);
  out.push(`  WHAT IS WRONG: ${r.fails.join('; ')}`);
}
const text = out.join('\n');
await fs.writeFile(process.argv[3] ?? '/downloads/robin-heldout-results.txt', text);
console.log(text.split('\n').slice(0, 24).join('\n'));
