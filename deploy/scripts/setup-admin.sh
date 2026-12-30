#!/usr/bin/env bash
# Primer usuari i permisos d'espais després del desplegament.
set -euo pipefail

EMAIL="${1:-}"
NAME="${2:-Administrador}"
PASSWORD="${3:-}"

# By label, not with `docker compose exec`: Compose takes the project name from
# the folder, and here that would be «deploy», not the Portainer stack.
STACK_NAME="${STACK_NAME:-comptabilitat}"
APP="$(docker ps -q \
  --filter "label=com.docker.compose.project=${STACK_NAME}" \
  --filter "label=com.docker.compose.service=app" | head -n 1)"
if [[ -z "$APP" ]]; then
  echo "ERROR: No hi ha cap contenidor «app» en marxa a l'stack ${STACK_NAME}." >&2
  echo "Si l'stack té un altre nom: STACK_NAME=nom bash $0 ..." >&2
  exit 1
fi

if [[ -z "$EMAIL" ]]; then
  read -rp "Correu de l'administrador: " EMAIL
fi

if [[ -z "$PASSWORD" ]]; then
  PASSWORD="$(openssl rand -base64 18)"
  GENERATED=true
else
  GENERATED=false
fi

echo "==> Creant usuari administrador ${EMAIL}..."
docker exec "$APP" bun run cli crea-usuari \
  --email "$EMAIL" --nom "$NAME" --admin --password "$PASSWORD"

echo "==> Atorgant accés als tres espais..."
for ledger in personal calella pardals; do
  docker exec "$APP" bun run cli dona-acces \
    --email "$EMAIL" --espai "$ledger" --rol admin
  echo "    ${ledger}: admin"
done

echo ""
echo "=== Següents passos ==="
if [[ "${GENERATED:-false}" == true ]]; then
  echo "Contrasenya generada: ${PASSWORD}"
fi
echo "1. Entra a \${PUBLIC_BASE_URL:-la URL publica} amb ${EMAIL}"
echo "2. Ves a Administració → Bancs → Connecta un banc"
echo "3. Assigna cada compte al seu espai i prem Sincronitza"
