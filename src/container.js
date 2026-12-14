import { loadStoreInfo } from './config/store.js';
import { createAdvisorController } from './controllers/advisor.controller.js';
import { createAuthController } from './controllers/auth.controller.js';
import { createConfigController } from './controllers/config.controller.js';
import { createLaptopImagesController } from './controllers/laptop-images.controller.js';
import { createLaptopImportController } from './controllers/laptop-import.controller.js';
import { createLaptopsController } from './controllers/laptops.controller.js';
import { createRateLimiters } from './middleware/rate-limit.middleware.js';
import { AnthropicProvider } from './providers/anthropic.provider.js';
import { createOpenAiCompatProvider } from './providers/openai-compat.provider.js';
import { createPool } from './db/pool.js';
import { PgLaptopRepository } from './repositories/laptop.pg.repository.js';
import { PgImageStorage } from './storage/pg-image-storage.js';
import { AdvisorService } from './services/advisor.service.js';
import { createGoogleAuthService } from './services/google-auth.service.js';
import { LaptopImageService } from './services/laptop-image.service.js';
import { LaptopImportService } from './services/laptop-import.service.js';
import { LaptopService } from './services/laptop.service.js';
import { LocalAdvisor } from './services/local-advisor.service.js';
import { createSessionService } from './services/session.service.js';

/**
 * Composition root: the only place that creates and wires the app's building blocks.
 * Anything with side effects (storage, Google, AI) can be replaced through `overrides`,
 * which is how the automated tests run without network access.
 */
export async function createContainer({ config, overrides = {} }) {
  const store = await loadStoreInfo(config.storeConfigPath);

  // PostgreSQL is the ONLY store: laptops and photos both live there. There is no JSON-file, sqlite or
  // in-memory fallback - DATABASE_URL is required at boot (config/index.js throws without it), so the app
  // can never come up serving a catalogue from a local file. Tests pass repository/storage doubles through
  // `overrides`, which is the only way those are ever used.
  const needsPool = !(overrides.repository && overrides.storage);
  const pool = needsPool ? await createPool(config.databaseUrl) : null;

  const repository =
    overrides.repository ??
    await new PgLaptopRepository({
      pool,
      seedPath: config.seedPath,
      seedVersionPath: config.seedVersionPath,
      seedOnBoot: config.seedOnBoot,
    }).init();

  // AI providers, in order: Anthropic if a key exists, then any OpenAI-compatible free tier
  // (AI_BASE_URL + AI_API_KEY + AI_MODEL), then null -> the rule-based advisor answers everything.
  const provider =
    overrides.provider !== undefined
      ? overrides.provider
      : config.anthropicApiKey
        ? new AnthropicProvider({ apiKey: config.anthropicApiKey, model: config.anthropicModel })
        : createOpenAiCompatProvider(config);

  const googleAuth =
    overrides.googleAuth !== undefined
      ? overrides.googleAuth
      : config.googleClientId
        ? createGoogleAuthService(config.googleClientId)
        : null;

  const storage = overrides.storage ?? new PgImageStorage({ pool });
  const images = await new LaptopImageService({ repository, storage }).init();
  const laptops = new LaptopService(repository, images);
  const importer = new LaptopImportService({ repository, images });
  const advisor = new AdvisorService({
    provider,
    local: new LocalAdvisor({ currency: store.currency }),
    storeName: store.name,
    currency: store.currency,
  });
  const sessions = createSessionService(config);

  return {
    config,
    store,
    storage,
    services: { laptops, advisor, sessions },
    limiters: createRateLimiters(overrides.rateLimits),
    controllers: {
      config: createConfigController({ config, store, advisor }),
      auth: createAuthController({ config, sessions, googleAuth }),
      laptops: createLaptopsController({ laptops }),
      images: createLaptopImagesController({ images }),
      importer: createLaptopImportController({ importer }),
      advisor: createAdvisorController({ advisor, laptops }),
    },
  };
}
