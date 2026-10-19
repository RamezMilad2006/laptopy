/**
 * Creates the PostgreSQL connection pool (works with Neon, Supabase, Vercel Postgres, Render, a local server...).
 * `pg` is loaded only when DATABASE_URL is set, so the file-based mode needs no database driver at all.
 */
export async function createPool(connectionString) {
  const { default: pg } = await import('pg');
  const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(connectionString) || /sslmode=disable/.test(connectionString);
  return new pg.Pool({
    connectionString,
    // serverless: every warm instance keeps only a few connections, so a traffic spike cannot exhaust the database
    max: process.env.VERCEL ? 3 : 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });
}
