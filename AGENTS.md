# Agent guidance for Gigboy

This repository is the `spizeck/gigboy` fork of `blindpassasjer/gigboy`. Preserve upstream licensing, attribution, file layout and coding conventions. Keep fork-specific infrastructure changes small and isolated so future upstream merges remain reviewable.

## Architecture boundaries

- Keep the existing React/TypeScript/Vite PWA, Express server, PostgreSQL database and Drizzle ORM.
- Do not introduce Next.js, Firebase, Redis, Kubernetes, workers, queues or a new authentication system without explicit owner approval.
- Keep local Docker Compose self-hosting working. Cloud-specific configuration belongs in deployment files and documentation, not throughout application code.
- File storage must remain behind the existing `StorageAdapter` interface. Preserve `STORAGE_PROVIDER=local`; Supabase is an additional backend, not a replacement.
- Gigboy does not use Supabase Auth or the Supabase Data API for application data. Application authorization stays in the Express server.
- Cloud Run is limited to one instance because setlist session rooms are intentionally in-process. Do not raise max instances without redesigning that synchronization.

## Safety

- Never commit secrets or real family data. Use synthetic test content.
- Do not use production data for tests.
- Database migrations must be reviewed, repeatable and safe under concurrent container startup. Preserve the migration advisory lock.
- Before changing PostgreSQL schema, storage security or RLS behavior, read the Supabase skills and verify current Supabase documentation.

## Validation

Run the narrowest useful validation first, then broader checks before a PR:

```bash
npm run lint
npx tsc --noEmit
npx tsc -p server/tsconfig.json --noEmit
npm test
```

For database work, also verify migrations against a disposable PostgreSQL container. For Docker work, verify the production image builds. Browser/server end-to-end suites are documented in the README.

## Agent skills

Organizational and third-party agent skills are installed in
`.agents/skills/` via the `skills` CLI (open agentskills.io standard;
`skills-lock.json` pins exact versions). Codex and OpenCode discover
them natively; Claude Code follows the `.claude/skills/` symlinks.
Organizational doctrine is authored in `spizeck/app-foundations`
(`house`); do not hand-edit `.agents/skills/` copies — update with
`npx skills update`. See the agent-skills-distribution guide in the
app-foundations repository (docs/) for the full mechanism.
