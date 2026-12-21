# TAQVION HMS — PRD

## Original problem statement
Build TAQVION HMS: a complete, production-ready, multi-tenant Hospital Management System SaaS sold to multiple hospital owners, each with an isolated secure environment. Founder/Super Admin panel (register hospitals, subscriptions, packages, expiry, modules, credentials, unique tenant IDs, strict backend tenant isolation). Branded login with Hospital Admin, Doctor, Reception, Laboratory, Medical/Pharmacy, Billing, Nurse, Other staff; secure hashing, sessions, audit logs, optional OTP/MFA. Reception registration (full demographics, vitals, history, allergies, meds, reports), duplicate detection, UHID + QR, instant doctor sync. Appointments & queue (booking, walk-in, doctor/department-wise, tokens, live statuses, WhatsApp/SMS reminders, follow-ups, calendar). Doctor workspace & digital consultation (complaints, symptoms, HPI, exam, diagnosis w/ decision support only, notes, medicines from configurable DB, investigations, advice, follow-up, draft/complete, preview/print). A4 prescription PDF (logo, doctor, patient, Rx, signature), download/print/WhatsApp/secure link, translation to Gujarati/Hindi with doctor review. Patient communication, video consultation, laboratory, pharmacy (inventory, batches, expiry, suppliers, dispensing), billing (GST, discounts, dues, methods, daily collections, A4 invoices), patient portal, admin dashboard (charts, filters, exports), staff & departments (attendance, shifts, permissions, logs), follow-up reminders with consent, PWA (manifest, service worker, offline shell, no patient data cached, queued sync, status), security & privacy (Indian context, no false certification claims), premium light UI (#FFFFFF, #F5F9FC, #E8F8FC, #0B1B3A, #12D9FF), official TAQVION logo unchanged.

User choices: WhatsApp share links now (Business API provider later); built-in secure video room; AI translation + manual editing with doctor review; optional email OTP per user; attached logo.

## Architecture
- FastAPI (backend/server.py + core.py, routes_auth/founder/admin/clinical/ops.py, pdfs.py reportlab, emailer.py Emergent managed email, seed.py)
- MongoDB; every hospital collection carries tenant_id; `TenantCollection` wrapper forces tenant_id on every query/insert/update (app-level row security; Mongo has no native RLS)
- JWT httpOnly cookies (30 min access / 12 h refresh, SameSite=Lax), bcrypt, brute-force lock, session_version revocation, optional email OTP
- RBAC: role defaults + per-user custom module permissions, limited by hospital-enabled modules; clinical fields masked for non-clinical roles
- React + react-query (5 s live polling for queue/realtime sync), shadcn UI, recharts, qrcode.react
- PWA: public/manifest.json, public/service-worker.js (network-first shell only, never /api)
- AI translation: Claude Sonnet 5.5 via Emergent LLM key

## Personas
Founder, Hospital Admin, Doctor, Reception, Nurse, Lab tech, Pharmacist, Billing, Other staff, Patient.

## Implemented (2026-11-19)
- Founder console: hospitals CRUD, packages/modules, expiry, activate/deactivate, generated admin credentials, reset
- Branded login (role tiles, patient tab, founder tab), OTP step, idle auto sign-out
- Patients: registration w/ consent, duplicate detection, UHID, QR, vitals, documents upload, portal access
- Appointments: booking, walk-in, tokens, live queue, week calendar, portal requests, follow-ups
- Doctor desk + consultation workspace, CDS suggestions (labelled), medicine DB search, investigations, approval-gated completion → auto lab order, dispense request, follow-up, consultation invoice
- Prescription A4 view + PDF + print + secure share link + WhatsApp; Hindi/Gujarati AI/manual translation with review gate
- Lab: catalog, sample, results w/ flags, approval, PDF, share
- Pharmacy: inventory, batches/expiry, purchases, suppliers, FEFO dispensing (stock validated before deduction), counter sales, alerts
- Billing: invoices, GST toggle, discount, payments (cash/UPI/card/...), PDF, daily collections, reminders
- Communications: secure patient messages, announcements, WhatsApp log (consent-checked)
- Video: WebRTC room with REST signaling, private key link
- Admin: dashboard charts, staff/permissions, departments, attendance (offline-queued), shifts, settings/logo/GST, CSV exports, JSON backup, audit log
- Patient portal
- Fixes after testing iteration 1: SameSite=Lax cookies, atomic-validated pharmacy stock, draft prescriptions blocked from PDF/print, empty permission list respected

## Implemented (2026-11-20) — PWA install
- Install app button (login, staff header, patient portal): native install prompt on Chrome/Edge/Android, step-by-step guide on iPhone/iPad Safari and unsupported browsers; hidden once installed
- Manifest: id, maskable icons from TAQVION logo, app shortcuts (Queue, Doctor, Patients), categories
- Service worker v2 caches new icons; "new version available — Update" banner

## Backlog
P0: video access limited to assigned doctor; clear query cache on logout; reception portal-reset restriction; unreviewed translation label/print; partial dispensing; lab result completeness; OTP attempt limit; payment concurrency/idempotency; server-side consent requirement; patient edit UI; patient portal idle logout
P1: WhatsApp Business API provider (automatic reminders via scheduled job), TURN server for video, restore from backup, admin-only staff management, timezone (IST) handling, pagination on worklists, expired-batch exclusion in stock counts
P2: announcement targeting, keyboard accessibility, vitals validation, money in decimals

## Next tasks
Address remaining testing findings chosen by user; connect WhatsApp Business provider.
