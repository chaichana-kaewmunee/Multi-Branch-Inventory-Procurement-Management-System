# STOCKFLOW — Production Deployment Guide

## 1. Prerequisites
- Linux VPS / Server with Docker Engine + Docker Compose v2
- Domain name with DNS `A` record pointing to the server IP (for automatic HTTPS via Caddy)
- Resend account & verified sender domain (for real account-approval emails)

## 2. Environment Configuration (`.env`)
Copy `.env.example` to `.env` and fill strong production secrets (never commit `.env`):

```env
POSTGRES_USER=stockflow
POSTGRES_PASSWORD=<strong-32-char-random-password>
API_DB_USER=api_user
API_DB_PASSWORD=<strong-32-char-random-password>
DATABASE_URL=postgresql://stockflow:<POSTGRES_PASSWORD>@localhost:15432/stockflow

PORT=3000
NODE_ENV=production
SESSION_SECRET=<openssl-rand-hex-32>
CORS_ORIGIN=https://stockflow.yourdomain.com

# Outbound Email (Resend)
RESEND_API_KEY=re_your_real_api_key
EMAIL_FROM=STOCKFLOW <no-reply@yourdomain.com>
```

## 3. Initial Database Bootstrap (Migrations + Least-Privilege `api_user`)
```bash
# 1. Start PostgreSQL
docker compose up -d db

# 2. Apply all SQL migrations as owner
bun run db:migrate

# 3. Create / verify least-privilege api_user role
bun run --cwd database src/create-api-role.ts

# 4. Seed RBAC roles & permissions
bun run --cwd database src/seed.ts
```

## 4. Start Production Stack
```bash
docker compose up -d --build db api web
docker compose ps
```
- `stockflow-db` binds only to `127.0.0.1:15432`
- `stockflow-api` binds only to `127.0.0.1:3000` (not exposed directly to the internet)
- `stockflow-web` serves the compiled SPA + proxies `/api/`, `/inventory/`, `/health` to `api:3000` with security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `server_tokens off`).

## 5. Enable Automatic HTTPS with Caddy
Run Caddy in front of `stockflow-web` using `infra/docker/Caddyfile`:
```bash
docker run -d --name stockflow-caddy \
  --network multi-branchinventoryprocurementmanagementsystem_default \
  -p 80:80 -p 443:443 \
  -e STOCKFLOW_DOMAIN=stockflow.yourdomain.com \
  -v "$(pwd)/infra/docker/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v caddy_data:/data -v caddy_config:/config \
  caddy:2-alpine
```

## 6. Automated Daily PostgreSQL Backups
```bash
chmod +x scripts/backup-db.sh
# Add daily 02:00 UTC cron job:
(crontab -l 2>/dev/null; echo "0 2 * * * $(pwd)/scripts/backup-db.sh >> /var/log/stockflow-backup.log 2>&1") | crontab -
```

### Restore Drill
```bash
gunzip -c /var/backups/stockflow/stockflow_YYYYMMDDTHHMMSSZ.sql.gz \
  | docker exec -i stockflow-db psql -U stockflow -d stockflow
```

### Idempotency-key cleanup
Idempotency responses are retained for 30 days. Schedule the bounded cleanup
daily from the application repository root; the script uses `DATABASE_URL`
from the production `.env`:
```bash
# Example cron entry (adjust the deployment path and log location):
0 3 * * * cd /opt/stockflow && set -a && . ./.env && set +a && bun run db:idempotency:prune >> /var/log/stockflow-idempotency-prune.log 2>&1
```
The cleanup skips rows locked by active requests and can be safely rerun.

## 7. Post-Deploy UAT Checklist (`https://stockflow.yourdomain.com` or `http://localhost:5173`)
1. Sign in as `owner@stockflow.local` and verify Dashboard KPIs, Light/Dark Mode toggle, and TH/EN switch.
2. Open a Purchase Order / GRN detail drawer → click **Print / PDF** and verify clean light print preview.
3. Click **Export CSV** on Products, Warehouses, Suppliers, and Audit Trail and open in Excel to verify Thai UTF-8 rendering.
4. Register a new account at `/register` → verify pending login is rejected (`403`) → approve at `/settings/users` → verify real email delivery via Resend and successful login.
