#!/bin/sh
# Punt d'entrada compartit pel servidor web i pel planificador.
set -e

espera_la_base_de_dades() {
  i=0
  until bun -e '
    import { db, closeDb } from "./src/db/client.ts";
    import { sql } from "drizzle-orm";
    await db.execute(sql`select 1`);
    await closeDb();
  ' >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -ge 60 ]; then
      echo "La base de dades no respon" >&2
      exit 1
    fi
    echo "Esperant la base de dades ($i/60)…"
    sleep 2
  done
}

case "$1" in
  app)
    espera_la_base_de_dades
    # Nomes el servidor web aplica les migracions, per no fer-les dues
    # vegades alhora.
    exec bun run src/server.ts
    ;;
  dev)
    # Local stack only. The repository is bind-mounted over /app and
    # node_modules lives in a volume, so a save shows up without a rebuild:
    # the server restarts, and Tailwind recompiles the stylesheet in place.
    # Drop to the host user first so public/app.css is not owned by root.
    if [ "$(id -u)" = "0" ] && [ -n "${HOST_UID:-}" ] && [ "$HOST_UID" != "0" ] &&
      command -v su-exec >/dev/null 2>&1; then
      uid="$HOST_UID"
      gid="${HOST_GID:-$HOST_UID}"
      mkdir -p node_modules
      owner=""
      if [ -f node_modules/.host-owner ]; then
        owner=$(cat node_modules/.host-owner)
      fi
      if [ "$owner" != "$uid:$gid" ]; then
        chown -R "$uid:$gid" node_modules
        printf '%s\n' "$uid:$gid" > node_modules/.host-owner
        chown "$uid:$gid" node_modules/.host-owner
      fi
      exec su-exec "$uid:$gid" "$0" dev
    fi
    espera_la_base_de_dades
    bun install --frozen-lockfile
    bun run css
    # Own session, so a server restart does not take the stylesheet watcher with it.
    # `--watch=always` (see package.json) keeps it alive with no terminal on stdin.
    if command -v setsid >/dev/null 2>&1; then
      setsid bun run css:watch &
    else
      bun run css:watch &
    fi
    exec bun run --watch --no-clear-screen src/server.ts
    ;;
  worker)
    espera_la_base_de_dades
    # El planificador no les aplica: espera que el servidor ho hagi fet.
    export SKIP_MIGRATIONS=true
    exec bun run src/workers/scheduler.ts
    ;;
  *)
    exec "$@"
    ;;
esac
