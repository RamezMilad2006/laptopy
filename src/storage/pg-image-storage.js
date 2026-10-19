import { logger } from '../utils/logger.js';

const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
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
      try {
        const { rows } = await this.pool.query('SELECT content_type, data FROM images WHERE name = $1', [name]);
        if (rows.length === 0) return res.status(404).end();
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
