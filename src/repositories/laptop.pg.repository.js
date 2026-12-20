import fs from 'node:fs/promises';
import { migrate, newId } from './laptop-record.js';
import { readSeedCatalogue, readSeedVersion } from './seed-version.js';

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
/** WHERE clause for the catalogue page: every filter is applied by PostgreSQL, never in the browser. */
function catalogueWhere(filters) {
  const parts = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    parts.push(sql.replace('{{p}}', `$${params.length}`));
  };

  const q = String(filters.q ?? '').trim();
  if (q) {
    add(
      `(COALESCE(data->>'brand','') || ' ' || COALESCE(data->>'model','') || ' ' || COALESCE(data->>'cpu','') || ' ' ||
        COALESCE(data->>'ram','') || ' ' || COALESCE(data->>'storage','') || ' ' || COALESCE(data->>'gpu','') || ' ' ||
        COALESCE(data->>'type','')) ILIKE {{p}}`,
      `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`,
    );
  }
  if (filters.type) add(`COALESCE(data->>'type','Laptop') = {{p}}`, filters.type);
  if (filters.brand) add(`data->>'brand' = {{p}}`, filters.brand);
  if (filters.ram) {
    add(`(regexp_match(COALESCE(data->>'ram',''), '(\\d+(?:\\.\\d+)?)'))[1]::numeric = {{p}}`, Number(filters.ram));
  }
  if (filters.storage) {
    add(
      `(CASE WHEN COALESCE(data->>'storage','') ~* 'tb'
             THEN (regexp_match(COALESCE(data->>'storage',''), '(\\d+(?:\\.\\d+)?)'))[1]::numeric * 1024
             ELSE (regexp_match(COALESCE(data->>'storage',''), '(\\d+(?:\\.\\d+)?)'))[1]::numeric END) = {{p}}`,
      Number(filters.storage),
    );
  }
  if (filters.cpu) {
    add(
      `(CASE WHEN COALESCE(data->>'cpu','') ~* '(amd|ryzen|athlon)' THEN 'AMD'
             WHEN COALESCE(data->>'cpu','') ~* '(intel|core|xeon|celeron|pentium|ultra)' THEN 'Intel'
             ELSE '' END) = {{p}}`,
      filters.cpu,
    );
  }
  if (filters.min != null) add(`(data->>'price')::numeric >= {{p}}`, Number(filters.min));
  if (filters.max != null) add(`(data->>'price')::numeric <= {{p}}`, Number(filters.max));
  return { where: parts.join(' AND '), params };
}

export class PgLaptopRepository {
  #pool;
  #seedPath;
  #seedVersionPath;

  #seedOnBoot;

  constructor({ pool, seedPath, seedVersionPath, seedOnBoot = false }) {
    this.#pool = pool;
    this.#seedPath = seedPath;
    this.#seedVersionPath = seedVersionPath;
    this.#seedOnBoot = seedOnBoot;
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

      // A normal boot reads NOTHING from disk: loading seed/ into the database is a deliberate, one-off action
      // (SEED_CATALOGUE=true), so the running site is fed by PostgreSQL alone.
      if (!this.#seedOnBoot) return;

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

      // A different catalogue in seed/ replaces the stored one completely (it is never merged with it),
      // so deploying the project is enough to swap the whole catalogue - old devices are deleted here.
      const seedVersion = await readSeedVersion(this.#seedVersionPath);
      if (seedVersion) {
        const stored = await db.query("SELECT value FROM meta WHERE key = 'catalogue_version'");
        if ((stored.rows[0]?.value ?? '') !== seedVersion) {
          const seed = await readSeedCatalogue(this.#seedPath);
          if (seed) {
            await db.query('DELETE FROM laptops');
            await this.#insertMany(db, seed.map(migrate));
            await db.query(
              "INSERT INTO meta (key, value) VALUES ('catalogue_version', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
              [seedVersion],
            );
          }
        }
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

  /**
   * A cheap fingerprint of the whole catalogue: row count, the highest sequence and a checksum over the fields a
   * customer actually sees. One aggregate query, no payload, so the app can ask "did anything change?" on every open
   * and foreground. Any insert, delete, price edit or stock change moves it, and so does a corrected model name, a
   * spec or a photo: a visitor holding the offline snapshot has to see the correction, not the old text.
   */
  async version() {
    const { rows } = await this.#pool.query(`SELECT count(*)::int AS n,
        COALESCE(max(seq), 0)::text AS seq,
        COALESCE(md5(string_agg(id
          || ':' || COALESCE(data->>'price', '') || ':' || COALESCE(data->>'inStock', '')
          || ':' || COALESCE(data->>'brand', '') || ':' || COALESCE(data->>'model', '')
          || ':' || COALESCE(data->>'cpu', '') || ':' || COALESCE(data->>'gpu', '')
          || ':' || COALESCE(data->>'ram', '') || ':' || COALESCE(data->>'storage', '')
          || ':' || COALESCE(data->>'screen', '') || ':' || COALESCE(data->>'notes', '')
          || ':' || COALESCE((data->'images')::text, ''), ',' ORDER BY id)), 'empty') AS hash
      FROM laptops`);
    const row = rows[0] ?? { n: 0, seq: '0', hash: 'empty' };
    return { count: row.n, version: `${row.n}-${row.seq}-${String(row.hash).slice(0, 16)}` };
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

  /**
   * One page of the public catalogue. Filtering, search and sorting all happen in PostgreSQL: the browser
   * only ever receives the page it is about to draw, never the 918-row catalogue.
   *
   * `filters` mirrors what the shop's pills and search box do, using the same rules the client used to apply
   * in memory (first number in the RAM / storage text, "TB" counted as 1024, Intel or AMD from the CPU name).
   */
  async page({ filters = {}, limit = 24, offset = 0 } = {}) {
    const { where, params } = catalogueWhere(filters);
    const order = filters.sort === 'asc' ? 'price ASC, seq ASC' : filters.sort === 'desc' ? 'price DESC, seq ASC' : 'seq ASC';
    const { rows } = await this.#pool.query(
      `WITH pub AS (
         SELECT id, seq, data, (data->>'price')::numeric AS price
         FROM laptops
         WHERE COALESCE((data->>'inStock')::boolean, true) = true
       )
       SELECT id, data, count(*) OVER () AS total
       FROM pub
       ${where ? `WHERE ${where}` : ''}
       ORDER BY ${order}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );
    let total = rows.length ? Number(rows[0].total) : 0;
    if (!rows.length && offset > 0) {
      // an offset past the end returns no rows, so count(*) OVER () has nothing to ride on: ask for the total
      const counted = await this.#pool.query(
        `SELECT count(*)::int AS total FROM laptops
         WHERE COALESCE((data->>'inStock')::boolean, true) = true${where ? ` AND ${where}` : ''}`,
        params,
      );
      total = counted.rows[0].total;
    }
    return { rows: rows.map((r) => r.data), total };
  }

  /** Counts per brand / type / RAM / storage / CPU brand over the whole public catalogue, for the filter pills. */
  async facets() {
    const { rows } = await this.#pool.query(`
      WITH pub AS (
        SELECT data->>'brand' AS brand,
               COALESCE(data->>'type', 'Laptop') AS type,
               (regexp_match(COALESCE(data->>'ram', ''), '(\\d+(?:\\.\\d+)?)'))[1]::numeric AS ram_gb,
               CASE WHEN COALESCE(data->>'storage', '') ~* 'tb'
                    THEN (regexp_match(COALESCE(data->>'storage', ''), '(\\d+(?:\\.\\d+)?)'))[1]::numeric * 1024
                    ELSE (regexp_match(COALESCE(data->>'storage', ''), '(\\d+(?:\\.\\d+)?)'))[1]::numeric END AS storage_gb,
               CASE WHEN COALESCE(data->>'cpu', '') ~* '(amd|ryzen|athlon)' THEN 'AMD'
                    WHEN COALESCE(data->>'cpu', '') ~* '(intel|core|xeon|celeron|pentium|ultra)' THEN 'Intel'
                    ELSE '' END AS cpu_brand,
               (data->>'price')::numeric AS price
        FROM laptops
        WHERE COALESCE((data->>'inStock')::boolean, true) = true
      )
      SELECT 'brand' AS kind, brand AS key, count(*)::int AS n FROM pub GROUP BY brand
      UNION ALL SELECT 'type', type, count(*)::int FROM pub GROUP BY type
      UNION ALL SELECT 'ram', ram_gb::text, count(*)::int FROM pub WHERE ram_gb IS NOT NULL GROUP BY ram_gb
      UNION ALL SELECT 'storage', storage_gb::text, count(*)::int FROM pub WHERE storage_gb IS NOT NULL GROUP BY storage_gb
      UNION ALL SELECT 'cpu', cpu_brand, count(*)::int FROM pub WHERE cpu_brand <> '' GROUP BY cpu_brand
      UNION ALL SELECT 'total', 'all', count(*)::int FROM pub
      UNION ALL SELECT 'price', 'min', min(price)::float8 FROM pub
      UNION ALL SELECT 'price', 'max', max(price)::float8 FROM pub
    `);
    const facets = { brand: {}, type: {}, ram: {}, storage: {}, cpu: {}, total: 0, priceMin: 0, priceMax: 0 };
    for (const r of rows) {
      if (r.kind === 'brand') facets.brand[r.key] = r.n;
      else if (r.kind === 'type') facets.type[r.key] = r.n;
      else if (r.kind === 'ram') facets.ram[r.key] = r.n;
      else if (r.kind === 'storage') facets.storage[r.key] = r.n;
      else if (r.kind === 'cpu') facets.cpu[r.key] = r.n;
      else if (r.kind === 'total') facets.total = r.n;
      else if (r.kind === 'price' && r.key === 'min') facets.priceMin = r.n ?? 0;
      else if (r.kind === 'price' && r.key === 'max') facets.priceMax = r.n ?? 0;
    }
    return facets;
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
