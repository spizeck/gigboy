# Neon migration runbook

This runbook is the owner-approved operational procedure for moving the family Cloud Run deployment from Supabase PostgreSQL + Supabase Storage to Neon PostgreSQL + Neon Object Storage. Do not run the production cutover merely because this file exists; each production step requires Chad's explicit approval.

The migration is deliberately not a synchronization service. Supabase remains intact and authoritative until the final write-stopped cutover. Neon is validated as a separate destination first.

## Target architecture

| Component | After cutover |
|---|---|
| Application | Existing React/Vite PWA and Express server, unchanged |
| Runtime | Existing Cloud Run service, scale-to-zero, maximum one instance |
| Database | Dedicated Neon project, pooled runtime connection plus direct migration connection |
| Files | Dedicated private Neon Object Storage bucket on the production branch |
| Secrets | Existing Google Secret Manager, with separate Neon secrets |
| Build/deploy | Existing `cloudbuild.yaml` and Cloud Build trigger |

Neon Object Storage is public beta. Before provisioning, re-check the current Neon documentation. At the time this runbook was written it is available in `aws-us-east-1`, `aws-us-east-2`, `aws-eu-central-1` and `aws-ap-southeast-1`. Use `aws-us-east-1` for the current Cloud Run `us-east1` deployment unless the service region changes.

## Provision the Neon destination

Use a dedicated Neon project. Do not share another application's project or database.

1. Check and record the Supabase PostgreSQL major version:

   ```bash
   psql "$SOURCE_DATABASE_URL" -Atqc 'show server_version_num'
   ```

   The verified destination project is PostgreSQL 18. PostgreSQL 18 client tools can dump older supported PostgreSQL servers and restore into PostgreSQL 18; this is an upgrade path, not a downgrade mechanism. Do not use older client tools or attempt to restore the Neon dump back into an older Supabase major without checking compatibility.
2. Create a project in `aws-us-east-1`, normally named `gigboy-db`, with scale-to-zero enabled and a small compute (0.25 CU is sufficient for validation and expected family use). The verified project is `round-cell-98205545`.
3. On the production `main` branch, create a **private** bucket named `gigboy-attachments`. Do not use `public_read`; Gigboy's Express server is the authorization layer.
4. Create a Neon credential on `main` with both `storage:read` and `storage:write`. Store its access key and secret key only in Secret Manager or the operator's secret store. Credentials are branch-scoped but valid for descendant branches.
5. Record the production branch values:

   ```text
   NEON_STORAGE_ENDPOINT=https://<main-branch-id>.storage...
   NEON_STORAGE_REGION=us-east-1
   NEON_STORAGE_BUCKET=gigboy-attachments
   ```

6. Record both database URLs for the production branch:
   - pooled runtime URL: hostname contains `-pooler`; goes in `gigboy-neon-database-url`
   - direct/non-pooled URL: same endpoint without `-pooler`; goes in `gigboy-neon-database-direct-url`

   Both should use TLS parameters supplied by Neon (normally `sslmode=require`, optionally `channel_binding=require` when the client supports it). Migrations use the direct URL because the migration advisory lock is session-scoped.
7. Create an empty validation branch, normally `migration-validation`, as a child of the empty production branch before any final copy. Because Neon storage branches with the database, record the validation branch's own `NEON_STORAGE_ENDPOINT` for validation commands. A credential created on `main` is valid on this descendant branch. This branch is only for automated migration rehearsal/reconciliation: once production data is copied into it, do not use it for interactive tests, local development or repeated application experimentation.
8. For application behavior checks, create a separate acceptance branch, normally `acceptance-validation`, as a child of the same empty production branch before the final copy. Run Gigboy's migrations there and create only synthetic users, bands, songs, recordings and attachments. Do not copy production data into this branch.

## Verified live Neon baseline

Audited on 2027-01-02 against the dedicated `gigboy-db` project (`round-cell-98205545`):

| Setting | Verified baseline |
|---|---|
| Ownership/isolation | Dedicated Vercel-managed Neon organization project; no unrelated application tables or buckets. Neon-created `neon_auth` tables were present only because the Marketplace integration auto-provisioned Neon Auth. |
| Region/version | `aws-us-east-1`, PostgreSQL 18, aligned with Cloud Run `us-east1`; Gigboy schema initialization and synthetic application validation passed on this version. |
| Production branch | Sole permanent branch: default/primary `main` (`br-royal-grass-bmsw8asl`), now protected. |
| Compute | Main endpoint and project defaults for future endpoints: 0.25 CU minimum, 0.25 CU maximum, suspend after 300 seconds. |
| Connections | Pooled `-pooler` runtime URL and direct non-pooled migration URL both require TLS. Runtime uses pooled; Drizzle migrations, dumps and restores use direct. |
| Object Storage | Enabled on `main`; private bucket `gigboy-attachments`; path-style S3 endpoint in `us-east-1`. The Cloud Run credential is branch-scoped with `storage:read` + `storage:write`, the minimum needed by the adapter. |
| Application services | Neon Auth disabled after audit because Gigboy uses its existing Express authentication. Neon Data API and Realtime are disabled. Neon Functions are unused. Marketplace provisioning exposes an AI Gateway endpoint even though Gigboy does not use it; no application configuration or repository credential uses it. |
| Network restrictions | IP Allow is not available on the Launch plan. TLS, server-side credentials, private buckets and Express authorization are the control plane; do not add VPC/NAT infrastructure for this low-use app. |
| Vercel integration | The Neon Marketplace installation has no connected Vercel projects, so it cannot inject environment variables or create preview branches/deployments for Gigboy. Do not connect Gigboy to Vercel; Cloud Run remains the deployment platform. |
| Backup posture | Instant restore history is 24 hours. No automatic snapshot schedule is configured yet because enabling one adds paid snapshot storage; decide that explicitly below. |
| Spending controls | No organization spending limit is configured. Because the organization is shared with unrelated projects, do not set a low org-wide suspension limit without an owner decision. |

The audit corrected three non-destructive settings: future endpoint defaults now match 0.25/0.25 CU with five-minute suspension, `main` is protected, and unused Neon Auth is disabled without deleting its empty auto-created schema. The production `main` database still contains only the initialized empty Gigboy schema (28 public tables and 30 Drizzle migration rows), and the production bucket is empty.

Neon also lists auto-created default/Marketplace object-storage and AI Gateway credentials beside the intended `gigboy-cloud-run` credential. They have not been used by Gigboy. Do not copy them into deployment configuration; revoking integration-managed credentials is deferred to owner review because Vercel may expect or recreate them.

## Branch and future schema-change workflow

Keep this proportionate: `main` is the only permanent Neon branch. Do not maintain permanent preview branches, always-running development databases or Vercel preview deployments for Gigboy.

1. Ordinary development uses local Docker Compose PostgreSQL and synthetic data.
2. Use a temporary Neon branch only when a change genuinely needs managed-Neon behavior or a final migration rehearsal. Once `main` contains production data, create future schema-test branches with Neon's schema-only branch option and load synthetic fixtures; do not use an ordinary child branch for routine testing because it inherits production rows. Keep the branch short-lived at 0.25/0.25 CU with a five-minute suspend timeout; set an expiry when the control plane supports it.
3. Use synthetic acceptance branches for interactive testing. Use a migration-validation branch only for the explicitly approved backup/restore reconciliation path in this runbook; once production data is copied there for that authorized migration rehearsal, do not use it interactively or connect it to local development.
4. Test the reviewed Drizzle migration on the temporary schema-only/synthetic branch first. If synthetic data cannot represent the migration risk, stop and ask Chad rather than copying production rows into another test branch. The application start path already runs migrations with the direct URL and the migration advisory lock; do not use `drizzle-kit push` or edit already-applied migration files.
5. After the change is accepted and production verification is complete, delete temporary branches, tagged validation Cloud Run revisions and validation-only Secret Manager secrets. Do not delete migration backups, reconciliation manifests, production secrets or the production branch needed for rollback.
6. Before risky future production schema changes, take the normal application-schema backup in this runbook. If longer point-in-time coverage or scheduled snapshots are desired, Chad must explicitly approve the small additional paid storage cost.

## Required Secret Manager values

Create these alongside the existing Supabase secrets; do not overwrite the Supabase secrets until rollback is no longer needed:

- `gigboy-neon-database-url`: production-branch pooled Neon URL
- `gigboy-neon-database-direct-url`: production-branch direct Neon URL
- `gigboy-neon-storage-access-key-id`: Neon credential token/access key
- `gigboy-neon-storage-secret-access-key`: Neon credential secret

The existing `gigboy-database-url` and `gigboy-supabase-service-role-key` must remain unchanged for rollback.

Before changing the production trigger or running a Neon deployment, grant the Cloud Run runtime service account `roles/secretmanager.secretAccessor` on each new Neon secret. `scripts/deploy-cloud-run.sh` does this when it commissions/reconciles the deployment; for a trigger-only cutover run the equivalent binding first:

```bash
for secret in \
  gigboy-neon-database-url \
  gigboy-neon-database-direct-url \
  gigboy-neon-storage-access-key-id \
  gigboy-neon-storage-secret-access-key
do
  gcloud secrets add-iam-policy-binding "$secret" \
    --project <family-project> \
    --member serviceAccount:<runtime-service-account>@<family-project>.iam.gserviceaccount.com \
    --role roles/secretmanager.secretAccessor
done
```

For the synthetic acceptance deployment, also create validation-scoped secrets such as `gigboy-neon-validation-database-url`, `gigboy-neon-validation-database-direct-url`, `gigboy-neon-validation-storage-access-key-id` and `gigboy-neon-validation-storage-secret-access-key`, containing the `acceptance-validation` branch values. Grant the same runtime service account access to them. Keeping validation secrets separate prevents the tagged revision from silently picking up production `latest` values later.

## Operator environment

Use a shell or secret injection method that does not write values to the repository. Example variable names:

```bash
# Supabase source database; use the direct/session PostgreSQL URL, not a transaction pooler.
export SOURCE_DATABASE_URL='postgresql://...supabase...?sslmode=require'

# Supabase Storage source.
export SUPABASE_URL='https://<project-ref>.supabase.co'
export SUPABASE_SERVICE_ROLE_KEY='<service-role-key>'
export SUPABASE_STORAGE_BUCKET='gigboy-attachments'

# Neon destination for the current phase: validation branch or production main branch.
export TARGET_DATABASE_URL='postgresql://...neon-direct...?sslmode=require'
export NEON_STORAGE_ENDPOINT='https://<branch-specific-endpoint>'
export NEON_STORAGE_REGION='us-east-1'
export NEON_STORAGE_ACCESS_KEY_ID='<token-id>'
export NEON_STORAGE_SECRET_ACCESS_KEY='<secret>'
export NEON_STORAGE_BUCKET='gigboy-attachments'
```

The migration scripts never print these values. For the forward migration, `scripts/migrate-postgres-to-neon.sh` uses PostgreSQL 18 client tools because they can dump older supported Supabase servers and match the PostgreSQL 18 Neon target. If local tools are too old and Docker is available it uses `postgres:18-alpine`; override with `PG_CLIENT_IMAGE=postgres:<major>-alpine` only if the target project is recreated on a newer major. The reverse rollback path has the separately validated older-target fallback documented below.

## Validation migration into the separate Neon branch

Run this before scheduling production cutover. Use a local output directory outside the repository or the default ignored `backups/neon-migration` directory.

1. Take the application-schema backup. This includes `public` plus the `drizzle` migration journal and excludes Supabase Auth, Storage internals, service schemas, roles and secrets:

   ```bash
   scripts/migrate-postgres-to-neon.sh backup backups/neon-migration
   sha256sum -c backups/neon-migration/gigboy-app-*.dump.sha256
   ```

   Keep the newest `.dump`, `.sha256` and `.manifest.txt` together in the operator's backup location.
2. Restore into the empty validation branch:

   ```bash
   export TARGET_DATABASE_URL='<validation-branch-direct-url>'
   scripts/migrate-postgres-to-neon.sh restore backups/neon-migration/gigboy-app-<timestamp>.dump
   ```

   The restore refuses a target that already has application tables. For an approved retry, reset only the disposable validation target:

   ```bash
   RESET_TARGET_CONFIRM=yes scripts/migrate-postgres-to-neon.sh reset-target
   ```

   Never use `reset-target` against production data outside an approved rollback/cutover window.
3. Inventory, copy and verify storage with the validation branch endpoint:

   ```bash
   export NEON_STORAGE_ENDPOINT='<validation-branch-storage-endpoint>'
   node scripts/migrate-storage-to-neon.mjs inventory backups/neon-migration
   node scripts/migrate-storage-to-neon.mjs copy backups/neon-migration
   node scripts/migrate-storage-to-neon.mjs verify backups/neon-migration
   ```

   `copy` is resumable/idempotent. `verify` checks destination object count, exact keys, sizes, SHA-256 checksums, content types and copied metadata. When database URLs are present it also compares public table names/row counts, Drizzle migration hashes and storage keys referenced by recordings, attachments, press-kit images, band logos and trash payloads. Results are written to `verification-summary.json`.
4. Validate application behavior against the separate synthetic `acceptance-validation` branch, not the production-copy `migration-validation` branch. Preferred: deploy the candidate image as a **no-traffic tagged Cloud Run revision** using that synthetic Neon database/storage configuration, then test through the tagged revision URL. When using `scripts/deploy-cloud-run.sh`, set `REVISION_TAG=neon-validation`, the acceptance branch's `NEON_STORAGE_ENDPOINT`, and the validation secret-name overrides (`NEON_DATABASE_SECRET`, `NEON_DATABASE_DIRECT_SECRET`, `NEON_STORAGE_ACCESS_KEY_SECRET` and `NEON_STORAGE_SECRET_KEY_SECRET`). The deployment leaves production traffic unchanged. Interactive acceptance testing must use synthetic fixtures only. Do not copy production data into local development, preview/test environments or this acceptance branch.
5. Application acceptance checks:
   - existing test user can sign in;
   - band editor/viewer permissions still behave correctly;
   - songs, setlists, hand notes and historical revisions are present;
   - recording playback works and HTTP range seeking jumps forward/back;
   - PDF/image/recording upload, download and deletion work;
   - offline/PWA startup and cached behavior still work;
   - an unauthenticated or unauthorized user cannot download a private object URL through the app;
   - anonymous direct access to the Neon S3 object URL is denied;
   - records/files persist after forcing a new Cloud Run revision/instance.

## Final production cutover

Schedule a short maintenance window. The application has no maintenance-mode feature, so enforce the write stop by moving Cloud Run traffic to a non-application placeholder revision before the final copy. First record the revision currently receiving production traffic:

```bash
PREVIOUS_REVISION=$(gcloud run services describe gigboy \
  --project <family-project> \
  --region us-east1 \
  --format=json | python3 -c '
import json
import sys

service = json.load(sys.stdin)
traffic = service.get("status", {}).get("traffic", [])
active = [target for target in traffic if target.get("percent", 0) > 0]
if len(active) != 1:
    raise SystemExit(f"Expected exactly one revision receiving production traffic, got {len(active)}")
target = active[0]
revision = target.get("revisionName")
if not revision:
    raise SystemExit("Could not resolve the production traffic revision")
print(revision)
')
echo "$PREVIOUS_REVISION"
```

The percentage check ignores zero-traffic validation tags. If split traffic or an unresolved target is reported, stop and restore a single production traffic target before starting the migration.

Then create a placeholder revision and explicitly move all traffic to its tag. The explicit traffic update is required because tagged/no-traffic validation deployments and manual rollbacks can leave traffic pinned to an older application revision. The placeholder image listens on port 8080, so set that port rather than inheriting Gigboy's port 6168:

```bash
gcloud run deploy gigboy \
  --project <family-project> \
  --region us-east1 \
  --image us-docker.pkg.dev/cloudrun/container/hello \
  --port 8080 \
  --tag maintenance \
  --no-traffic

gcloud run services update-traffic gigboy \
  --project <family-project> \
  --region us-east1 \
  --to-tags maintenance=100
```

That prevents new application writes because the Gigboy API is no longer serving production traffic. It does **not** instantly drain requests already running on `$PREVIOUS_REVISION`. Before taking the final backup, wait until that revision has zero active instances/requests in Cloud Run metrics (metric `run.googleapis.com/container/containers`, state `active`) and no recent application request logs. Metrics can lag by a couple of minutes; allow an additional quiet minute after they reach zero. Do not treat completion of `update-traffic` alone as proof that in-flight uploads or writes have finished.

Then repeat the migration against the production `main` branch:

```bash
# Final recoverable backup, after writes are stopped.
scripts/migrate-postgres-to-neon.sh backup backups/neon-final

# Restore into empty production main.
export TARGET_DATABASE_URL='<production-main-direct-url>'
scripts/migrate-postgres-to-neon.sh restore backups/neon-final/gigboy-app-<timestamp>.dump

# Final object copy and reconciliation using the production main storage endpoint.
export NEON_STORAGE_ENDPOINT='<production-main-storage-endpoint>'
node scripts/migrate-storage-to-neon.mjs inventory backups/neon-final
node scripts/migrate-storage-to-neon.mjs copy backups/neon-final
node scripts/migrate-storage-to-neon.mjs verify backups/neon-final
```

Do not cut over if verification reports any mismatch. Investigate, correct the copy, rerun the relevant command and verify again. Because writes are stopped, repeated inventory/copy/verify cycles are safe and idempotent.

### Deploy the Neon configuration

The repository's Cloud Build defaults intentionally remain Supabase-backed. For the deliberate cutover, update the production Cloud Build trigger substitutions to:

```text
_DATABASE_BACKEND=neon
_STORAGE_PROVIDER=neon
_NEON_STORAGE_ENDPOINT=<production-main-storage-endpoint>
_NEON_STORAGE_REGION=us-east-1
_NEON_STORAGE_BUCKET=gigboy-attachments
```

(Use the AWS-style region exactly, normally `us-east-1`; do not paste the GCP region `us-east1`.) Keep the existing non-provider substitutions unchanged. Trigger the approved production build/deploy, or run the owner-approved manual deployment:

Use a fresh shell, or explicitly clear the validation-only values so an acceptance-testing shell cannot silently reuse them:

```bash
export GCP_PROJECT_ID=<family-project>
export GCP_REGION=us-east1
export PUBLIC_ORIGIN=https://<canonical-origin>
export ADMIN_EMAIL=<initial-admin-email>
export DATABASE_BACKEND=neon
export STORAGE_PROVIDER=neon
export NEON_STORAGE_ENDPOINT='<production-main-storage-endpoint>'
export NEON_STORAGE_REGION=us-east-1
export NEON_STORAGE_BUCKET=gigboy-attachments
export REVISION_TAG=
export NEON_DATABASE_SECRET=gigboy-neon-database-url
export NEON_DATABASE_DIRECT_SECRET=gigboy-neon-database-direct-url
export NEON_STORAGE_ACCESS_KEY_SECRET=gigboy-neon-storage-access-key-id
export NEON_STORAGE_SECRET_KEY_SECRET=gigboy-neon-storage-secret-access-key
./scripts/deploy-cloud-run.sh
```

The deploy script preserves scale-to-zero, concurrency 20, maximum one instance, the runtime service account and automated `cloudbuild.yaml` deployment. It uses separate Neon secrets, so older Supabase revisions remain rollback-capable. When redeploying the Supabase configuration it explicitly removes Neon-only environment variables/secrets such as `DATABASE_MIGRATION_URL`; do not edit those flags out.

Run the acceptance checks again on the production service. In particular force a new instance/revision restart and verify data/files persist.

## Rollback

### Before any post-cutover write

If verification or acceptance fails before users write new data to Neon:

1. Move traffic back to the previous Supabase application revision:

   ```bash
   gcloud run services update-traffic gigboy \
     --project <family-project> \
     --region us-east1 \
     --to-revisions <previous-supabase-revision>=100
   ```

2. Verify Supabase sign-in and file access.
3. Revert the Cloud Build trigger substitutions to `_DATABASE_BACKEND=supabase` and `_STORAGE_PROVIDER=supabase` before the next automated deployment.
4. Leave the Neon project isolated for investigation or delete/reset it only after explicit owner approval.

This is safe because Supabase was never written after the final backup and no Neon writes need to be preserved.

### After post-cutover writes

Do not silently discard Neon writes. Rollback becomes another write-stopped migration in the reverse direction:

1. Move Cloud Run traffic back to the placeholder revision to stop application writes.
2. Back up the current Neon database:

   ```bash
   export SOURCE_DATABASE_URL='<production-main-neon-direct-url>'
   scripts/migrate-postgres-to-neon.sh backup backups/neon-rollback
   ```

3. Copy objects that currently exist in Neon back to Supabase and verify their checksums:

   ```bash
   node scripts/migrate-storage-to-neon.mjs copy-reverse backups/neon-rollback
   node scripts/migrate-storage-to-neon.mjs verify-reverse backups/neon-rollback
   ```

   This is intentionally conservative: it restores/updates keys present in Neon but does not delete old Supabase objects that were deleted only in Neon. Those objects become unreferenced orphans after the database rollback; leave them in place until rollback is accepted, then clean them up manually if desired. This avoids irreversible file loss during an emergency rollback.
4. Take a safety dump of the stale Supabase application schemas before overwriting them.
5. Only inside the approved rollback window, reset Supabase's application schemas and restore the Neon dump:

   ```bash
   export TARGET_DATABASE_URL='<supabase-direct-or-session-url>'
   RESET_TARGET_CONFIRM=yes scripts/migrate-postgres-to-neon.sh reset-target
   scripts/migrate-postgres-to-neon.sh restore backups/neon-rollback/gigboy-app-<timestamp>.dump
   ```

   This destroys only the application-owned `public` and `drizzle` schemas in the Supabase project. It does not touch Supabase Auth service schemas, Storage service tables, roles or secrets. Because the dump is a full application snapshot, post-cutover database rows and relationships are carried back.

   PostgreSQL does not generally promise downgrade restores. For Gigboy's simple schema, the migration helper has a narrow filtered-SQL fallback for a PostgreSQL 18 Neon dump being restored to an older Supabase target; it was rehearsed from PostgreSQL 18 to PostgreSQL 16 with 28 public tables and 30 migration-journal rows. Before final cutover, still record the actual Supabase major and repeat this reverse rehearsal in disposable databases if it is not PostgreSQL 16.
6. Verify database equality with `SOURCE_DATABASE_URL` set to Neon and `TARGET_DATABASE_URL` set to Supabase:

   ```bash
   node scripts/migrate-storage-to-neon.mjs verify-db
   ```

7. Move traffic back to the last healthy Supabase application revision and revert Cloud Build trigger substitutions to Supabase.
8. Keep both final migration backup sets until the rollback is accepted.

## Cost posture

Verify current Neon pricing before approval; the public beta and plan terms can change. At the time this runbook was written, Neon's documentation states that Launch has **no monthly minimum or per-project fee**, compute is $0.106/CU-hour, Postgres storage is $0.35/GB-month, object storage is $0.023/GB-month, scheduled/manual snapshot storage is $0.09/GB-month, instant-restore history on root branches is $0.20/GB-month, and public network transfer includes 500 GB/project/month then $0.09/GB. Invoices under $0.50 are not collected. Launch includes 10 branches per project; additional long-lived branches are $1.50/branch-month, which is another reason validation branches must stay temporary.

For a small family library with 0.25 CU scale-to-zero, occasional practice usage, under 1 GB Postgres data and under 5 GB objects, the intended Neon cost is normally near zero to a few dollars per month on usage-based billing, with no fixed subscription. Each isolated wake can cost only fractions of a cent, but compute dominates if the database stays awake: one always-active 0.25 CU compute is about 180 CU-hours/month, or about $19/month at the documented Launch rate before storage, so scale-to-zero must remain enabled. Optional weekly snapshots at the current small schema size would be pennies per month; their cost scales with data retained. Cloud Run costs are unchanged.

## Post-cutover Supabase cleanup

Do not pause the Supabase project during validation. After the Neon production deployment has been fully verified and Chad explicitly accepts it, pause — do not delete — the old Supabase project. Pausing preserves the rollback artifact while releasing the Supabase Free project slot. Keep the final database dumps and storage manifests outside the repository for the agreed retention period.
