#!/usr/bin/env bash
# Deploys the image built by cloudbuild.yaml. Provider selection lives in Cloud Build
# substitutions so merging this file does not itself cut production over: the production trigger
# keeps the Supabase defaults until the approved Neon cutover changes them.
set -euo pipefail

: "${PROJECT_ID:?}"
: "${BUILD_ID:?}"
: "${_REGION:?}"
: "${_SERVICE_NAME:?}"
: "${_ARTIFACT_REPOSITORY:?}"
: "${_RUNTIME_SERVICE_ACCOUNT:?}"
: "${_PUBLIC_ORIGIN:?}"
: "${_ADMIN_EMAIL:?}"

storage_provider="${_STORAGE_PROVIDER:-supabase}"
database_backend="${_DATABASE_BACKEND:-supabase}"
image="${_REGION}-docker.pkg.dev/${PROJECT_ID}/${_ARTIFACT_REPOSITORY}/${_SERVICE_NAME}:${BUILD_ID}"
revision_suffix=$(printf '%s' "$BUILD_ID" | tr '[:upper:]' '[:lower:]' | cut -c1-12)

env_pairs=(
  "STORAGE_PROVIDER=${storage_provider}"
  "COOKIE_SECURE=true"
  "TRUST_PROXY=1"
  "PUBLIC_ORIGIN=${_PUBLIC_ORIGIN}"
  "DATABASE_POOL_MAX=4"
  "ADMIN_EMAIL=${_ADMIN_EMAIL}"
)

secret_pairs=(
  "SESSION_SECRET=gigboy-session-secret:latest"
  "ADMIN_PASSWORD=gigboy-admin-password:latest"
)
remove_env_vars=()
remove_secrets=()

case "$database_backend" in
  supabase)
    secret_pairs+=("DATABASE_URL=gigboy-database-url:latest")
    # Keep provider rollback exact: Cloud Run otherwise leaves DATABASE_MIGRATION_URL behind,
    # and migrate.ts would keep using the Neon direct URL after redeploying the Supabase config.
    remove_secrets+=("DATABASE_MIGRATION_URL")
    ;;
  neon)
    neon_database_secret="${_NEON_DATABASE_SECRET:-gigboy-neon-database-url}"
    neon_database_direct_secret="${_NEON_DATABASE_DIRECT_SECRET:-gigboy-neon-database-direct-url}"
    secret_pairs+=(
      "DATABASE_URL=${neon_database_secret}:latest"
      "DATABASE_MIGRATION_URL=${neon_database_direct_secret}:latest"
    )
    ;;
  *)
    echo "Unsupported _DATABASE_BACKEND: $database_backend" >&2
    exit 1
    ;;
esac

case "$storage_provider" in
  supabase)
    : "${_SUPABASE_URL:?}"
    : "${_SUPABASE_STORAGE_BUCKET:?}"
    env_pairs+=(
      "SUPABASE_URL=${_SUPABASE_URL}"
      "SUPABASE_STORAGE_BUCKET=${_SUPABASE_STORAGE_BUCKET}"
    )
    secret_pairs+=("SUPABASE_SERVICE_ROLE_KEY=gigboy-supabase-service-role-key:latest")
    remove_env_vars+=("NEON_STORAGE_ENDPOINT" "NEON_STORAGE_REGION" "NEON_STORAGE_BUCKET")
    remove_secrets+=("NEON_STORAGE_ACCESS_KEY_ID" "NEON_STORAGE_SECRET_ACCESS_KEY")
    ;;
  neon)
    : "${_NEON_STORAGE_ENDPOINT:?}"
    : "${_NEON_STORAGE_REGION:?}"
    : "${_NEON_STORAGE_BUCKET:?}"
    env_pairs+=(
      "NEON_STORAGE_ENDPOINT=${_NEON_STORAGE_ENDPOINT}"
      "NEON_STORAGE_REGION=${_NEON_STORAGE_REGION}"
      "NEON_STORAGE_BUCKET=${_NEON_STORAGE_BUCKET}"
    )
    neon_storage_access_key_secret="${_NEON_STORAGE_ACCESS_KEY_SECRET:-gigboy-neon-storage-access-key-id}"
    neon_storage_secret_key_secret="${_NEON_STORAGE_SECRET_KEY_SECRET:-gigboy-neon-storage-secret-access-key}"
    secret_pairs+=(
      "NEON_STORAGE_ACCESS_KEY_ID=${neon_storage_access_key_secret}:latest"
      "NEON_STORAGE_SECRET_ACCESS_KEY=${neon_storage_secret_key_secret}:latest"
    )
    remove_env_vars+=("SUPABASE_URL" "SUPABASE_STORAGE_BUCKET")
    remove_secrets+=("SUPABASE_SERVICE_ROLE_KEY")
    ;;
  *)
    echo "Unsupported _STORAGE_PROVIDER: $storage_provider" >&2
    exit 1
    ;;
esac

join_by_comma() {
  local IFS=,
  echo "$*"
}

deploy_args=(
  run deploy "$_SERVICE_NAME"
  --image "$image"
  --region "$_REGION"
  --platform managed
  --port 6168
  --revision-suffix "$revision_suffix"
  --service-account "${_RUNTIME_SERVICE_ACCOUNT}@${PROJECT_ID}.iam.gserviceaccount.com"
  --no-invoker-iam-check
  --memory 512Mi
  --cpu 1
  --concurrency 20
  --timeout 3600
  --min-instances 0
  --max-instances 1
  --labels app=gigboy,environment=family
  --update-env-vars "$(join_by_comma "${env_pairs[@]}")"
  --update-secrets "$(join_by_comma "${secret_pairs[@]}")"
)
if ((${#remove_env_vars[@]})); then
  deploy_args+=(--remove-env-vars "$(join_by_comma "${remove_env_vars[@]}")")
fi
if ((${#remove_secrets[@]})); then
  deploy_args+=(--remove-secrets "$(join_by_comma "${remove_secrets[@]}")")
fi
if [[ -n "${_REVISION_TAG:-}" ]]; then
  deploy_args+=(--tag "$_REVISION_TAG" --no-traffic)
fi

gcloud "${deploy_args[@]}"
