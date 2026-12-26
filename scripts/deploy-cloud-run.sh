#!/usr/bin/env bash
set -euo pipefail

: "${GCP_PROJECT_ID:?Set GCP_PROJECT_ID to the approved family GCP project}"
: "${SUPABASE_URL:?Set SUPABASE_URL for the dedicated Gigboy Supabase project}"
: "${SUPABASE_STORAGE_BUCKET:?Set SUPABASE_STORAGE_BUCKET to the private bucket name}"
: "${PUBLIC_ORIGIN:?Set PUBLIC_ORIGIN to the Cloud Run service URL (or planned custom domain)}"
: "${ADMIN_EMAIL:?Set ADMIN_EMAIL for the initial administrator bootstrap}"

REGION="${GCP_REGION:-us-east1}"
SERVICE_NAME="${CLOUD_RUN_SERVICE_NAME:-gigboy}"
ARTIFACT_REPOSITORY="${ARTIFACT_REPOSITORY:-gigboy}"
RUNTIME_SERVICE_ACCOUNT="${RUNTIME_SERVICE_ACCOUNT:-gigboy-runner}"
BUILD_SERVICE_ACCOUNT="${BUILD_SERVICE_ACCOUNT:-gigboy-builder}"
RUNTIME_SERVICE_ACCOUNT_EMAIL="${RUNTIME_SERVICE_ACCOUNT}@${GCP_PROJECT_ID}.iam.gserviceaccount.com"
BUILD_SERVICE_ACCOUNT_EMAIL="${BUILD_SERVICE_ACCOUNT}@${GCP_PROJECT_ID}.iam.gserviceaccount.com"
SECRETS=(
  gigboy-database-url
  gigboy-session-secret
  gigboy-supabase-service-role-key
  gigboy-admin-password
)

printf 'Using project %s in %s\n' "$GCP_PROJECT_ID" "$REGION"

gcloud services enable \
  artifactregistry.googleapis.com \
  cloudbuild.googleapis.com \
  run.googleapis.com \
  secretmanager.googleapis.com \
  --project "$GCP_PROJECT_ID"

if ! gcloud iam service-accounts describe "$RUNTIME_SERVICE_ACCOUNT_EMAIL" --project "$GCP_PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$RUNTIME_SERVICE_ACCOUNT" \
    --display-name "Gigboy Cloud Run runtime" \
    --project "$GCP_PROJECT_ID"
fi

if ! gcloud iam service-accounts describe "$BUILD_SERVICE_ACCOUNT_EMAIL" --project "$GCP_PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$BUILD_SERVICE_ACCOUNT" \
    --display-name "Gigboy Cloud Build deployment" \
    --project "$GCP_PROJECT_ID"
fi

if ! gcloud artifacts repositories describe "$ARTIFACT_REPOSITORY" \
  --project "$GCP_PROJECT_ID" \
  --location "$REGION" >/dev/null 2>&1; then
  gcloud artifacts repositories create "$ARTIFACT_REPOSITORY" \
    --project "$GCP_PROJECT_ID" \
    --location "$REGION" \
    --repository-format docker \
    --description "Gigboy application images"
fi

for secret in "${SECRETS[@]}"; do
  if ! gcloud secrets describe "$secret" --project "$GCP_PROJECT_ID" >/dev/null 2>&1; then
    echo "Missing Secret Manager secret: $secret" >&2
    echo "Create it first; never commit or print its value." >&2
    exit 1
  fi
  for attempt in 1 2 3 4 5; do
    if gcloud secrets add-iam-policy-binding "$secret" \
      --project "$GCP_PROJECT_ID" \
      --member "serviceAccount:${RUNTIME_SERVICE_ACCOUNT_EMAIL}" \
      --role roles/secretmanager.secretAccessor >/dev/null
    then
      break
    fi
    if [[ "$attempt" == 5 ]]; then
      echo "Could not grant ${RUNTIME_SERVICE_ACCOUNT_EMAIL} access to ${secret}" >&2
      exit 1
    fi
    sleep 2
  done
done

gcloud projects add-iam-policy-binding "$GCP_PROJECT_ID" \
  --member "serviceAccount:${BUILD_SERVICE_ACCOUNT_EMAIL}" \
  --role roles/run.developer >/dev/null
gcloud projects add-iam-policy-binding "$GCP_PROJECT_ID" \
  --member "serviceAccount:${BUILD_SERVICE_ACCOUNT_EMAIL}" \
  --role roles/logging.logWriter >/dev/null
# Cloud Build places locally submitted source in the project's Cloud Build bucket. In this
# isolated family project, project-scoped object read access is the straightforward permission;
# artifact writes are scoped to the dedicated repository below.
gcloud projects add-iam-policy-binding "$GCP_PROJECT_ID" \
  --member "serviceAccount:${BUILD_SERVICE_ACCOUNT_EMAIL}" \
  --role roles/storage.objectViewer >/dev/null
gcloud artifacts repositories add-iam-policy-binding "$ARTIFACT_REPOSITORY" \
  --project "$GCP_PROJECT_ID" \
  --location "$REGION" \
  --member "serviceAccount:${BUILD_SERVICE_ACCOUNT_EMAIL}" \
  --role roles/artifactregistry.writer >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SERVICE_ACCOUNT_EMAIL" \
  --project "$GCP_PROJECT_ID" \
  --member "serviceAccount:${BUILD_SERVICE_ACCOUNT_EMAIL}" \
  --role roles/iam.serviceAccountUser >/dev/null

gcloud builds submit \
  --project "$GCP_PROJECT_ID" \
  --region "$REGION" \
  --config cloudbuild.yaml \
  --service-account "projects/${GCP_PROJECT_ID}/serviceAccounts/${BUILD_SERVICE_ACCOUNT_EMAIL}" \
  --substitutions "_REGION=${REGION},_SERVICE_NAME=${SERVICE_NAME},_ARTIFACT_REPOSITORY=${ARTIFACT_REPOSITORY},_RUNTIME_SERVICE_ACCOUNT=${RUNTIME_SERVICE_ACCOUNT},_SUPABASE_URL=${SUPABASE_URL},_SUPABASE_STORAGE_BUCKET=${SUPABASE_STORAGE_BUCKET},_PUBLIC_ORIGIN=${PUBLIC_ORIGIN},_ADMIN_EMAIL=${ADMIN_EMAIL}" \
  .

gcloud run services describe "$SERVICE_NAME" \
  --project "$GCP_PROJECT_ID" \
  --region "$REGION" \
  --format='value(status.url)'
