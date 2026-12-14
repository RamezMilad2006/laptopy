import { LAPTOP_DEFAULTS } from '../validators/laptop.schema.js';
import { photosSearchUrl } from './price-list.normalizer.js';

/** Fields exposed over the API (internal timestamps stay private). */
export const toDto = (l) => ({
  id: l.id,
  type: l.type ?? 'Laptop',
  brand: l.brand,
  model: l.model,
  price: l.price,
  cpu: l.cpu,
  ram: l.ram,
  storage: l.storage,
  screen: l.screen ?? '',
  gpu: l.gpu ?? '',
  battery: l.battery ?? '',
  weight: l.weight ?? '',
  notes: l.notes ?? '',
  description: l.description ?? '',
  os: l.os ?? '',
  color: l.color ?? '',
  ports: l.ports ?? '',
  warranty: l.warranty ?? '',
  images: l.images ?? [],
  // "View photos": only for a device that has no photos of its own. The owner's own link wins,
  // otherwise a Google Images search for the exact product name.
  photosUrl:
    (l.images ?? []).length > 0
      ? ''
      : l.photosUrl || photosSearchUrl({ brand: l.brand, model: l.model, type: l.type ?? 'Laptop' }),
  inStock: l.inStock !== false,
});

/**
 * The fields a catalogue card actually draws, and nothing else: the lean payload is what makes the first
 * card arrive in a fraction of the time. Everything else (battery, weight, ports, warranty, all photos)
 * comes from GET /api/laptops/:id when the customer opens the device.
 */
export const toCardDto = (l) => ({
  id: l.id,
  type: l.type ?? 'Laptop',
  brand: l.brand,
  model: l.model,
  price: l.price,
  cpu: l.cpu,
  ram: l.ram,
  storage: l.storage,
  screen: l.screen ?? '',
  gpu: l.gpu ?? '',
  notes: l.notes ?? '',
  images: (l.images ?? []).slice(0, 1),
  photosUrl: (l.images ?? []).length > 0 ? '' : l.photosUrl || photosSearchUrl({ brand: l.brand, model: l.model, type: l.type ?? 'Laptop' }),
});

/** Business rules around laptops. Input is already validated by the controller layer. */
export class LaptopService {
  constructor(repository, images) {
    this.repo = repository;
    this.images = images;
  }

  /** Laptops customers can see. */
  async listPublic() {
    return (await this.repo.list()).filter((l) => l.inStock !== false).map(toDto);
  }

  /** One page of the catalogue, filtered and sorted by the database, with the facet counts for the pills. */
  async page({ filters = {}, limit = 24, offset = 0 } = {}) {
    const [{ rows, total }, facets] = await Promise.all([
      this.repo.page({ filters, limit, offset }),
      this.repo.facets(),
    ]);
    return { items: rows.map(toCardDto), total, facets, limit, offset };
  }

  /** Everything, including hidden / out-of-stock items (admin only – enforced by the route). */
  async listAll() {
    return (await this.repo.list()).map(toDto);
  }

  async getPublic(id) {
    const item = await this.repo.get(id);
    return item && item.inStock !== false ? toDto(item) : null;
  }

  async create(input) {
    return toDto(await this.repo.create({ ...LAPTOP_DEFAULTS, ...input }));
  }

  async update(id, patch) {
    const before = await this.repo.get(id);
    const updated = await this.repo.update(id, patch);
    if (before && updated && patch.images) {
      // photos dropped from the list: delete the uploaded files that are no longer used
      const kept = new Set(updated.images ?? []);
      await this.images?.cleanup((before.images ?? []).filter((u) => !kept.has(u)));
    }
    return updated ? toDto(updated) : null;
  }

  /** Deletes a laptop together with its uploaded photos. */
  async remove(id) {
    const removed = await this.repo.remove(id);
    if (!removed) return false;
    await this.images?.cleanup(removed.images);
    return true;
  }
}
