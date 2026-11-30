#!/bin/sh
# Chaos tests: kills and wipes the containers of the production images while they
# work, and checks that nothing is lost or done twice (PRD §5 criteria 9 and 13).
# Uses the isolated test stack and needs only Docker. Run: make test-chaos
set -eu
cd "$(dirname "$0")/.."

# Short enough to see recovery within the run.
export E2E_TASK_LEASE_SECONDS=10
export E2E_RECONCILE_AFTER_SECONDS=5

compose() { docker compose -f docker-compose.test.yml --profile e2e --profile chaos "$@"; }
driver() { compose run --rm --no-deps -T chaos-driver node chaos/driver.ts "$@"; }
step() { printf '\n== %s\n' "$1" >&2; }
healthy() { compose up -d --wait --no-deps --no-recreate "$@"; }

finish() {
  status=$?
  trap - EXIT
  if [ "$status" -ne 0 ]; then
    compose logs --tail=60 api-e2e runtime-e2e scheduler-e2e >&2 || true
  fi
  compose --profile runner down --remove-orphans
  if [ "$status" -eq 0 ]; then
    echo "chaos tests passed" >&2
  else
    echo "chaos tests FAILED" >&2
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

compose build chaos-driver
compose up -d --build --wait api-e2e runtime-e2e scheduler-e2e

step "kill the worker in the middle of a task"
state=$(driver start worker-kill)
compose kill -s SIGKILL runtime-e2e
compose start runtime-e2e
healthy runtime-e2e
killed=$(driver check worker-kill "$state")

step "wipe Redis while a task is queued"
compose stop runtime-e2e
state=$(driver start redis-flush)
keys=$(compose exec -T redis-test redis-cli DBSIZE | tr -d '\r')
[ "$keys" -gt 0 ] || { echo "nothing was queued in Redis" >&2; exit 1; }
compose exec -T redis-test redis-cli FLUSHALL
compose start runtime-e2e
healthy runtime-e2e
driver check redis-flush "$state" >/dev/null

step "restart Redis in the middle of a task"
state=$(driver start redis-restart)
compose restart redis-test
healthy redis-test
driver check redis-restart "$state" >/dev/null

step "restart every application container"
compose restart api-e2e runtime-e2e scheduler-e2e
healthy api-e2e runtime-e2e scheduler-e2e
driver persisted "$killed"
