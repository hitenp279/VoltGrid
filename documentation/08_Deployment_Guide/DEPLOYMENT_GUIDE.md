# Deployment Guide & Backup Procedures

## 1. API Routing & Origin Models
- **Same-Origin Reverse Proxy (`docker-compose.yml` + `frontend/Dockerfile` + `frontend/nginx.conf`):** Nginx serves the built React SPA (`try_files` fallback to `/index.html`) and proxies `location /api/` to `http://backend:8000/api/`, allowing the frontend build to use the relative same-origin path `VITE_API_URL=/api`. Note that `docker-compose.yml` specifies `postgres:17-alpine` while local development uses PostgreSQL `19.0`.
- **Split-Origin Static Hosting (`frontend/vercel.json` and `render.yaml`):** Both `frontend/vercel.json` and the `voltgrid-frontend` static service in `render.yaml` rewrite all routes (`/*`) to `/index.html` for SPA client routing **without** an `/api/*` backend proxy rule. Consequently, Vercel and Render static deployments require a **separate backend origin**:
  - Set `VITE_API_URL` at frontend build time to the backend's public HTTPS API base URL (e.g., `https://voltgrid-backend.onrender.com/api`).
  - Set `CORS_ORIGIN` on `voltgrid-backend` to the exact public HTTPS origin of the frontend (e.g., `https://voltgrid.vercel.app`; wildcard `*` is rejected by `validateProductionConfig()` in production).
  - Deploy `voltgrid-backend` (Node Web Service, `/ready` health check), `voltgrid-ml-forecast` (Python Web Service, `/health` health check, `ML_SERVICE_URL` wired on backend), and managed PostgreSQL (`DATABASE_URL`).

## 2. Verification & Deployment Status
- **Not Tested via Docker CLI / Not Publicly Deployed:** Docker CLI is unavailable on the local verification host, so container builds and `docker compose` runtime were not executed locally. No public cloud deployment on Vercel or Render has been performed.

## 3. Backup & Restore
- Backup: `pg_dump -Fc -U <user> -d VoltGrid > voltgrid_backup.dump`
- Restore: `pg_restore -U <user> -d VoltGrid --no-owner voltgrid_backup.dump`
