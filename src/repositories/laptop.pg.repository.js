import fs from 'node:fs/promises';
import { migrate, newId } from './laptop.repository.js';

const clone = (v) => structuredClone(v);
const LOCK_KEY = 727_001; // advisory lock so several cold-starting instances do not create / seed at the same moment

/**
 * PostgreSQL persistence for laptops. Same public interface as the JSON-file LaptopRepository
 * (list / get / create / update / updateWith / remove / apply), so nothing else in the app changes.
 *
 * Every laptop is one row: id + the whole record as JSONB, so adding a new spec field never needs a migration.
 * It is stateless on purpose: nothing is cached in memory, which keeps several serverless instances consistent.
 * Read-modify-write operations run in a transaction with SELECT ... FOR UPDATE, so overlapping requests cannot lose updates.
 */
export class PgLaptopRepository {
  #pool;
  #seedPath;

  constructor({ pool, seedPath }) {
    this.#pool = pool;
    this.#seedPath = seedPath;
  }

  async init() {
    await this.#tx(async (db) => {
      await db.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
      await db.query(`CREATE TABLE IF NOT EXISTS laptops (
        id   text PRIMARY KEY,
        seq  bigserial NOT NULL,
        data jsonb NOT NULL
      )`);
      await db.query('CREATE TABLE IF NOT EXISTS meta (key text PRIMARY KEY, value text NOT NULL)');

      // The starting catalogue is loaded ONCE (first start). Deleting every laptop later never brings it back.
      const seeded = await db.query("SELECT 1 FROM meta WHERE key = 'seeded'");
      if (seeded.rowCount === 0) {
        const { rows } = await db.query('SELECT count(*)::int AS n FROM laptops');
        if (rows[0].n === 0) {
          let seed = [];
          try {
            seed = JSON.parse(await fs.readFile(this.#seedPath, 'utf8')).map(migrate);
          } catch (err) {
            if (err.code !== 'ENOENT') throw err;
          }
          await this.#insertMany(db, seed);
        }
        await db.query("INSERT INTO meta (key, value) VALUES ('seeded', 'yes') ON CONFLICT DO NOTHING");
      }
    });
    return this;
  }

  async list() {
    const { rows } = await this.#pool.query('SELECT data FROM laptops ORDER BY seq');
    return rows.map((r) => r.data);
  }

  async get(id) {
    const { rows } = await this.#pool.query('SELECT data FROM laptops WHERE id = $1', [id]);
    return rows[0]?.data ?? null;
  }

  async create(data) {
    const now = new Date().toISOString();
    const item = { id: newId(), ...data, createdAt: now, updatedAt: now };
    await this.#pool.query('INSERT INTO laptops (id, data) VALUES ($1, $2::jsonb)', [item.id, JSON.stringify(item)]);
    return clone(item);
  }

  update(id, patch) {
    return this.updateWith(id, (current) => ({ ...current, ...patch }));
  }

  /** Read-modify-write one laptop inside a transaction. `change` receives a copy and returns the new version (it may throw). */
  updateWith(id, change) {
    return this.#tx(async (db) => {
      const { rows } = await db.query('SELECT data FROM laptops WHERE id = $1 FOR UPDATE', [id]);
      if (rows.length === 0) return null;
      const updated = { ...change(clone(rows[0].data)), id, updatedAt: new Date().toISOString() };
      await db.query('UPDATE laptops SET data = $2::jsonb WHERE id = $1', [id, JSON.stringify(updated)]);
      return clone(updated);
    });
  }

  /** Deletes a laptop and returns it (so callers can clean up its photos), or null if it does not exist. */
  async remove(id) {
    const { rows } = await this.#pool.query('DELETE FROM laptops WHERE id = $1 RETURNING data', [id]);
    return rows[0]?.data ?? null;
  }

  /** Applies many changes in ONE transaction (used by the Excel import): all of it happens, or none of it. */
  apply({ create = [], update = [], removeIds = [] }) {
    return this.#tx(async (db) => {
      const now = new Date().toISOString();

      const removed = removeIds.length
        ? (await db.query('DELETE FROM laptops WHERE id = ANY($1::text[]) RETURNING data', [removeIds])).rows.map((r) => r.data)
        : [];

      let updated = 0;
      if (update.length) {
        const ids = update.map((u) => u.id);
        const { rows } = await db.query('SELECT data FROM laptops WHERE id = ANY($1::text[]) FOR UPDATE', [ids]);
        const current = new Map(rows.map((r) => [r.data.id, r.data]));
        const merged = [];
        for (const { id, patch } of update) {
          const before = current.get(id);
          if (!before) continue;
          merged.push({ id, data: { ...before, ...patch, id, updatedAt: now } });
        }
        if (merged.length) {
          await db.query(
            'UPDATE laptops l SET data = v.data FROM jsonb_to_recordset($1::jsonb) AS v(id text, data jsonb) WHERE l.id = v.id',
            [JSON.stringify(merged)],
          );
        }
        updated = merged.length;
      }

      const created = create.map((data) => ({ id: newId(), ...data, createdAt: now, updatedAt: now }));
      await this.#insertMany(db, created);

      return { created: created.length, updated, removed };
    });
  }

  async close() {
    await this.#pool.end();
  }

  async #insertMany(db, items) {
    if (!items.length) return;
    await db.query(
      `INSERT INTO laptops (id, data)
       SELECT x.value->>'id', x.value FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS x(value, ord) ORDER BY x.ord`,
      [JSON.stringify(items)],
    );
  }

  async #tx(fn) {
    const db = await this.#pool.connect();
    try {
      await db.query('BEGIN');
      const result = await fn(db);
      await db.query('COMMIT');
      return result;
    } catch (err) {
      await db.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      db.release();
    }
  }
}
