#!/bin/sh
# Starts a throwaway copy of the production stack from locally built images,
# checks it from its front door and from the Docker side (SEC-AC-8, SEC-AC-9),
# and removes it with its data. Needs only Docker. Run: make prod-smoke
# (after `make images`).
set -eu
cd "$(dirname "$0")/.."

# Its own project, volumes, ports and secrets: nothing else is ever touched.
project=growthpilot-prod-smoke
export SECRETS_DIR=./secrets/prod-smoke
export PUBLIC_ORIGIN=https://localhost:8443
export PROXY_HTTP_PORT=18080
export PROXY_HTTPS_PORT=18443
export HSTS_MAX_AGE=300

compose() {
  docker compose -p "$project" --env-file infrastructure/docker/prod/local.env \
    -f docker-compose.prod.yml --profile database "$@"
}
fail() { echo "FAILED: $1" >&2; exit 1; }
ok() { printf '   ok  %s\n' "$1"; }

work=
remove() {
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$SECRETS_DIR" ${work:+"$work"}
}
finish() {
  status=$?
  trap - EXIT
  [ "$status" -eq 0 ] || compose logs --tail=60 >&2 || true
  remove
  if [ "$status" -eq 0 ]; then echo "production smoke test passed"; fi
  exit "$status"
}
remove
trap finish EXIT
trap 'exit 130' INT TERM

docker compose --profile tools build -q toolbox
./scripts/prod-secrets.sh "$SECRETS_DIR" >/dev/null
compose up -d --wait

echo "== containers"
services="proxy web api agent-runtime scheduler postgres redis"
for service in $services; do
  container=$(compose ps -q "$service")
  [ -n "$container" ] || fail "$service is not running"
  settings=$(docker inspect --format \
    '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Privileged}} {{.HostConfig.CapDrop}} {{.HostConfig.CapAdd}} {{.HostConfig.SecurityOpt}}' \
    "$container")
  [ "$settings" = "true false [ALL] [] [no-new-privileges:true]" ] ||
    fail "$service runs with: $settings"
  limits=$(docker inspect --format '{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}} {{.HostConfig.PidsLimit}}' "$container")
  case " $limits " in *" 0 "* | *"<nil>"*) fail "$service lacks a resource limit: $limits" ;; esac
  # No process, including the init process, runs as root.
  # Asked of Docker, because the application images have no shell.
  users=$(docker top "$container" -eo uid,pid | awk 'NR > 1 {print $1}' | sort -u)
  if [ -z "$users" ] || echo "$users" | grep -qxE '0|root'; then fail "$service has a root process"; fi
  published=$(docker inspect --format '{{len .HostConfig.PortBindings}}' "$container")
  [ "$service" = proxy ] || [ "$published" = 0 ] || fail "$service publishes a port"
done
ok "read-only, non-root, no capabilities, limited, only the proxy published"

echo "== isolation"
# Succeeds only if a TCP connection can be opened from inside the service.
reaches() {
  compose exec -T "$1" node -e "const s=require('node:net').connect({host:'$2',port:$3,timeout:3000});s.on('connect',()=>process.exit(0));s.on('error',()=>process.exit(1));s.on('timeout',()=>process.exit(1))" >/dev/null 2>&1
}
reaches api postgres 5432 || fail "the probe cannot reach what it should"
for target in "postgres 5432" "redis 6379"; do
  # shellcheck disable=SC2086
  if reaches web $target; then fail "web reaches $target"; fi
done
for service in web api scheduler; do
  if reaches "$service" 1.1.1.1 443; then fail "$service reaches the internet"; fi
done
ok "the console cannot reach the data stores; console, API and scheduler have no internet"

compose exec -T web node -e "fetch('http://127.0.0.1:3000/api/v1/auth/me').then(r=>process.exit(r.status===404?0:1),()=>process.exit(1))" ||
  fail "the console forwards API requests"
ok "the API is reached through the proxy only, not through the console"

reply=$(compose exec -T redis redis-cli ping 2>&1 || true)
case "$reply" in *NOAUTH*) ok "Redis requires its password" ;; *) fail "Redis answered: $reply" ;; esac

echo "== credentials"
ids=$(compose ps -aq)
# shellcheck disable=SC2086
configuration=$(docker inspect $ids)
logs=$(compose logs --no-color 2>&1)
for file in "$SECRETS_DIR"/*; do
  value=$(cat "$file")
  [ -n "$value" ] || continue
  # For a connection URL the password is the part that matters.
  secret=$(printf '%s' "$value" | sed -E 's#^[a-z]+://[^:]*:([^@]*)@.*#\1#')
  case "$configuration" in *"$secret"*) fail "$(basename "$file") is in a container's configuration" ;; esac
  case "$logs" in *"$secret"*) fail "$(basename "$file") is in the logs" ;; esac
done
ok "no credential appears in container configuration or logs"

echo "== front door"
work=$(mktemp -d "$PWD/.compose-lint.XXXXXX")
chmod 755 "$work"
compose cp proxy:/data/caddy/pki/authorities/local/root.crt "$work/root.crt" >/dev/null 2>&1
chmod 644 "$work/root.crt"
docker run --rm --network "container:$(compose ps -q proxy)" --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true --user 1000:1000 \
  -v "$PWD/tests/compose:/smoke:ro" -v "$work:/ca:ro" \
  -e NODE_EXTRA_CA_CERTS=/ca/root.crt growthpilot/toolbox:dev node /smoke/smoke.ts
