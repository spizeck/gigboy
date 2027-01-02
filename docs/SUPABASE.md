# Supabase setup for Gigboy

This is the current production backend and the rollback backend for the Neon migration. For the approved migration away from Supabase, use [NEON_MIGRATION.md](NEON_MIGRATION.md); do not pause or delete this project until Neon production has been accepted.

Gigboy uses Supabase only for managed PostgreSQL and private object storage. Authentication, band permissions and file authorization remain in Gigboy's Express server. Do not expose Supabase service credentials to browsers.

Use a dedicated Supabase project for Gigboy. Do not share it with business applications.

## PostgreSQL

Cloud Run is a persistent container runtime on an IPv4 network, so use the Supabase **shared pooler in session mode** (normally port `5432`) from the dashboard's Connect dialog:

```text
postgresql://postgres.<project-ref>:<url-encoded-database-password>@<pooler-host>:5432/postgres?sslmode=require
```

Session mode is appropriate because Gigboy is a long-running Node process and because migration locking uses a session-scoped PostgreSQL advisory lock. The Cloud Run configuration sets `DATABASE_POOL_MAX=4`; Gigboy is limited to one Cloud Run instance, so this stays well inside a small Supabase project's connection budget. `DATABASE_POOL_MAX`, `DATABASE_IDLE_TIMEOUT_MS` and `DATABASE_CONNECTION_TIMEOUT_MS` can be tuned without code changes.

Migrations are the existing Drizzle migrations in `server/db/migrations`. The container runs them before the server starts. `server/db/migrate.ts` takes a PostgreSQL advisory lock while applying them, so overlapping Cloud Run startup instances serialize rather than racing the migration journal.

### Supabase Data API posture

The application tables remain in `public` for upstream and self-hosting portability. Supabase commonly exposes `public` through its Data API. Migration `0029_supabase_data_api_lockdown` therefore:

- enables row-level security on every current application table;
- creates no `anon` or `authenticated` policies, making Data API row access deny-by-default;
- revokes table grants from `anon` and `authenticated` when those Supabase roles exist.

The application itself uses direct PostgreSQL access as the table owner and continues enforcing user/band permissions in Express. When upstream adds tables, review them before deployment and extend the lockdown migration pattern if necessary; do not assume future tables inherit these settings.

## Storage

Create one **private** bucket dedicated to Gigboy, for example `gigboy-attachments`. Buckets are private by default; do not make this one public.

Set these server-side values:

```text
STORAGE_PROVIDER=supabase
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
SUPABASE_STORAGE_BUCKET=gigboy-attachments
```

The service-role key is used only by the Express server. Uploads, downloads, deletes, PDFs, images and audio range streaming go through the existing authenticated application endpoints and the existing `StorageAdapter` interface. Because requests made with the service-role key bypass Storage RLS, application-level band authorization is the enforcing layer. Create no permissive `storage.objects` policies for `anon` or `authenticated`; then publishable-key clients cannot list, read, upload or delete Gigboy files.

The local filesystem backend remains the default for Docker Compose:

```text
STORAGE_PROVIDER=local
ATTACHMENTS_DIR=/data/attachments
```

## Backup and recovery

Use Supabase's native automated backups/PITR according to the selected plan. For a small free project, also treat the dashboard backup retention as limited and periodically export data if the family library matters:

```bash
pg_dump --clean --if-exists --no-owner --no-privileges \
  "postgresql://postgres.<project-ref>:<password>@<pooler-host>:5432/postgres?sslmode=require" \
  | gzip > gigboy-db.sql.gz
```

For storage, download or sync the private bucket with a server-side credential. Restore the database first, then restore matching object keys. Attachment metadata rows store `storage_key` values, so object paths must be preserved exactly.

For a full self-hosted restore, use the normal Docker Compose backup flow in `SELFHOSTING.md` when using local storage. When moving from Supabase Storage to local storage, copy bucket objects into `data/attachments` using the same keys before switching `STORAGE_PROVIDER` back to `local`.
