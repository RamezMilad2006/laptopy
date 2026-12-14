import fs from 'node:fs/promises';

/**
 * The version of the catalogue that ships in `seed/` (the file `seed/catalogue.version`).
 *
 * The owner replaces his whole catalogue from time to time (a new price list with different devices).
 * When that version string changes, the stored catalogue is replaced by the new seed on the next start,
 * so pushing the project to the host is enough - nobody has to delete the old products by hand.
 */
export async function readSeedVersion(versionPath) {
  if (!versionPath) return '';
  try {
    return (await fs.readFile(versionPath, 'utf8')).trim();
  } catch (err) {
    if (err.code === 'ENOENT') return '';
    throw err;
  }
}

/** Reads the seed catalogue, or null when the file is not there. */
export async function readSeedCatalogue(seedPath) {
  try {
    return JSON.parse(await fs.readFile(seedPath, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}
