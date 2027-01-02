import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

// Neon recommends a direct (non-pooled) connection for migrations: the advisory lock below is
// session-scoped, while Neon/Supabase transaction poolers may move later statements to another session.
const connectionString = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_MIGRATION_URL or DATABASE_URL environment variable is required.');
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function run() {
  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  let locked = false;
  try {
    // Cloud Run can start overlapping container instances during rolling deployment. Hold one
    // server-side advisory lock on this single connection so concurrent startups serialize the
    // migration journal instead of applying the same migration twice.
    await client.query("select pg_advisory_lock(hashtext('gigboy-drizzle-migrations')::bigint)");
    locked = true;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: path.join(__dirname, 'migrations') });
  } finally {
    if (locked) {
      await client.query("select pg_advisory_unlock(hashtext('gigboy-drizzle-migrations')::bigint)").catch((err) => {
        console.error('Failed to release the migration advisory lock:', err);
      });
    }
    client.release();
    await pool.end();
  }
  console.log('Migrations applied.');
}

run().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
