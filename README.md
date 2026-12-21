# TAQVION HMS — Multi-Hospital Management Platform (Vercel Ready)

Complete TAQVION HMS application configured for **one-project deployment on Vercel** (React frontend + Node.js Express serverless API + MongoDB Atlas persistence) with zero HTTP 405 errors across every panel.

## Why HTTP 405 Happened Before & How It Is Fixed

1. **Missing Vercel API Function**: Previously `frontend/vercel.json` proxied `/api/(.*)` to an external Render URL (`taqvion-hms-api.onrender.com`), and there was no root `vercel.json` or `/api/` serverless function. When deployed to Vercel without that external backend, mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) hit static `/index.html`, causing Vercel to return **405 Method Not Allowed**.
2. **In-Memory Database**: Previously `server/db.js` stored data only in memory, which resets across serverless cold starts. It now connects directly to **MongoDB Atlas** via `MONGO_URL` with serverless connection caching and automatic indexes (while keeping an automatic in-memory fallback for zero-config local preview).
3. **Unified Serverless Architecture**: `server/app.js` is now shared between:
   - **`api/index.js`** (Vercel Serverless Function serving all `/api` and `/api/*` routes)
   - **`server.js`** (standalone Node server serving both API and `frontend/build` on port 3000)

The original React + Tailwind UI, design, branding, colors, navigation, and every role-based panel are preserved 100%:
- **Founder Panel** (`/founder`)
- **Hospital Admin Dashboard** (`/dashboard`)
- **Doctor Desk** (`/doctor`, `/consultation/:id`, `/prescription/:id`)
- **Reception / Appointments & Queue** (`/appointments`)
- **Patients & Records** (`/patients`, `/patients/:id`)
- **Laboratory** (`/lab`)
- **Pharmacy** (`/pharmacy`)
- **Billing** (`/billing`)
- **Communications** (`/communications`)
- **Staff & Departments** (`/staff`)
- **Settings, Reports & Audit Logs** (`/settings`)
- **My Work (Attendance, Shifts, Security/MFA)** (`/my-work`)
- **Patient Portal** (`/portal`)
- **Secure Share Links & Video Room** (`/share/:token`, `/video/:rid`)

## Deploy to Vercel (Recommended — Single Project)

1. Push this repository to GitHub (never commit a real `.env` file).
2. In **Vercel**, import the repository with **Root Directory set to `.` (repository root — NOT `frontend`)**.
   - `vercel.json` automatically configures:
     - **Build Command:** `npm run build`
     - **Output Directory:** `frontend/build`
     - **API Serverless Function:** `api/index.js` handling `/api` and `/api/*`
     - **SPA Fallback:** all client routes rewrite cleanly to `/index.html`
3. Add these **Environment Variables** in Vercel Project Settings → Environment Variables:
   - `MONGO_URL` — MongoDB Atlas connection string (`mongodb+srv://...`)
   - `DB_NAME` — database name (e.g., `taqvion_hms`)
   - `JWT_SECRET` — random 64-hex secret (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - `FOUNDER_EMAIL` — your founder login email
   - `FOUNDER_PASSWORD` — strong founder password (8+ chars)
   - `COOKIE_SAMESITE` — `lax` (recommended for same-origin Vercel deployment)
   - `SEED_DEMO_DATA` — `false` for production (set `true` + `DEMO_PASSWORD` only if you want sample hospitals `DEMO01` / `SUN02`)
   - *(Optional)* `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_FROM_NAME` for Email OTP
   - *(Optional)* `ANTHROPIC_API_KEY` for Hindi/Gujarati AI prescription translation
   - Leave `REACT_APP_API_URL` **empty** so the frontend calls same-origin `/api`.
4. Click **Deploy**. Verify `https://<your-app>.vercel.app/api/` returns `{"service":"TAQVION HMS","status":"ok","storage":"mongodb"}`.

## Resetting Founder Password on MongoDB Atlas

```bash
MONGO_URL="mongodb+srv://..." DB_NAME="taqvion_hms" node server/reset_founder.js --email founder@yourdomain.com
```

## Local Development

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`. Without `MONGO_URL`, the server automatically starts in local preview mode with sample data (`DEMO01`, `SUN02`). With `MONGO_URL` configured, all data persists in MongoDB Atlas.

## Original Python Backend (`backend/`)

The original FastAPI/MongoDB backend inside `backend/` is preserved intact if you ever choose to deploy it separately (e.g. via `render.yaml`).
