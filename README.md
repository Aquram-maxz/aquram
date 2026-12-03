# AQURAM

**Scan. Verify. Protect.** — QR ticket scanning, official registry & fraud detection.

A complete, production-shaped ticket verification platform: upload the official ticket PDF,
extract and review every ticket, register it in a persistent database, then scan at the gate
with real-time server-side verification, sequential scan history, fraud detection and CSV
reports.

---

## What it does

| Area | Capability |
|---|---|
| **Ticket Registry** | Multi-page PDF upload → text + QR extraction from every page, configurable regex rules, manual field mapping, per-row review before registration |
| **Official database** | Persistent SQLite (survives restarts), searchable by number / ID / holder / category / payload |
| **Scanner** | Live camera (rear default, switchable), QR image upload, auto-stop after a read, *Scan another ticket* |
| **Verification** | Four outcomes: **Valid** (registered, first use) · **Duplicate** (already scanned) · **Unregistered** (not in registry) · **Suspicious** (altered / conflicting / mismatched) |
| **Atomicity** | `BEGIN IMMEDIATE` transaction + conditional claim — two stations can never both accept one ticket; the original scan is never overwritten |
| **Scan history** | Every attempt numbered `SCAN 0001, 0002 …` per event, newest first, filterable, totals per outcome |
| **Dashboard** | Registered / scans / valid / duplicates / suspicious / unused + latest attempts |
| **Reports** | CSV exports: full history, tickets, rejected attempts, unused, entry report |
| **Security** | Admin login (scrypt), session tokens, audit trail, all API routes protected, no secrets in the frontend |

---

## Run locally

```bash
npm install
npm run fixtures     # generate test PDFs + QR images in ./fixtures
npm run build        # build the React client → client/dist
npm start            # http://localhost:4310
```

**Login:** `admin` / `aquram2026` (set your own in `.env` before first run).

Development with hot reload (two terminals):

```bash
npm start            # API on :4310
npm run dev:client   # Vite on :5173, proxies /api → :4310
```

### .env

```ini
PORT=4310
AQURAM_ADMIN_USER=admin
AQURAM_ADMIN_PASSWORD=change-me
```

> On **first** start with no password set, AQURAM generates one and prints it once to the
> server console. The password is stored only as a scrypt hash.

### Reset demo data

Delete `data/aquram.db` (and `data/*.pdf`) and restart — schema and admin are recreated.

---

## Test it

```bash
npm test             # unit + HTTP tests (in-process server, temp DB)
node tools/smoke-api.mjs   # full end-to-end API test (48 checks; needs a running server)
```

Manual quick pass with the fixtures:

1. **Ticket Registry** → upload `fixtures/tickets-basic.pdf` → 6 tickets extracted → register.
2. **QR Scanner** → upload `fixtures/qr-valid.png` → **TICKET VERIFIED** (green).
3. Upload `qr-valid.png` again → **DUPLICATE TICKET** (red).
4. Upload `qr-unknown.png` → **TICKET NOT REGISTERED** (orange).
5. Upload `qr-altered.png` → **VERIFICATION WARNING** (yellow).
6. **Scan History** → `SCAN 0001…0004`, newest first, totals correct.
7. **Reports** → download each CSV.

`fixtures/tickets-noqr.pdf` (extraction without QR) and `fixtures/tickets-conflict.pdf`
(re-issued ticket → conflicting registration → scans become *suspicious*) cover fraud cases.

---

## Deployment (split hosting)

The UI and API are deployable **separately** — this is the supported topology:

```
┌─────────────────────────┐         ┌──────────────────────────────┐
│  Netlify (static UI)    │  /api   │  Node host (Render, Railway, │
│  client/dist            │ ──────► │  Fly.io, VPS…)              │
│  VITE_API_BASE set      │  CORS   │  Express + SQLite on a disk  │
└─────────────────────────┘         └──────────────────────────────┘
```

### 1. Backend (do this first)

Any host that runs `npm start` with a **persistent disk** for the database:

**Render example**

1. Push this repo to GitHub → New → *Web Service* → select the repo.
2. Build command: `npm install && npm run build` · Start command: `npm start`.
3. Environment → add:
   - `AQURAM_ADMIN_PASSWORD` — set it **before** first deploy (or grab the generated one from the first log)
   - `ALLOWED_ORIGINS` — `https://your-site.netlify.app`
   - `DATA_DIR` — `/var/data` (after attaching a Disk mounted at `/var/data`)
4. Attach a **Disk** (persistent) so `DATA_DIR/aquram.db` survives redeploys.

Railway / Fly.io are equivalent: set the same env vars, point `DATA_DIR` at the volume.

### 2. Frontend (Netlify)

`netlify.toml` is already correct — it builds with `npm run build` and publishes
**`client/dist`** (this was the cause of the original
`Deploy directory 'dist' does not exist` failure).

In Netlify → *Site configuration → Environment variables* add:

```
VITE_API_BASE = https://your-api-host.example.com
```

Redeploy. (Without it the UI assumes same-origin and `/api` calls will 404.)

### 3. Backend must allow the UI origin

```
ALLOWED_ORIGINS=https://your-site.netlify.app
```

Comma-separated for multiple. Local dev already allows `http://localhost:5173`.

### How split-host auth works

Login returns a **session token**; the client sends it as `Authorization: Bearer …`
(localStorage — standard SPA practice, revocable server-side, no DB secrets in the
browser). Same-origin setups also keep the HttpOnly cookie fallback. CSV exports are
fetched with the token and saved via blob download, so they work cross-origin too.

---

## Architecture

```
client/               React 19 + Vite (built to client/dist)
  src/views/          Dashboard · Scanner · History · Registry · Tickets · Reports
server/
  index.js            entry point
  app.js              Express assembly + static client + CORS
  db.js               node:sqlite schema, transactions (BEGIN IMMEDIATE)
  middleware.js        bearer/cookie auth guard, CORS
  routes/             auth · uploads · registry · scans · reports
  services/
    pdf-extract.js    PDF.js text + rendered-page QR decoding (multi-QR per page)
    auto-extract.js   block clustering, field rules, payload templates, anomalies
    verify.js         the verification engine (4 outcomes, atomic claim, seq numbers)
    auth.js           scrypt hashing, sessions, audit trail
tools/                fixture generator, smoke test, extraction spikes
fixtures/             test PDFs & QR images
```

**Verification precedence:** exact payload match → conflicting registrations (same payload
registered twice ⇒ *suspicious*) → atomic claim (first use ⇒ *valid*, else *duplicate*) →
identifier match with different payload (⇒ *suspicious*) → otherwise *unregistered*.

**Never** is a QR trusted by itself: every scan is checked against the registry server-side.
