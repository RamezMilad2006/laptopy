import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { logger } from '../utils/logger.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters').optional(),
  GOOGLE_CLIENT_ID: z.string().min(10).optional(),
  DATABASE_URL: z.string().min(10).optional(),
  ADMIN_EMAIL: z.string().email().default('ramezmilab@gmail.com'),
  ANTHROPIC_API_KEY: z.string().min(10).optional(),
  ANTHROPIC_MODEL: z.string().min(3).default('claude-haiku-5-5'),
  // any provider that speaks the OpenAI chat-completions API (free tiers: Google AI Studio, Groq,
  // OpenRouter, Mistral, Cerebras, Cloudflare). AI_MODEL is required because model ids are provider specific.
  AI_BASE_URL: z.string().url().optional(),
  AI_API_KEY: z.string().min(8).optional(),
  AI_MODEL: z.string().min(2).optional(),
  // tried in order when a model answers 429/503. The defaults are Gemini's fast, high-volume models, so a busy
  // minute recovers without anyone touching the dashboard.
  AI_FALLBACK_MODELS: z.string().optional(),
  SEED_CATALOGUE: z.string().optional(),
  SEED_FILE: z.string().optional(),
  ALLOWED_ORIGINS: z.string().default(''),
  TRUST_PROXY: flag,
  DEV_AUTH: flag,
});

/**
 * Parses and validates environment variables into a frozen config object.
 * Empty values (`KEY=`) are treated as "not set".
 */
export function loadConfig(env = process.env) {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  const e = parsed.data;
  const isProd = e.NODE_ENV === 'production';

  if (isProd && !e.SESSION_SECRET) {
    throw new Error('SESSION_SECRET is required in production (use: openssl rand -hex 32).');
  }
  if (isProd && e.DEV_AUTH) {
    throw new Error('DEV_AUTH must never be enabled in production.');
  }

  // The catalogue and the photos live in PostgreSQL only. Without a connection string the app must refuse to
  // start instead of quietly falling back to a local file, so this is checked in every environment.
  if (!e.DATABASE_URL) {
    throw new Error(
      'DATABASE_URL is required: the catalogue and the photos are stored in PostgreSQL only, there is no local-file fallback. ' +
        'Create a free Postgres database (Neon / Supabase) and put its connection string in DATABASE_URL.',
    );
  }

  let sessionSecret = e.SESSION_SECRET;
  if (!sessionSecret) {
    sessionSecret = crypto.randomBytes(32).toString('hex');
    if (e.NODE_ENV !== 'test') {
      logger.warn('SESSION_SECRET not set – using a random one (sessions reset on every restart).');
    }
  }

  const seedPath = e.SEED_FILE ? path.resolve(e.SEED_FILE) : path.join(rootDir, 'seed', 'laptops.seed.json');

  return Object.freeze({
    env: e.NODE_ENV,
    isProd,
    port: e.PORT,
    sessionSecret,
    googleClientId: e.GOOGLE_CLIENT_ID ?? null,
    databaseUrl: e.DATABASE_URL ?? null,
    adminEmail: e.ADMIN_EMAIL.trim().toLowerCase(),
    anthropicApiKey: e.ANTHROPIC_API_KEY ?? null,
    anthropicModel: e.ANTHROPIC_MODEL,
    aiBaseUrl: e.AI_BASE_URL ?? null,
    aiApiKey: e.AI_API_KEY ?? null,
    aiModel: e.AI_MODEL ?? null,
    // gemini-helium and gemini-3.5-flash-lite are free of charge on the free tier; gemini-4-neon is not, so it
    // answers 400 for a free-tier key and would end the chain without an answer.
    aiFallbackModels: (e.AI_FALLBACK_MODELS ?? 'gemini-helium,gemini-3.5-flash-lite').split(',').map((s) => s.trim()).filter(Boolean),
    aiReasoningEffort: e.AI_REASONING_EFFORT ?? null, // low | medium | high; low keeps a free-tier answer fast
    allowedOrigins: e.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    trustProxy: e.TRUST_PROXY,
    devAuth: e.DEV_AUTH,
    rootDir,
    publicDir: path.join(rootDir, 'public'),
    sharedDir: path.join(rootDir, 'shared'),
    storeConfigPath: path.join(rootDir, 'config', 'store.json'),
    seedPath,
    // version of the catalogue in seed/ (next to the seed file): a changed version replaces the stored catalogue
    seedVersionPath: path.join(path.dirname(seedPath), 'catalogue.version'),
    // Only a deliberate seed run reads the catalogue file: `SEED_CATALOGUE=true npm start` loads seed/ into
    // PostgreSQL (first start, or a changed seed/catalogue.version). A normal boot reads nothing from disk.
    seedOnBoot: e.SEED_CATALOGUE === 'true',
  });
}
