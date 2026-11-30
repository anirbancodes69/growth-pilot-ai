#!/bin/sh
# Scans the locally built production images (SEC-AC-8) and fails on a secret, or
# on a HIGH or CRITICAL vulnerability that has a fix. Accepted findings go in
# .trivyignore.yaml with a reason and an expiry date, and are recorded in
# docs/PROJECT_STATUS.md. Run: make scan-images (after `make images`).
set -eu
cd "$(dirname "$0")/.."

cache=.trivy-cache
mkdir -p "$cache/images" "$cache/db"
trap 'rm -rf "$cache/images"' EXIT

ignore=
if [ -f .trivyignore.yaml ]; then
  cp .trivyignore.yaml "$cache/ignore.yaml"
  ignore='--ignorefile /cache/ignore.yaml'
fi

docker compose --profile tools run --rm trivy-db image --download-db-only --no-progress

failed=
for service in proxy web api agent-runtime scheduler; do
  image="growthpilot/$service:local"
  docker image inspect "$image" >/dev/null 2>&1 || {
    echo "$image does not exist: run 'make images' first" >&2
    exit 2
  }
  printf '\n== %s\n' "$image"
  docker save --output "$cache/images/$service.tar" "$image"
  # shellcheck disable=SC2086
  docker compose --profile tools run --rm trivy image \
    --input "/cache/images/$service.tar" \
    --scanners vuln,secret --severity HIGH,CRITICAL --ignore-unfixed \
    --skip-db-update --skip-java-db-update --offline-scan --skip-version-check \
    --exit-code 1 --no-progress $ignore || failed="$failed $service"
  rm -f "$cache/images/$service.tar"
done

if [ -n "$failed" ]; then
  echo "image scan FAILED for:$failed" >&2
  exit 1
fi
echo "image scan passed"
