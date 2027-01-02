#!/usr/bin/env bash
# Keeps production deployments on the latest revision while preserving deliberate no-traffic
# validation deployments. Cloud Build passes _REVISION_TAG only for validation builds.
set -euo pipefail

: "${_REGION:?}"
: "${_SERVICE_NAME:?}"

if [[ -n "${_REVISION_TAG:-}" ]]; then
  echo "Revision tag ${_REVISION_TAG} requested a no-traffic deployment; leaving traffic unchanged."
  exit 0
fi

gcloud run services update-traffic "$_SERVICE_NAME" --region "$_REGION" --to-latest
