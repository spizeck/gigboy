import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL environment variable is required.');
}

function positiveIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return value;
}

const pool = new Pool({
  connectionString,
  max: positiveIntegerEnv('DATABASE_POOL_MAX', 10),
  idleTimeoutMillis: positiveIntegerEnv('DATABASE_IDLE_TIMEOUT_MS', 30_000),
  connectionTimeoutMillis: positiveIntegerEnv('DATABASE_CONNECTION_TIMEOUT_MS', 10_000),
});

export const db = drizzle(pool, { schema });
