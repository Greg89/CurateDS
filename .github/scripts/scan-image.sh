#!/usr/bin/env bash
set -euo pipefail

# Trivy 0.77.0. Read a saved image without access to Docker, the checkout or credentials.
scanner=aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36
mkdir -p "$RUNNER_TEMP/trivy-cache"
docker run --rm \
  --volume "$RUNNER_TEMP/image.tar:/image.tar:ro" \
  --volume "$RUNNER_TEMP/trivy-cache:/cache" \
  "$scanner" image --input /image.tar --cache-dir /cache --scanners vuln --no-progress "$@"
