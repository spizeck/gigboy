# Cloud Run deployment for the family Gigboy fork

Gigboy remains a portable Docker application. Cloud Run only runs the existing container; application code has no dependency on Google Cloud client libraries. Supabase currently provides PostgreSQL and private object storage; the approved Neon migration path is documented in [NEON_MIGRATION.md](NEON_MIGRATION.md).

## Architecture

| Component | Choice |
|---|---|
| Application | Existing React/Vite PWA served by the existing Express server |
| Runtime | One Cloud Run service, scale-to-zero, maximum one instance |
| Database | Dedicated Supabase PostgreSQL project, shared pooler session mode (Neon PostgreSQL after the approved migration) |
| Files | Dedicated private Supabase Storage bucket (private Neon Object Storage after the approved migration) |
| Secrets | Google Cloud Secret Manager |
| Build/deploy | GitHub-connected native Cloud Build trigger using `cloudbuild.yaml` |
| Local/self-host | Existing Docker Compose, PostgreSQL container and local filesystem storage |

The maximum instance count is intentionally **1**. Gigboy's setlist now-playing rooms are in-process (`server/routes/setlistSessions.ts`) and are not shared across replicas. One instance is enough for a family deployment and avoids introducing Redis, a queue or another synchronization service. Cloud Run scale-to-zero remains enabled.

Even with one maximum instance, old and new revisions can overlap briefly during deployment. Because those rooms are revision-local, do not deploy during an active collaborative setlist session; participants may need to refresh or rejoin after deployment. Making sessions survive revision overlap would require shared synchronization infrastructure that is deliberately out of scope for this family deployment.

Cloud Run's HTTP/1 request limit is 32 MiB, while Gigboy accepts recording files up to 50 MiB. Large recording imports can therefore be rejected by Cloud Run before the application sees them. Small recordings and normal PDF/image uploads are unaffected. Preserving very large recording imports requires a future direct-to-Supabase or end-to-end HTTP/2 upload design, not just deployment configuration.

## Required Google resources

Use an isolated family GCP project. Do not reuse business application projects.

- Cloud Run service, normally `gigboy`
- Artifact Registry Docker repository, normally `gigboy`
- Cloud Build trigger connected to `spizeck/gigboy`
- Runtime service account, normally `gigboy-runner`
- User-specified build service account, normally `gigboy-builder`
- Secret Manager secrets:
  - `gigboy-database-url`
  - `gigboy-session-secret`
  - `gigboy-supabase-service-role-key`
  - `gigboy-admin-password`

For the approved Neon cutover, add `gigboy-neon-database-url`, `gigboy-neon-database-direct-url`, `gigboy-neon-storage-access-key-id` and `gigboy-neon-storage-secret-access-key` without removing the Supabase secrets. The deployment configuration selects providers through Cloud Build substitutions and defaults to Supabase until cutover. Validation-scoped Neon secrets are temporary acceptance-test resources; delete them only after successful production verification and owner acceptance, while keeping the production migration secrets and rollback artifacts.

The runtime service account receives `roles/secretmanager.secretAccessor` only on those exact secrets. It needs no broad project role. The build service account needs enough project-scoped permission to build images and deploy Cloud Run; `scripts/deploy-cloud-run.sh` grants the minimal commissioning roles described there.

## One-time commissioning

Do this only after approval to provision cloud resources. Never commit or print secret values.

1. Create the dedicated Supabase project and private bucket as described in [SUPABASE.md](SUPABASE.md).
2. Create the four secrets above in Secret Manager:
   - `gigboy-database-url`: Supabase shared-pooler session-mode PostgreSQL URL with `sslmode=require`
   - `gigboy-session-secret`: output of `openssl rand -hex 32`
   - `gigboy-supabase-service-role-key`: Supabase service-role key
   - `gigboy-admin-password`: initial administrator password
3. Decide the initial admin email. It is used only for the application's first-admin bootstrap.
4. Run the first deployment from the repository checkout:

   ```bash
   export GCP_PROJECT_ID=<family-project>
   export GCP_REGION=us-east1
   export SUPABASE_URL=https://<project-ref>.supabase.co
   export SUPABASE_STORAGE_BUCKET=gigboy-attachments
   export PUBLIC_ORIGIN=<canonical-https-origin>
   export ADMIN_EMAIL=<initial-admin-email>
   ./scripts/deploy-cloud-run.sh
   ```

   For the first deployment, `PUBLIC_ORIGIN` can be the planned `*.run.app` host if known or a custom domain. After deployment, confirm it exactly matches the public HTTPS origin; invite links and share URLs depend on it. Correct it and redeploy if necessary.

5. Open the service URL and sign in as the initial admin. Do not create real family accounts until Chad authorizes that step.
6. The application is designed so these bootstrap values can remain set without recreating the admin. They do not reset the password after an admin exists. If desired, remove `ADMIN_EMAIL` and `ADMIN_PASSWORD` from the service after confirming the admin account, remembering that future automated deployments must not re-add them.

## Continuous deployment

Use Google Cloud's native GitHub integration rather than a custom GitHub Actions deployment:

1. Connect the `spizeck/gigboy` repository to Cloud Build using the Cloud Build GitHub app or Google Cloud's current repository-connection flow.
2. Create a Cloud Build trigger for pushes to the designated production branch (`main`).
3. Set the trigger to use `cloudbuild.yaml` and the user-specified `gigboy-builder` service account.
4. Configure these substitution variables:

   ```text
   _REGION=us-east1
   _SERVICE_NAME=gigboy
   _ARTIFACT_REPOSITORY=gigboy
   _RUNTIME_SERVICE_ACCOUNT=gigboy-runner
   _SUPABASE_URL=https://<project-ref>.supabase.co
   _SUPABASE_STORAGE_BUCKET=gigboy-attachments
   _PUBLIC_ORIGIN=https://<canonical-origin>
   _ADMIN_EMAIL=<initial-admin-email>
   ```

5. In GitHub branch protection, require the relevant CI checks before merge and restrict direct pushes to `main`. Only reviewed merges should trigger production deployment.

The build steps are: Docker build, push to Artifact Registry, deploy a new Cloud Run revision, then move production traffic to the exact revision produced by that build. Migrations run inside the container before the server accepts traffic. The migration advisory lock prevents concurrent startup migrations during rolling deployment. If the container build or deployment fails, Cloud Build fails and the previous healthy Cloud Run revision continues serving.

Cloud Build does not natively serialize all trigger invocations. For this solo-family workflow, avoid merging several production changes in quick succession; if overlapping builds ever finish out of order, redeploy the latest production commit rather than adding deployment-locking infrastructure.

No preview environment is created for each pull request. The existing GitHub Actions CI test suites remain the PR gate.

## Deployment verification

After a deployment:

```bash
curl -fsS "https://<service-url>/api/time"
```

A 200 JSON response proves the container is serving. Then verify in a browser with a test account (not a real family account until authorized):

1. Sign in.
2. Create or open a synthetic band.
3. Add a synthetic song.
4. Upload a small synthetic PDF.
5. Upload or record a short synthetic audio file; verify playback and seeking.
6. Reload after a revision restart and verify the records and files persist.
7. Confirm an unauthenticated browser cannot download the attachment or recording URL.

## Neon migration

The provider-aware deployment path is safe to merge before cutover because `cloudbuild.yaml` defaults `_DATABASE_BACKEND` and `_STORAGE_PROVIDER` to `supabase`. The production trigger keeps the existing Supabase behavior until Chad deliberately changes those substitutions. See [NEON_MIGRATION.md](NEON_MIGRATION.md) for the verified live Neon baseline, temporary-branch workflow, provisioning, validation, backup, write-stopped final copy, rollback and post-cutover Supabase pause instructions. Neon/Vercel preview branches are deliberately not part of the deployment workflow.

## Rollback and recovery

Application rollback uses native Cloud Run revisions:

```bash
gcloud run revisions list --service gigboy --region us-east1 --project <family-project>
gcloud run services update-traffic gigboy \
  --region us-east1 \
  --project <family-project> \
  --to-revisions <previous-revision>=100
```

Application rollback does not roll back database migrations. Before a risky migration or upstream merge, take a database backup/export using the active provider's procedure: Supabase native backup/PITR where available plus the `pg_dump` approach in [SUPABASE.md](SUPABASE.md) before cutover, or the Neon backup/restore procedure in [NEON_MIGRATION.md](NEON_MIGRATION.md) after cutover. Restore storage objects with exactly the same object keys.

## Cost posture

The configured service uses scale-to-zero, one vCPU, 512 MiB, maximum one instance and concurrency 20. For typical family use, Supabase can remain on the free plan if the library stays within its current free limits (at the time of writing: 500 MB database, 1 GB file storage, 5 GB monthly egress, and free-project pausing after a week of inactivity). Cloud Run usage is normally within or near the free tier for occasional family practice; long setlist-sync sessions count as active requests. A practical expectation is roughly **$0–5/month** plus any shared billing-account effects, with Supabase Pro becoming the main fixed cost (**from $25/month**) only if automatic backups, no pausing or substantially more file storage are required. Artifact Registry and Cloud Build usage should remain small for one image and occasional merges. These are estimates, not a quote.

## Portability

The same image can run anywhere Docker runs. To move away from Cloud Run, supply `DATABASE_URL`, `SESSION_SECRET`, storage settings, `PORT`, `COOKIE_SECURE`, `PUBLIC_ORIGIN` and `TRUST_PROXY` to the container. Cloud Run-specific configuration is confined to `cloudbuild.yaml`, `scripts/deploy-cloud-run.sh` and this guide.
