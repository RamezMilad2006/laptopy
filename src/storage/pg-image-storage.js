import sharp from 'sharp';
import { logger } from '../utils/logger.js';

const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
/** Widths a card or a thumbnail may ask for. Anything else is ignored, so nobody can make the server resize on demand. */
const WIDTHS = new Set([240, 340, 480, 680, 960]);
/** Resized copies, kept in memory: the files never change, so a cache hit is always correct. */
const resized = new Map();
const RESIZED_MAX = 300;
const SAFE_NAME = /^[A-Za-z0-9._-]+\.(jpg|png|webp)$/;

/**
 * Photos kept inside the same PostgreSQL database as the laptops (table `images`).
 * This is what makes uploads permanent on hosts with no writable disk (Vercel, Render free...).
 * File names are random and never change, so browsers and the CDN can cache them for a long time.
 */
export class PgImageStorage {
  constructor({ pool }) {
    this.pool = pool;
  }

  async init() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS images (
      name         text PRIMARY KEY,
      content_type text NOT NULL,
      data         bytea NOT NULL,
      created_at   timestamptz NOT NULL DEFAULT now()
    )`);
    return this;
  }

  async put(name, buffer, type) {
    await this.pool.query(
      'INSERT INTO images (name, content_type, data) VALUES ($1, $2, $3) ON CONFLICT (name) DO UPDATE SET content_type = $2, data = $3',
      [name, TYPES[type] ?? 'application/octet-stream', buffer],
    );
  }

  async remove(name) {
    try {
      await this.pool.query('DELETE FROM images WHERE name = $1', [name]);
    } catch (err) {
      logger.warn('Could not delete photo', name, err.message);
    }
  }

  /** Serves GET /uploads/<name> from the database. */
  mount(app) {
    app.get('/uploads/:name', async (req, res, next) => {
      const { name } = req.params;
      if (!SAFE_NAME.test(name)) return res.status(404).end();
      const width = Number(req.query.w);
      try {
        if (WIDTHS.has(width)) {
          const key = `${name}@${width}`;
          let hit = resized.get(key);
          if (!hit) {
            const { rows } = await this.pool.query('SELECT data FROM images WHERE name = $1', [name]);
            if (rows.length === 0) return next();
            // a phone draws the card photo in a 168px box: send 340px, not the 1200px original
            hit = await sharp(rows[0].data).resize({ width, withoutEnlargement: true }).webp({ quality: 74 }).toBuffer();
            if (resized.size >= RESIZED_MAX) resized.delete(resized.keys().next().value);
            resized.set(key, hit);
          }
          res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=604800, s-maxage=604800, immutable' });
          return res.send(hit);
        }
        const { rows } = await this.pool.query('SELECT content_type, data FROM images WHERE name = $1', [name]);
        // not uploaded to the database: let the next handler try (the catalogue photos in seed/photos)
        if (rows.length === 0) return next();
        res.set({
          'Content-Type': rows[0].content_type,
          'Cache-Control': 'public, max-age=604800, s-maxage=604800, immutable',
        });
        res.send(rows[0].data);
      } catch (err) {
        next(err);
      }
    });
  }
}
