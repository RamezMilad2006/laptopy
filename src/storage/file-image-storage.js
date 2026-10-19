import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../utils/logger.js';

/** Photos kept as files in DATA_DIR/uploads (local computer, or a host with a permanent disk). */
export class FileImageStorage {
  constructor({ dir }) {
    this.dir = dir;
  }

  async init() {
    await fs.mkdir(this.dir, { recursive: true });
    return this;
  }

  async put(name, buffer) {
    await fs.writeFile(path.join(this.dir, name), buffer);
  }

  async remove(name) {
    const file = path.join(this.dir, path.basename(name));
    try {
      await fs.unlink(file);
    } catch (err) {
      if (err.code !== 'ENOENT') logger.warn('Could not delete photo', file, err.message);
    }
  }

  /** Serves GET /uploads/<name>. */
  mount(app) {
    app.use('/uploads', express.static(this.dir, { maxAge: '7d', index: false, dotfiles: 'deny' }));
  }
}
