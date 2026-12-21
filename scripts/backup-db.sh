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

# Fail closed before creating or publishing any backup if encryption is requested
# but the `age` binary is unavailable in PATH.
if [ -n "${BACKUP_AGE_RECIPIENT:-}" ] && ! command -v age >/dev/null 2>&1; then
  echo "[backup] ERROR: BACKUP_AGE_RECIPIENT is set but 'age' binary is not available in PATH" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

WORK_DIR="$(mktemp -d "${BACKUP_DIR}/.backup-tmp.XXXXXX")"
cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BASE_NAME="stockflow_${STAMP}.sql.gz"
STAGE_GZ="${WORK_DIR}/${BASE_NAME}"

echo "[backup] starting dump to ${BACKUP_DIR}/${BASE_NAME}"
if ! docker exec "$CONTAINER_NAME" pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges \
  | gzip -9 > "$STAGE_GZ"; then
  echo "[backup] ERROR: pg_dump or gzip failed" >&2
  exit 1
fi

if [ ! -s "$STAGE_GZ" ]; then
  echo "[backup] ERROR: dump file is empty" >&2
  exit 1
fi

if ! gzip -t "$STAGE_GZ"; then
  echo "[backup] ERROR: gzip integrity check failed" >&2
  exit 1
fi

STAGE_FINAL="$STAGE_GZ"
OUT_FILE="${BACKUP_DIR}/${BASE_NAME}"

# Optional at-rest encryption before publishing / off-site transfer:
if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
  STAGE_AGE="${STAGE_GZ}.age"
  if ! age -r "$BACKUP_AGE_RECIPIENT" -o "$STAGE_AGE" "$STAGE_GZ"; then
    echo "[backup] ERROR: age encryption failed" >&2
    exit 1
  fi
  if [ ! -s "$STAGE_AGE" ]; then
    echo "[backup] ERROR: encrypted backup file is empty" >&2
    exit 1
  fi
  rm -f "$STAGE_GZ"
  STAGE_FINAL="$STAGE_AGE"
  OUT_FILE="${BACKUP_DIR}/${BASE_NAME}.age"
fi

# Atomically publish the completed artifact into BACKUP_DIR.
mv "$STAGE_FINAL" "$OUT_FILE"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$OUT_FILE" > "${OUT_FILE}.sha256"
fi

echo "[backup] completed ($(du -h "$OUT_FILE" | cut -f1))"
find "$BACKUP_DIR" \( -name 'stockflow_*.sql.gz' -o -name 'stockflow_*.sql.gz.age' -o -name 'stockflow_*.sha256' \) -type f -mtime +"$RETENTION_DAYS" -delete
echo "[backup] pruned backups older than ${RETENTION_DAYS} days"
