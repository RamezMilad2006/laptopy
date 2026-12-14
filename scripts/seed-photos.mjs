#!/usr/bin/env node
/**
 * Loads a folder of catalogue photos into the database.
 *
 * The photos are NOT part of the archive (they are 17 MB, and the running site reads them from the images
 * table anyway). This script is how a fresh database gets filled: point it at the folder of .webp files and
 * it writes each one under the name the catalogue rows already point at.
 *
 *   DATABASE_URL=postgres://... npm run seed:photos
 *   DATABASE_URL=postgres://... npm run seed:photos -- --dir "/path/to/seed/photos"
 *   DATABASE_URL=postgres://... npm run seed:photos -- --force     (overwrite rows that already exist)
 *
 * A file is stored under its own file name, because that is what /uploads/<name> serves and what the
 * catalogue rows reference. Existing rows are left alone unless --force is given, so running it twice is safe.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const dir = path.resolve(value('dir', path.join(root, 'seed', 'photos')));
const force = flag('force');
const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is required (the photos live in the same database as the catalogue).');
  process.exit(1);
}

let names;
try {
  names = (await fs.readdir(dir)).filter((n) => TYPES[path.extname(n).toLowerCase()]);
} catch (err) {
  console.error(`Could not read ${dir}: ${err.message}`);
  process.exit(1);
}
if (!names.length) {
  console.error(`No .jpg / .png / .webp files in ${dir}.`);
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: databaseUrl, ssl: databaseUrl.includes('sslmode=require') ? { rejectUnauthorized: false } : undefined });
await pool.query(`CREATE TABLE IF NOT EXISTS images (
  name         text PRIMARY KEY,
  content_type text NOT NULL,
  data         bytea NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
)`);

let added = 0;
let updated = 0;
let skipped = 0;
let bytes = 0;
for (const name of names) {
  const type = TYPES[path.extname(name).toLowerCase()];
  const data = await fs.readFile(path.join(dir, name));
  const exists = await pool.query('SELECT 1 FROM images WHERE name = $1', [name]);
  if (exists.rowCount && !force) {
    skipped += 1;
    continue;
  }
  await pool.query(
    `INSERT INTO images (name, content_type, data) VALUES ($1, $2, $3)
     ON CONFLICT (name) DO UPDATE SET content_type = $2, data = $3`,
    [name, type, data],
  );
  if (exists.rowCount) updated += 1;
  else added += 1;
  bytes += data.length;
  if ((added + updated) % 50 === 0) process.stdout.write(`  ${added + updated}/${names.length}\r`);
}

const total = await pool.query('SELECT count(*)::int AS n, sum(length(data))::bigint AS b FROM images');
console.log(`\nfrom      ${dir}`);
console.log(`files     ${names.length} (${TYPES ? Object.keys(TYPES).join(', ') : ''})`);
console.log(`added     ${added}`);
console.log(`updated   ${updated}`);
console.log(`skipped   ${skipped}${skipped && !force ? ' (already in the database; --force overwrites)' : ''}`);
console.log(`written   ${bytes.toLocaleString('en-US')} bytes`);
console.log(`table now ${total.rows[0].n} photos, ${Number(total.rows[0].b).toLocaleString('en-US')} bytes`);
await pool.end();
