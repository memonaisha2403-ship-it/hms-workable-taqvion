# TAQVION HMS — Step-by-Step Deployment Guide

This guide deploys your **exact** TAQVION HMS app using:

- **MongoDB Atlas** — database (stores all hospitals, users, patients, invoices)
- **Render** — Python/FastAPI backend (`backend/` folder)
- **Vercel** — React frontend (`frontend/` folder), with `/api/*` proxied to Render so cookies work on every browser (including Safari and iPhone)

> **Why not host inside Google AI Studio?**
> Google AI Studio can only run a Node.js web app on port 3000 with an ephemeral filesystem and cannot connect directly over TCP to MongoDB Atlas or install Python `pip` packages. Deploying to Atlas + Render + Vercel runs your original FastAPI, MongoDB, bcrypt, and ReportLab PDF stack unchanged.

---

## Step 1: Create Your Database (MongoDB Atlas)

1. Go to **https://www.mongodb.com/cloud/atlas/register** and sign in (or create a free account).
2. Click **Create** (or **Build a Cluster**).
3. Choose **Free (M0)**, pick a region close to India (for example **AWS / Mumbai `ap-south-1`**), name it `taqvion`, and click **Create Deployment**.
4. In the popup **Connect to taqvion**:
   - Under **Create a database user**, enter:
     - **Username:** `taqvion_app`
     - **Password:** click **Autogenerate Secure Password** (or type a strong password using **only letters and numbers** so you do not have to URL-encode special symbols). Save this password in a notepad for now.
   - Click **Create Database User**.
   - Click **Choose a connection method** → **Drivers**.
   - Under **Add your connection string into your application code**, copy the link. It looks like:
     ```text
     mongodb+srv://taqvion_app:<db_password>@taqvion.xxxxx.mongodb.net/?retryWrites=true&w=majority&appName=taqvion
     ```
   - Replace `<db_password>` (including the `<` and `>`) with the password you saved. Keep this as your **`MONGO_URL`**.
5. In the left sidebar, click **Network Access** → **+ Add IP Address** → click **Allow Access from Anywhere** (`0.0.0.0/0`) → click **Confirm**. (Wait until the status turns **Active**.)

---

## Step 2: Prepare Your GitHub Repository

1. Unzip your original `hmtaqvion-main.zip` on your computer (or clone `memonaisha2403-ship-it/hmtaqvion`).
2. Apply only the changed and added deployment files from this package:
   - **Replace:** `frontend/package.json`, `frontend/public/index.html`, `frontend/vercel.json`, `backend/emailer.py`
   - **Add:** `backend/reset_founder.py`, `backend/Procfile`, `backend/.python-version`, `render.yaml`, `.env.production.example`, `DEPLOYMENT_GUIDE.md`
3. **Update `frontend/yarn.lock`** (only if your copy has a `yarn.lock` containing `assets.emergent.sh` — the GitHub import had no `yarn.lock` committed):
   - Open a terminal inside `frontend/` and run:
     ```bash
     yarn install
     ```
   - Confirm `assets.emergent.sh` does not appear inside `frontend/yarn.lock`.
4. Commit and push to your GitHub repository (create a **Private** repository on https://github.com/new if you want a fresh repo). **Never** upload a real `.env` file.

---

## Step 3: Deploy the Backend (Render)

1. Go to **https://render.com** and sign in with GitHub.
2. Click **New +** → **Web Service**.
3. Select your `hmtaqvion` GitHub repository and click **Connect**.
4. Fill in these exact fields:
   - **Name:** `taqvion-hms-api` (remember the exact URL Render shows, e.g. `https://taqvion-hms-api.onrender.com`)
   - **Language / Runtime:** `Python 3`
   - **Branch:** `main`
   - **Region:** `Singapore` (closest Render region to India)
   - **Root Directory:** `backend`
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `uvicorn server:app --host 0.0.0.0 --port $PORT`
   - **Instance Type:** `Free` (for testing) or `Starter` (recommended for live hospitals so it never sleeps)
5. Scroll down to **Environment Variables** and click **Add Environment Variable** for each row:

| Key | Value |
|---|---|
| `PYTHON_VERSION` | `3.11.11` |
| `MONGO_URL` | Paste your full MongoDB Atlas string from Step 1 |
| `DB_NAME` | `taqvion_hms` |
| `JWT_SECRET` | Paste a strong random 64-character secret (see Step 4 below) |
| `FOUNDER_EMAIL` | Your chosen founder email (e.g. `admin@taqvion.com`) |
| `FOUNDER_PASSWORD` | Your chosen strong founder password |
| `CORS_ORIGINS` | Temporarily `https://localhost:3000` (we will update this in Step 6 once Vercel gives us the frontend URL) |
| `COOKIE_SAMESITE` | `lax` |
| `EMAIL_FROM_NAME` | `TAQVION HMS` |
| `SEED_DEMO_DATA` | `false` (or `true` only if you want sample hospitals `DEMO01` and `SUN02`) |
| `DEMO_PASSWORD` | Leave blank unless `SEED_DEMO_DATA` is `true` |
| `RESEND_API_KEY` | Optional — leave blank unless enabling Email OTP |
| `EMAIL_FROM` | Optional — e.g. `no-reply@yourdomain.com` (verified sender in Resend) |
| `ANTHROPIC_API_KEY` | Optional — leave blank unless enabling Hindi/Gujarati AI translation |

6. Click **Deploy Web Service** and wait 2–4 minutes until the status says **Live**.
7. Copy your backend URL from the top of the page (for example `https://taqvion-hms-api.onrender.com`).
8. Open `https://taqvion-hms-api.onrender.com/api/` in your browser. You must see:
   ```json
   {"service":"TAQVION HMS","status":"ok"}
   ```

---

## Step 4: How to Generate a Strong `JWT_SECRET`

`JWT_SECRET` must be at least **32 bytes** of random text. Run **one** of these commands:

- **Mac / Linux (Python):**
  ```bash
  python3 -c "import secrets; print(secrets.token_hex(32))"
  ```
- **Windows / Mac / Linux (Node.js):**
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
- **Or in Render Blueprint (`render.yaml`):** Render generates it automatically.

Never share `JWT_SECRET`. Changing it later logs out all users.

---

## Step 5: Point Vercel's API Proxy to Your Render URL

1. In your GitHub repo, open `frontend/vercel.json`.
2. Check line 5:
   ```json
   "destination": "https://taqvion-hms-api.onrender.com/api/$1"
   ```
3. If your Render URL is different from `https://taqvion-hms-api.onrender.com`, replace it with your exact Render URL (keep `/api/$1` at the end and **no** trailing slash after `$1`). Commit and push.

---

## Step 6: Deploy the Frontend (Vercel)

1. Go to **https://vercel.com** and sign in with GitHub.
2. Click **Add New…** → **Project**.
3. Find your `hmtaqvion` repository and click **Import**.
4. Fill in these exact settings:
   - **Framework Preset:** `Create React App`
   - **Root Directory:** click **Edit**, choose `frontend`, click **Continue**
   - **Build and Output Settings:**
     - **Install Command:** `yarn install`
     - **Build Command:** `yarn build`
     - **Output Directory:** `build`
   - **Environment Variables:** leave `REACT_APP_API_URL` **empty** (or do not add it at all). Because of the `/api/(.*)` proxy in `frontend/vercel.json`, the app calls `/api` on its own domain.
5. Click **Deploy** and wait 2–3 minutes.
6. Copy your live Vercel URL (for example `https://taqvion-hms.vercel.app`).

---

## Step 7: Connect `CORS_ORIGINS` and `COOKIE_SAMESITE`

1. Go back to **Render** → your `taqvion-hms-api` service → **Environment**.
2. Edit **`CORS_ORIGINS`** and set it to your exact Vercel URL, with **no trailing slash**:
   ```text
   https://taqvion-hms.vercel.app
   ```
3. Confirm **`COOKIE_SAMESITE`** is set to **`lax`**.
4. Click **Save, rebuild, and deploy**. Wait until the service is **Live** again.

*(Only if you ever decide NOT to use the Vercel `/api` proxy: set `REACT_APP_API_URL` in Vercel to `https://taqvion-hms-api.onrender.com`, and set `COOKIE_SAMESITE=none` in Render. Note that Safari may block cross-site cookies without the proxy.)*

---

## Step 8: First Founder Login & Password Recovery

1. Open your Vercel URL (e.g. `https://taqvion-hms.vercel.app`).
2. Click the **Founder** tab (you do **not** enter a hospital code).
3. Enter the exact **`FOUNDER_EMAIL`** and **`FOUNDER_PASSWORD`** you placed in Render Environment Variables.
4. Click **Sign in**. You will land on `/founder` where you can create hospitals, pick packages/modules/expiry, activate/deactivate hospitals, and reset admin passwords.

### Important: If you change `FOUNDER_PASSWORD` later

`seed.py` only creates the founder account when **no** founder with that email exists yet. Editing `FOUNDER_PASSWORD` in Render later does **not** overwrite the existing password in MongoDB.

To reset your founder password (or create a founder with a new email) at any time:

1. In Render (Starter plan or higher), open your `taqvion-hms-api` service → **Shell** tab.
   *(On Render's Free plan, Shell is disabled — run the same command from your own computer after installing `backend/requirements.txt` and exporting `MONGO_URL`, `DB_NAME`, and `JWT_SECRET`.)*
2. Run:
   ```bash
   python reset_founder.py --email founder@yourdomain.com
   ```
3. Type your new password twice (at least 8 characters). It immediately updates MongoDB and logs out all old founder sessions.

---

## Step 9: Optional — Enable Email OTP (via Resend)

1. Create a free account at **https://resend.com**.
2. Click **Domains** → **Add Domain** → add your domain (e.g. `yourdomain.com`) and copy the DNS records into your domain registrar until verified.
3. Click **API Keys** → **Create API Key** → copy the key (`re_...`).
4. In **Render** → **Environment**, set:
   - `RESEND_API_KEY` = `re_...`
   - `EMAIL_FROM` = `no-reply@yourdomain.com`
   - `EMAIL_FROM_NAME` = `TAQVION HMS`
5. Click **Save, rebuild, and deploy**. Staff can now toggle Email OTP in **My Work** or the **Staff** table.

---

## Step 10: Connect a Custom Domain (Optional)

1. In **Vercel** → your project → **Settings** → **Domains**.
2. Type your domain (e.g. `app.yourdomain.com`) and click **Add**.
3. Follow the DNS instructions shown by Vercel (usually a `CNAME` record pointing `app` to `cname.vercel-dns.com`). Wait for the green **Valid Configuration** check and automatic HTTPS certificate.
4. Go to **Render** → **Environment** → update **`CORS_ORIGINS`** to include your custom domain (or both during transition, comma-separated, no spaces or trailing slashes):
   ```text
   https://app.yourdomain.com,https://taqvion-hms.vercel.app
   ```
5. Click **Save, rebuild, and deploy**. Keep `COOKIE_SAMESITE=lax`.
