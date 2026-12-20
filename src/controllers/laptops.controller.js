import { notFound } from '../utils/http-error.js';
import { laptopCreateSchema, laptopPatchSchema } from '../validators/laptop.schema.js';

export function createLaptopsController({ laptops }) {
  return {
    /**
     * Public catalogue.
     *   /api/laptops                     - the whole list (device page, compare, admin)
     *   /api/laptops?limit=24&offset=0   - one page, filtered and sorted in the database, plus the facet counts
     * `?all=1` (hidden / out-of-stock items too) is honoured for the admin only.
     */
    async list(req, res) {
      const wantsAll = req.query.all === '1' && req.user?.isAdmin;
      const limit = req.query.limit === undefined ? null : Math.min(Math.max(Number(req.query.limit) || 0, 1), 96);
      if (limit && !wantsAll) {
        const offset = Math.max(Number(req.query.offset) || 0, 0);
        const pick = (key) => (req.query[key] === undefined || req.query[key] === '' ? '' : String(req.query[key]));
        const num = (key) => (req.query[key] === undefined || req.query[key] === '' || Number.isNaN(Number(req.query[key])) ? null : Number(req.query[key]));
        const page = await laptops.page({
          filters: {
            q: pick('search'),
            type: pick('type'),
            brand: pick('brand'),
            ram: pick('ram'),
            storage: pick('storage'),
            cpu: pick('processor'),
            sort: req.query.sort === 'asc' || req.query.sort === 'desc' ? req.query.sort : '',
            min: num('min'),
            max: num('max'),
          },
          limit,
          offset,
        });
        return res.json(page);
      }
      res.json({ laptops: wantsAll ? await laptops.listAll() : await laptops.listPublic() });
    },

    /**
     * Did anything change? The app asks this on open and when it comes back to the foreground. Deliberately tiny
     * and never cached: a stale version would leave a customer looking at old prices.
     */
    async version(_req, res) {
      res.set('cache-control', 'no-store');
      if (typeof laptops.version === 'function') {
        const { count, version } = await laptops.version();
        return res.json({ version, count });
      }
      // repositories that cannot answer with one aggregate: hash the list itself, so a price or stock edit still
      // moves the version. The fields a customer reads are in it too, so a corrected model name, a spec or a photo
      // reaches a visitor holding the offline snapshot instead of leaving them on the old text. 933 rows is ~1 ms.
      const items = await laptops.listPublic();
      const text = items.map((l) => [
        l.id, l.price, l.inStock === false ? 0 : 1, l.brand, l.model, l.cpu, l.gpu, l.ram, l.storage, l.screen,
        l.notes, Array.isArray(l.images) ? l.images.join('|') : '',
      ].join(':')).sort().join(',');
      let h = 0;
      for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) | 0;
      return res.json({ version: `${items.length}-${(h >>> 0).toString(16)}`, count: items.length });
    },

    async get(req, res) {
      const item = req.user?.isAdmin
        ? (await laptops.listAll()).find((l) => l.id === req.params.id)
        : await laptops.getPublic(req.params.id);
      if (!item) throw notFound('Laptop not found.');
      res.json({ laptop: item });
    },

    // ---- admin only (guarded in the routes) ----

    async create(req, res) {
      const input = laptopCreateSchema.parse(req.body);
      res.status(201).json({ laptop: await laptops.create(input) });
    },

    /** Partial update, e.g. { "price": 21500 } or { "inStock": false }. */
    async patch(req, res) {
      const patch = laptopPatchSchema.parse(req.body);
      const updated = await laptops.update(req.params.id, patch);
      if (!updated) throw notFound('Laptop not found.');
      res.json({ laptop: updated });
    },

    async remove(req, res) {
      if (!(await laptops.remove(req.params.id))) throw notFound('Laptop not found.');
      res.status(204).end();
    },
  };
}
