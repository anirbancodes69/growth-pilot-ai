#!/bin/sh
# Creates a complete set of random credentials for docker-compose.prod.yml, for a
# local trial of the production stack. It never overwrites an existing set.
# A real deployment provides these files from its secret store
# (docs/DEPLOYMENT.md §4). Usage: scripts/prod-secrets.sh [directory]
set -eu
cd "$(dirname "$0")/.."
directory=${1:-./secrets/prod}

if [ -e "$directory/database_url" ]; then
  echo "secrets already exist in $directory (left unchanged)"
  exit 0
fi
if [ -d "$directory" ] && [ -n "$(ls -A "$directory")" ]; then
  echo "$directory holds an incomplete set of secrets; check it and remove it first" >&2
  exit 1
fi

# Only the owner of the host directory can reach the files. Inside a container the
# mounted file is read by an unprivileged user, so the file itself is readable.
umask 077
mkdir -p "$directory"
chmod 700 "$directory"

random() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 40; }
write() {
  printf '%s\n' "$2" >"$directory/$1"
  chmod 444 "$directory/$1"
}
database() { printf 'postgres://%s:%s@postgres:5432/growthpilot' "$1" "$2"; }

admin=$(random)
redis=$(random)
write postgres_password "$admin"
write redis_password "$redis"
write redis_url "redis://:$redis@redis:6379"
write database_admin_url "$(database growthpilot "$admin")"
for role in owner worker system readonly; do
  write "database_${role}_url" "$(database "growthpilot_$role" "$(random)")"
done
write database_url "$(database growthpilot_app "$(random)")"
# Empty: no model provider. Put the key here before choosing LLM_PROVIDER=anthropic.
: >"$directory/anthropic_api_key"
chmod 444 "$directory/anthropic_api_key"

echo "created local production secrets in $directory"
