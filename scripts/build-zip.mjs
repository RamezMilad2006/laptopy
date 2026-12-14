#!/usr/bin/env node
/**
 * Builds the deployable zip and refuses to finish if a secret or a build artefact got in.
 *
 * The source tree has a .env (local keys) and node_modules, and neither may ever ship. The exclusion list
 * below is the single place that decides what stays out, and the archive listing is checked afterwards, so a
 * mistake fails the build instead of reaching the shop owner.
 *
 *   npm run build:zip            -> /downloads/laptopy-store-alsahaba-918.zip
 *   npm run build:zip -- --out /path/file.zip
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outFlag = args.indexOf('--out');
const out = outFlag >= 0 ? path.resolve(args[outFlag + 1]) : '/downloads/laptopy-store-alsahaba-918.zip';

/** Never shipped: secrets, dependencies, local state, logs. */
const EXCLUDE = [
  '.env',
  '.env.*.local',
  'node_modules/*',
  '.git/*',
  '.vault/*',
  'uploads/*',
  'data/uploads/*',
  // 591 catalogue photos, 17.2 MB: the running site reads them from the images table, and a fresh database
  // is filled from a folder he keeps with `npm run seed:photos`
  'seed/photos/*',
  '*.log',
  '.DS_Store',
];

/** Anything matching this in the finished archive is a build failure. */
const FORBIDDEN = [/(^|\/)\.env$/, /(^|\/)node_modules\//, /(^|\/)\.git\//, /(^|\/)\.vault\//, /\.log$/, /(^|\/)seed\/photos\//];
/** Anything bigger than this in the archive is almost certainly photo bytes that should not be there. */
const MAX_ENTRY_BYTES = 800_000;

const zipArgs = ['-rq', out, '.', ...EXCLUDE.flatMap((p) => ['-x', p])];
fs.rmSync(out, { force: true });
execFileSync('zip', zipArgs, { cwd: root, stdio: 'inherit' });

const listing = execFileSync('unzip', ['-Z1', out], { encoding: 'utf8' }).split('\n').filter(Boolean);
const bad = listing.filter((entry) => FORBIDDEN.some((re) => re.test(entry)));
const gitignore = fs.existsSync(path.join(root, '.gitignore')) ? fs.readFileSync(path.join(root, '.gitignore'), 'utf8') : '';
const gitignoreCoversEnv = /^\.env$/m.test(gitignore);
const size = fs.statSync(out).size;

console.log(`archive   ${out}`);
console.log(`files     ${listing.length}`);
console.log(`size      ${size.toLocaleString('en-US')} bytes`);
console.log(`.env      ${listing.some((e) => /(^|\/)\.env$/.test(e)) ? 'PRESENT' : 'absent'}`);
console.log(`gitignore ${gitignoreCoversEnv ? 'covers .env' : 'DOES NOT COVER .env'}`);

if (bad.length) {
  console.error(`\nRefusing to ship: ${bad.length} forbidden entries, e.g. ${bad.slice(0, 5).join(', ')}`);
  process.exit(1);
}
const heavy = listing.filter((entry) => {
  try { return fs.statSync(path.join(root, entry)).size > MAX_ENTRY_BYTES; } catch { return false; }
});
if (heavy.length) {
  console.error(`\nRefusing to ship: ${heavy.length} oversized entries, e.g. ${heavy.slice(0, 3).join(', ')}`);
  process.exit(1);
}
if (!gitignoreCoversEnv) {
  console.error('\nRefusing to ship: .gitignore does not list .env');
  process.exit(1);
}
console.log('ok: no .env, no node_modules, no .git, no logs');
