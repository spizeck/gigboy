# Upstream synchronization

`spizeck/gigboy` is a long-term fork of [`blindpassasjer/gigboy`](https://github.com/blindpassasjer/gigboy). Keep GitHub's fork relationship, Apache-2.0 license and upstream attribution intact.

## Reviewing upstream changes

Use native Git and GitHub; there is no custom fork-management automation.

```bash
git remote add upstream https://github.com/blindpassasjer/gigboy.git  # once, if absent
git fetch upstream
git checkout -b upstream-sync-$(date +%Y%m%d) origin/main
git merge upstream/main
```

Alternative for small, isolated upstream fixes: open or inspect the upstream pull request and cherry-pick its commits onto a branch from `origin/main`.

Before merging an upstream update:

1. Read upstream release notes and the actual diff.
2. Check especially authentication, storage keys, schema migrations, service-worker/offline behavior and deployment files.
3. Run lint, type checks and unit tests.
4. Apply migrations to a disposable PostgreSQL database.
5. Build the production Docker image.
6. Confirm whether upstream added public-schema tables. If it did, extend the Supabase Data API lockdown approach before deployment.
7. Open a pull request and let normal CI/review run.

Never configure upstream pushes or upstream pull-request merges to deploy directly to production. Production deployment is triggered only by reviewed merges to this fork's protected production branch.

## Keeping fork changes merge-friendly

- Prefer configuration and additive adapters over rewrites.
- Keep Cloud Run/Supabase documentation in fork-specific files.
- Avoid broad formatting, dependency replacement and unrelated refactoring.
- When fixing a general upstream bug, keep the change small enough to propose upstream later.
- Preserve `STORAGE_PROVIDER=local` and Docker Compose behavior even when the hosted deployment uses Supabase.

## GitHub publishing automation

The inherited upstream workflows that publish artifacts or public demos are manual-only and limited to `main` in this fork: **Build and publish Docker image**, **Release**, and **Deploy demo to GitHub Pages** run only when deliberately dispatched from `main` (or when the release workflow explicitly invokes the Docker image workflow). Reviewed merges to `main` run CI, but they do not automatically create GitHub releases, publish Docker images or deploy the public demo. Cloud Run production deployment remains a separate Google Cloud Build trigger.
