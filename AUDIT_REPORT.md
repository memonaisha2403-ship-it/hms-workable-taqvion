# TAQVION HMS Audit and Deployment Report

## Executive summary

The existing React/CRACO and FastAPI/MongoDB project was repaired in place. The original project was copied to a sibling backup before repairs and all 131 original files were SHA-256 verified against that backup. The backend folder was normalized from `bakend` to `backend`; the original `frontend/plugins/public` directory was retained.

Static inspection found and repaired the CRA public-folder placement, incorrect/case-sensitive React imports, three page import targets that did not match existing filenames, an empty API client, a service-worker filename mismatch, zero-byte assets in the active public/backend asset locations, and a wrapper using the old `react-resizable-panels` API while the manifest pins version 3. Backend startup/configuration, authentication session revocation, CORS, demo seeding, MFA attempt limits, audit events, and logo input validation were also hardened.

This is **not a production-readiness certification**. A production frontend build, Python syntax/runtime checks, FastAPI startup, MongoDB connectivity, and end-to-end authorization/tenant tests could not run because Node.js, Yarn, and a usable Python runtime are unavailable in this environment. No live credentials or database were supplied.

## Inspection scope and constraints

Inspected the project tree, frontend entry/routing/components/pages/hooks/API call sites, CRA/CRACO and Tailwind/PostCSS configuration, manifests and lockfiles, PWA files, backend startup/core/auth/route/schema/database/seed/email/PDF modules, environment examples, and project PRD/design/auth notes.

- The working directory had no `.git` metadata or remote configuration. The GitHub repository structure and history therefore could not be verified.
- The usable Yarn v1 lockfile is `frontend/yarn.lock`. The root `yarn.lock` is only a placeholder; deployment/builds must run with `frontend` as the working directory.
- No real `.env` files were present or added.
- No backend test modules were found; `tests/__init__.py` is empty.
- Several original optional/image files were zero bytes. The original plugin tree was preserved; required public and backend destinations now contain generated TAQVION-branded assets based on the project’s documented mark/colors.

## Findings and repairs

### Frontend and Vercel

1. CRA expected `frontend/public/index.html`, but the entry page and PWA assets were under `frontend/plugins/public`. Copied the public files into `frontend/public` without removing the original plugin directory. Preserved the original page there and applied the necessary registration/security updates to the public copy.
2. `frontend/src/index.js` imported `@/App` although the real file is `app.js`; app CSS import casing was also inconsistent. Imports now match the existing lowercase filenames.
3. Three route imports did not match existing files (`PatientDetail`, `Appointments`, `Communications` versus `patientdetails.jsx`, `appoinment.jsx`, `communication.jsx`). Imports now resolve to the actual existing pages; feature files were not randomly renamed.
4. `frontend/src/lib/api.js` was empty despite widespread use. It now provides the observed API call surface, `/api` base normalization via `REACT_APP_API_URL`, credentialed cookie requests, refresh/retry handling, logout notification on expired sessions, error formatting, query/mutation helpers, and existing formatting/PDF/download helpers. It does not store JWTs in local storage or substitute mock data.
5. HTML referenced `/service-worker.js`, while the existing file was `service-work.js`. Added the expected worker file, retained the original filename, advanced the shell cache version, and configured worker revalidation. The worker excludes API requests; sensitive API data is not part of its shell cache.
6. Corrected optional health-check import locations and implemented the previously empty health-check modules.
7. Created valid public icons/favicon/logo and backend logo assets where the required destination files were empty. The original plugin asset files and directory remain preserved.
8. Added `frontend/vercel.json` with SPA fallback, security headers, and service-worker revalidation. Updated the frontend environment example to show a separate FastAPI origin; `/api` is suitable only when a same-origin API proxy is actually configured.
9. Updated the unused resizable UI wrapper from `PanelGroup`/`PanelResizeHandle` to the v3 `Group`/`Separator` exports required by the pinned `react-resizable-panels@3.0.1`.
10. Moved the test ID constants from the misspelled `testlds` directory to `testIds`.

### Backend and security

- Renamed `bakend` to `backend` and verified there are no remaining references to the misspelled directory.
- Added fail-fast checks for `MONGO_URL`, `DB_NAME`, and a `JWT_SECRET` of at least 32 bytes; added validation/configuration for `COOKIE_SAMESITE`.
- Rejected wildcard CORS and restricted configured origins, methods, and headers. Added origin checks for mutating API requests and no-store/nosniff headers on API responses.
- Startup now awaits index creation and surfaces database/index startup failures instead of silently continuing.
- Demo data seeding is disabled by default and requires explicit `SEED_DEMO_DATA=true` plus `DEMO_PASSWORD`.
- Email configuration is optional for startup; email MFA reports a configuration error when invoked without its email service key.
- Logout increments the session version to revoke issued tokens. Added MFA attempt throttling and audit events for password/MFA operations.
- Added audit events for patient document reads and vitals writes, escaped audit-search regex input, and bounded/validated uploaded hospital logo data as PNG/JPEG.

The existing multi-tenant database wrapper and role/permission checks were preserved; no database migration was made. Tenant isolation and authorization have not been integration-tested against MongoDB.

## Changed and added files

### Backend folder move

All backend files were moved from `bakend/` to `backend/`:

`core.py`, `emailer.py`, `logo.jpeg`, `pdfs.py`, `pytest.ini`, `requirements.txt`, `routes_admin.py`, `routes_auth.py`, `routes_clinical.py`, `routes_founder.py`, `routes_ops.py`, `seed.py`, and `server.py`.

### Backend edits/additions

- Edited: `backend/core.py`, `backend/server.py`, `backend/emailer.py`, `backend/seed.py`, `backend/routes_admin.py`, `backend/routes_auth.py`, `backend/routes_clinical.py`.
- Added: `backend/.env.example`; generated/replaced the empty destination `backend/logo.jpeg`.
- Moved without other reported source edits: `backend/pdfs.py`, `backend/routes_founder.py`, `backend/routes_ops.py`, `backend/pytest.ini`, `backend/requirements.txt`.

### Frontend edits/additions

- Edited: `.gitignore`, `frontend/craco.config.js`, `frontend/plugins/health_check/health-endpoints.js`, `frontend/plugins/health_check/webpack-health-plugin.js`, `frontend/plugins/public/service-work.js`, `frontend/.env.example`, `frontend/src/index.js`, `frontend/src/app.js`, `frontend/src/components/appshell.jsx`, `frontend/src/components/bookdialog.jsx`, `frontend/src/components/ui/resizable.jsx`, `frontend/src/lib/api.js`, and `frontend/src/pages/appoinment.jsx`, `billing.jsx`, `doctor.jsx`, `lab.jsx`, `login.jsx`, `mywork.jsx`, `patientdetails.jsx`, `patients.jsx`, `pharmacy.jsx`, `portal.jsx`, `prescription.jsx`, `settings.jsx`, `share.jsx`, and `staff.jsx`.
- Added: `frontend/vercel.json`, `frontend/public/index.html`, `frontend/public/manifest.json`, `frontend/public/service-work.js`, `frontend/public/service-worker.js`, `frontend/public/favicon.png`, `frontend/public/icons/icon-180.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-192.png`, `icon-maskable-512.png`, `frontend/public/icons/logo.jpeg`, and `frontend/src/constants/testIds/{auth.js,home.js,index.js}`.
- Moved: `frontend/src/constants/testlds/{auth.js,home.js,index.js}` to `frontend/src/constants/testIds/`.
- Dependency manifests and lockfiles were not changed.

## Static validation actually performed

- Parsed `frontend/package.json`, `frontend/vercel.json`, and `frontend/public/manifest.json` as JSON successfully.
- Confirmed the required public entry, manifest, worker, favicon, and main icons exist and are non-empty. Every icon referenced by the manifest exists.
- Confirmed the copied HTML references `/service-worker.js`; the copied worker uses the v3 shell cache and excludes `/api` requests.
- Confirmed no `bakend` references remain and no real `.env` file is present in the project.
- A prior source import-target check reported zero missing/case-mismatched paths. A frontend-source credential-pattern scan found no private-key blocks, common AWS/API key patterns, or embedded credentialed MongoDB URLs.
- The `react-resizable-panels` wrapper was aligned with the package’s v3 API by source inspection; this was not build-verified.

These are static checks, not a substitute for compilation or runtime tests.

## Tests not run / remaining verification

| Check | Result | Reason |
|---|---|---|
| `yarn install` | Not run | Yarn and Node.js are unavailable |
| `yarn build` / CRA import and Linux case-sensitive compilation | Not run | Yarn and Node.js are unavailable |
| Frontend route/page browser tests | Not run | No running frontend/browser test environment |
| Backend dependency install / Python syntax check | Not run | No usable Python runtime available |
| FastAPI startup and health endpoints | Not run | Python runtime and deployment environment unavailable |
| Authentication, role permissions, cookie refresh/logout | Not run | No runtime/database credentials |
| MongoDB connectivity and cross-hospital isolation | Not run | No MongoDB connection/configuration supplied |
| Integration/feature tests | Not run | No test suite or runtime available |

No test is represented as passing unless it was actually executed.

The project PRD also identifies operational items that need explicit verification/implementation before a production launch, including payment concurrency/idempotency and server-side consent enforcement. The payment path currently updates an invoice and records a payment in separate operations; concurrent requests and retry/idempotency behavior were not addressed in this deployment repair. The PRD’s remaining feature backlog should be triaged separately rather than treated as covered by the static audit.

## Vercel frontend settings

- **Root Directory:** `frontend`
- **Framework Preset:** Create React App
- **Build Command:** `yarn build`
- **Output Directory:** `build`
- **Install/lockfile context:** Yarn v1; use `frontend/yarn.lock`
- **Environment variable:** `REACT_APP_API_URL=https://<your-deployed-fastapi-origin>` (replace with the real HTTPS backend origin; the client appends `/api` if absent). Use `/api` only if Vercel is configured with a same-origin API proxy. No such backend proxy is defined in the current `vercel.json`.

## Backend deployment

Deploy `backend/` separately on a Python ASGI-capable service. Install from `backend/requirements.txt`, configure the environment variables below in the provider’s secret manager, then start from the `backend` working directory with:

```text
uvicorn server:app --host 0.0.0.0 --port $PORT
```

The backend requires a reachable MongoDB deployment and production CORS/cookie settings before it can serve the frontend. The backend has no deployment-specific Dockerfile or provider manifest in this project.

### Environment variables

Required:

- `MONGO_URL` — MongoDB connection string (secret).
- `DB_NAME` — database name.
- `JWT_SECRET` — unique random secret of at least 32 bytes (secret).
- `FOUNDER_EMAIL` — initial founder account email.
- `FOUNDER_PASSWORD` — strong unique initial founder password (secret).
- `CORS_ORIGINS` — comma-separated exact frontend origin(s), including the deployed Vercel domain.

Configurable/optional:

- `COOKIE_SAMESITE` — `lax` by default. For cross-site frontend/backend deployments, configure `none` and ensure HTTPS/secure cookies; same-site sibling subdomains are preferable where practical.
- `EMERGENT_EMAIL_KEY` — required only for email MFA.
- `EMAIL_FROM_NAME` — sender display name.
- `EMERGENT_LLM_KEY` — required only when AI translation is invoked.
- `SEED_DEMO_DATA` — leave `false` in production.
- `DEMO_PASSWORD` — required only if demo seeding is explicitly enabled.

No secret values are included in this report.

## Backup and deliverables

- Verified untouched original backup: `TAQVION-HMS-original-backup-20261217-194013` beside the project directory.
- The repaired project remains in the opened workspace.
- The repaired-project ZIP is provided separately with this report.

