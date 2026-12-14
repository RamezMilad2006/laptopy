#!/usr/bin/env node
/**
 * Refreshes seed/laptops.seed.json from the live catalogue, and bumps seed/catalogue.version when the
 * content actually changed.
 *
 * Why: the seed is what a reseed writes (SEED_CATALOGUE=true, or any change to seed/catalogue.version
 * replaces the stored catalogue completely). If the seed keeps old prices, a reseed silently puts them
 * back. Running this after every price change keeps the seed equal to what the shop is selling.
 *
 * Usage: DATABASE_URL=... node scripts/refresh-seed.mjs [--date YYYY-MM-DD]
 * Prints a summary (rows, price range, total) so the numbers can be checked against the site.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

const root = path.resolve(import.meta.dirname, '..');
const seedPath = path.join(root, 'seed/laptops.seed.json');
const versionPath = path.join(root, 'seed/catalogue.version');

const argDate = process.argv.indexOf('--date');
const stamp = argDate > 0 ? process.argv[argDate + 1] : new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(stamp)) throw new Error(`--date must be YYYY-MM-DD, got ${stamp}`);
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required: the live catalogue lives in PostgreSQL');

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
const { rows } = await client.query('SELECT data FROM laptops ORDER BY seq');
await client.end();
if (!rows.length) throw new Error('the catalogue is empty - refusing to write an empty seed');

const laptops = rows.map((r) => r.data);
const prices = laptops.map((l) => Number(l.price));
const summary = {
  rows: laptops.length,
  min: Math.min(...prices),
  max: Math.max(...prices),
  total: prices.reduce((s, p) => s + p, 0),
};

const next = `${JSON.stringify(laptops, null, 2)}\n`;
let current = '';
try {
  current = await fs.readFile(seedPath, 'utf8');
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

let version = '';
try {
  version = (await fs.readFile(versionPath, 'utf8')).trim();
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

if (current === next) {
  console.log(`seed already matches the live catalogue (${summary.rows} rows, ${summary.min}-${summary.max}, total ${summary.total}); version left at ${version}`);
} else {
  await fs.writeFile(seedPath, next);
  // keep one "-prices-<date>" suffix: strip any previous one so repeated runs do not pile up
  const base = version.replace(/-prices-\d{4}-\d{2}-\d{2}$/, '') || 'catalogue';
  version = `${base}-prices-${stamp}`;
  await fs.writeFile(versionPath, `${version}\n`);
  console.log(`wrote ${summary.rows} rows to seed/laptops.seed.json (${summary.min}-${summary.max}, total ${summary.total}); catalogue.version is now ${version}`);
}
