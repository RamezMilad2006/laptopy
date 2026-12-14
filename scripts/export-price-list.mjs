#!/usr/bin/env node
/**
 * Exports the live catalogue as an Excel sheet in the exact shape the admin importer reads, so the owner
 * holds a price list that matches the site. Importing this file writes the same prices back - it can never
 * put old numbers over a price change.
 *
 * Usage: DATABASE_URL=... node scripts/export-price-list.mjs [--out FILE] [--date YYYY-MM-DD]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { COLUMNS } from '../src/services/laptop-import.service.js';

const root = path.resolve(import.meta.dirname, '..');
const argOf = (flag, fallback) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const stamp = argOf('--date', new Date().toISOString().slice(0, 10));
if (!/^\d{4}-\d{2}-\d{2}$/.test(stamp)) throw new Error(`--date must be YYYY-MM-DD, got ${stamp}`);
const out = path.resolve(argOf('--out', path.join(root, `laptopy-price-list-${stamp}.xlsx`)));
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required: the live catalogue lives in PostgreSQL');

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
const { rows } = await client.query('SELECT data FROM laptops ORDER BY seq');
await client.end();
const laptops = rows.map((r) => r.data);
if (!laptops.length) throw new Error('the catalogue is empty - refusing to write an empty sheet');

const cell = (l, key) => {
  if (key === 'images') return (l.images ?? []).join(' ');
  if (key === 'inStock') return l.inStock === false ? 'no' : 'yes';
  const v = l[key];
  return v === null || v === undefined ? '' : v;
};

const workbook = new ExcelJS.Workbook();
workbook.creator = 'Laptopy';
const sheet = workbook.addWorksheet('Laptops', { views: [{ state: 'frozen', ySplit: 1 }] });
sheet.columns = COLUMNS.map((c) => ({ header: c.title, key: c.key, width: Math.max(12, c.title.length + 6) }));
for (const l of laptops) sheet.addRow(Object.fromEntries(COLUMNS.map((c) => [c.key, cell(l, c.key)])));
const header = sheet.getRow(1);
header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14264D' } };
sheet.getColumn('model').width = 24;
sheet.getColumn('cpu').width = 26;
sheet.getColumn('description').width = 40;
sheet.getColumn('images').width = 50;
sheet.getColumn('price').numFmt = '0';

const prices = laptops.map((l) => Number(l.price));
const about = workbook.addWorksheet('About');
about.columns = [{ width: 26 }, { width: 70 }];
about.addRow(['Laptopy price list']).font = { bold: true, size: 14 };
about.addRow(['Taken from the live catalogue on', stamp]);
about.addRow(['Devices', laptops.length]);
about.addRow(['Price range', `${Math.min(...prices).toLocaleString('en-US')} - ${Math.max(...prices).toLocaleString('en-US')} EGP`]);
about.addRow(['Total of all prices', prices.reduce((s, p) => s + p, 0).toLocaleString('en-US')]);
about.addRow([]);
about.addRow(['Prices already include', 'the December 2026 raise: under 23,000 +500, 23,000 to 49,999 +1,000, 50,000 and above +1,200']);
about.addRow(['Importing this file', 'writes these same prices back, so it cannot undo the raise']);
about.addRow(['Sheet to import', 'the first sheet, "Laptops"']);

await fs.writeFile(out, Buffer.from(await workbook.xlsx.writeBuffer()));
console.log(JSON.stringify({ file: out, rows: laptops.length, min: Math.min(...prices), max: Math.max(...prices), total: prices.reduce((s, p) => s + p, 0) }));
