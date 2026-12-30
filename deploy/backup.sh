#!/bin/sh
# Daily copy of the database, with rotation.
#
#   backup.sh         one copy now, then one a day (what the container runs)
#   backup.sh once    one copy now, and exit with its result
#
# A copy only gets its final name once it is known to be complete, and old
# copies are only deleted after a good new one. Do not turn this into
# `pg_dump | gzip`: the pipe returns gzip's status, so a failed dump becomes an
# empty file that looks like a copy.
set -u
# `docker exec` starts with umask 0, and a copy must not be writable by everyone.
umask 022

DEST="${BACKUP_DEST:-/backups}"
RETENTION="${BACKUP_RETENTION_DAYS:-30}"

make_copy() {
  target="${DEST}/comptabilitat-$(date +%Y%m%d-%H%M%S).sql.gz"
  # Left behind when the container was stopped halfway through a copy.
  rm -f "${DEST}"/comptabilitat-*.tmp
  echo "[backup] generant ${target}"
  if pg_dump --no-owner > "${target}.sql.tmp" &&
    tail -n 20 "${target}.sql.tmp" | grep -q 'PostgreSQL database dump complete' &&
    gzip -9 -c "${target}.sql.tmp" > "${target}.tmp" &&
    mv "${target}.tmp" "${target}"; then
    rm -f "${target}.sql.tmp"
    find "${DEST}" -name 'comptabilitat-*.sql.gz' -mtime "+${RETENTION}" -delete
    echo "[backup] fet"
  else
    rm -f "${target}.sql.tmp" "${target}.tmp"
    echo "[backup] ha fallat; les copies anteriors no s'han tocat" >&2
    return 1
  fi
}

if [ "${1:-}" = "once" ]; then
  make_copy
  exit
fi

while true; do
  if make_copy; then
    sleep 86400
  else
    sleep 3600
  fi
done
