#!/usr/bin/env bash
# Automated PostgreSQL backup for STOCKFLOW with retention pruning.
# Usage (cron daily at 02:00):
#   0 2 * * * /opt/stockflow/scripts/backup-db.sh >> /var/log/stockflow-backup.log 2>&1

set -euo pipefail
umask 077

BACKUP_DIR="${BACKUP_DIR:-/var/backups/stockflow}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
CONTAINER_NAME="${CONTAINER_NAME:-stockflow-db}"
POSTGRES_USER="${POSTGRES_USER:-stockflow}"
POSTGRES_DB="${POSTGRES_DB:-stockflow}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="$BACKUP_DIR/stockflow_${STAMP}.sql.gz"

echo "[backup] starting dump to $OUT_FILE"
docker exec "$CONTAINER_NAME" pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges \
  | gzip -9 > "$OUT_FILE"

if [ ! -s "$OUT_FILE" ]; then
  echo "[backup] ERROR: dump file is empty" >&2
  rm -f "$OUT_FILE"
  exit 1
fi

echo "[backup] completed ($(du -h "$OUT_FILE" | cut -f1))"
find "$BACKUP_DIR" -name 'stockflow_*.sql.gz' -type f -mtime +"$RETENTION_DAYS" -delete
echo "[backup] pruned backups older than ${RETENTION_DAYS} days"
