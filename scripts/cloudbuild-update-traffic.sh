#!/usr/bin/env bash
# Routes production deployments to the exact revision built by this Cloud Build run while
# preserving deliberate no-traffic validation deployments. Cloud Build passes _REVISION_TAG only for validation builds.
set -euo pipefail

: "${_REGION:?}"
: "${_SERVICE_NAME:?}"
: "${BUILD_ID:?}"

if [[ -n "${_REVISION_TAG:-}" ]]; then
  echo "Revision tag ${_REVISION_TAG} requested a no-traffic deployment; leaving traffic unchanged."
  exit 0
fi

revision_suffix=$(printf '%s' "$BUILD_ID" | tr '[:upper:]' '[:lower:]' | cut -c1-12)
gcloud run services update-traffic "$_SERVICE_NAME" --region "$_REGION" --to-revisions "${_SERVICE_NAME}-${revision_suffix}=100"
