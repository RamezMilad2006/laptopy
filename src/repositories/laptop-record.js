import crypto from 'node:crypto';

/** Pure helpers shared by the PostgreSQL repository and the tests: no file system, no database. */
export const clone = (v) => structuredClone(v);
export const newId = () => `l_${crypto.randomBytes(5).toString('hex')}`;

/** Older data stored one `image`; the catalogue now keeps a list of `images`. */
export function migrate(laptop) {
  if (!('image' in laptop)) return laptop;
  const { image, ...rest } = laptop;
  return { ...rest, images: rest.images ?? (image ? [image] : []) };
}
