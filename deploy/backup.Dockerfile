# The daily copy of the database.
#
# The script goes inside the image instead of being mounted: Portainer clones
# the repository inside its own container, so a relative path in the Compose
# file does not exist on the NAS. Docker then creates an empty directory with
# the script's name, and the container restarts forever without an error.
FROM postgres:16-alpine

COPY deploy/backup.sh /backup.sh

# Unhealthy when there is no copy from the last 26 hours.
HEALTHCHECK --interval=5m --timeout=10s --start-period=5m --retries=1 \
  CMD find /backups -name 'comptabilitat-*.sql.gz' -mmin -1560 | grep -q .

ENTRYPOINT ["/bin/sh", "/backup.sh"]
