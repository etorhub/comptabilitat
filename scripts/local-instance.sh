#!/bin/sh
# The one local instance: http://127.0.0.1:8080.
#
# If that stack is already serving, leave it. If the port is taken by anything
# else, leave that too. Only an empty port starts the stack.

set -eu

cd "$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"

export HOST_UID="$(id -u)"
export HOST_GID="$(id -g)"

COMPOSE="docker compose -f deploy/docker-compose.local.yml"
SALUT="http://127.0.0.1:8080/salut"

say() {
  printf '%s\n' \
    "Llest: http://localhost:8080" \
    "Entra amb demo@exemple.cat / comptabilitat"
}

# True when our app container is up and the repository is mounted into it.
dev_container() {
  cid=$($COMPOSE ps -q app 2>/dev/null || true)
  [ -n "$cid" ] || return 1
  mounts=$(docker inspect -f '{{range .Mounts}}{{.Destination}} {{end}}' "$cid" 2>/dev/null || true)
  case " $mounts " in
    *" /app "*) return 0 ;;
  esac
  return 1
}

if curl -fsS --max-time 3 "$SALUT" >/dev/null 2>&1 && dev_container; then
  say
  exit 0
fi

# Ours, but from before the source mount: replace it in place.
cid=$($COMPOSE ps -q app 2>/dev/null || true)
if [ -n "$cid" ]; then
  make up
  exit 0
fi

# Nothing of ours. Connection refused (curl 7) means the port is free.
set +e
curl -sS --max-time 3 -o /dev/null "http://127.0.0.1:8080/" >/dev/null 2>&1
code=$?
set -e
if [ "$code" != "7" ]; then
  say
  printf '%s\n' "El port 8080 ja esta ocupat. Fes-lo servir: http://localhost:8080"
  exit 0
fi

make up
