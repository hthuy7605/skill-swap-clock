# SkillSwap Clock

**Time-credit skill-exchange pilot for students — exchange tutoring and assistance without money.**

Built with **React 19 + TypeScript + Fastify + PostgreSQL 16**. Every time credit transfer requires **dual-participant confirmation** backed by PostgreSQL transactions, row-level locking, and append-only ledger constraints that prevent duplicate credits even under concurrent requests.

---

## Core Features

1. **Skill Offers, Requests & Weekly Availability**
   - Minimal student accounts (display name, optional major, timezone — zero phone numbers, addresses, or student IDs).
   - Post `OFFER` or `REQUEST` listings with category, level, delivery mode (`ONLINE` / `IN_PERSON` / `EITHER`), and session duration (`30 / 60 / 90 / 120` min).
   - Configure recurring weekly availability windows in UTC.
2. **Explainable Complementary Matching Engine**
   - Pure TypeScript matcher (`backend/src/matching/`) pairs `OFFER` ↔ `REQUEST`, normalizes common skill aliases (`ReactJS → react`, `Postgres → postgresql`, `UX → ui/ux`), computes overlapping availability windows (`>= 30` min), excludes self and `SUSPENDED` users, and scores 0–100:
     - Exact normalized skill match (`+45`) or same category (`+20`)
     - Overlapping weekly availability (`min(30, overlapCount × 10)`)
     - Mutual 2-way reciprocal swap bonus (`+15`)
     - Compatible delivery mode (`+10`)
3. **Dual-Participant Session Confirmation**
   - Lifecycle state machine: `PROPOSED → ACCEPTED → [Teacher + Learner Confirm] → SETTLED` (plus `DECLINED`, `CANCELLED`, and `DISPUTED`).
   - One-sided confirmation keeps the session `ACCEPTED` and records **zero** credits until the partner also confirms.
   - Meeting notes/links stay hidden until the session is `ACCEPTED`.
4. **Duplicate-Credit Prevention & Reporting Controls**
   - **Append-only `credit_ledger`** protected at the PostgreSQL layer:
     - `CHECK (teacher_id <> learner_id)` prevents self-booking farms.
     - Partial `UNIQUE (session_id, user_id, entry_type) WHERE session_id IS NOT NULL` guarantees no session can credit or debit a user twice.
     - Partial `UNIQUE (user_id, entry_type) WHERE entry_type = 'SIGNUP_BONUS'` enforces a single `+120`-minute (`2.0h`) welcome grant.
     - `SELECT ... FOR UPDATE` inside a database transaction serializes simultaneous `confirm` calls cleanly.
   - **Reporting & Moderation:** Students can report `USER`, `POST`, or `SESSION` items (duplicate open reports blocked with `409`). Reporting a `PROPOSED` or `ACCEPTED` session immediately freezes it to `DISPUTED` so credits cannot settle until a moderator reviews it. All moderator actions (`DISMISS`, `CANCEL_SESSION`, `CLOSE_POST`, `SUSPEND_USER`) are recorded in `moderation_logs`.

---

## Architecture

```text
SkillSwap Clock/
├── backend/
│   ├── migrations/001_initial_schema.sql  # Explicit PostgreSQL DDL, CHECKs & partial UNIQUE indexes
│   ├── src/
│   │   ├── config.ts                      # Fail-fast env loader (no hardcoded secrets)
│   │   ├── db/{pool,migrate,seed}.ts      # pg pool, transaction helper, migrations & demo seed
│   │   ├── matching/                      # Pure TS normalizer, overlap calculator & scorer
│   │   ├── middleware/auth.ts             # HttpOnly JWT auth & ADMIN guard
│   │   ├── services/                      # auth, listing, session/ledger & report/moderation logic
│   │   ├── routes/                        # Fastify /api/v1 endpoints with Zod validation
│   │   ├── app.ts                         # Fastify factory (CORS, cookies, rate-limit)
│   │   └── server.ts                      # Production HTTP entrypoint
│   └── tests/
│       ├── unit/                          # Matching & auth crypto tests
│       └── integration/                   # Real PostgreSQL concurrency, dispute & PII leak tests
├── frontend/                              # React 19 + TypeScript + Vite + Tailwind CSS
│   └── src/components/                    # Auth, Matches, Skills/Availability, Sessions, Ledger, Moderation
├── docs/specs/                            # Design specification
├── .github/workflows/ci.yml               # GitHub Actions CI with postgres:16-alpine service
├── docker-compose.yml                     # Local Postgres 16 + Backend + Frontend (localhost-bound)
└── .env.example                           # Safe local placeholder environment variables
```

---

## Quick Start

### Option 1: Docker Compose (Recommended — One Command)

```bash
cp .env.example .env
# Edit JWT_SECRET in .env to a random 32+ character value
docker compose up --build
```

- **Web UI:** http://localhost:3000
- **API Health Check:** http://localhost:8000/api/v1/health
- **Optional — Seed demo accounts & sample session:**
  ```bash
  docker compose exec backend sh -c "SEED_DEMO_PASSWORD=demo-change-me-123 node dist/db/seed.js"
  ```

> **Note:** `docker-compose.yml` maps PostgreSQL to `127.0.0.1:5433:5432` so it will not conflict with an existing local PostgreSQL instance on port `5432`. All ports bind to `127.0.0.1` by default.

### Option 2: Local Development (Without Docker for App)

**Prerequisites:** Node.js 22+, PostgreSQL 16 (or run `docker compose up -d db`).

1. **Configure environment:**
   ```bash
   cp .env.example .env
   ```
2. **Start PostgreSQL only (optional):**
   ```bash
   docker compose up -d db
   ```
3. **Install, migrate, seed, and run Backend:**
   ```bash
   cd backend
   npm install
   npm run migrate
   npm run seed
   npm run dev
   ```
4. **Install and run Frontend:**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Open http://localhost:5173 (Vite proxies `/api/*` to `http://127.0.0.1:8000`).

### Option 3: Deploy on Vercel (Free Tier — Vercel Services + Managed Postgres)

This repository includes `vercel.json` and `backend/src/vercel.ts` configured for **Vercel Services** (`frontend` on Vite + `backend` on Fastify under one domain, `/api/*` → `backend`, `/*` → `frontend`). Because Vercel Serverless is stateless, connect a free managed PostgreSQL database (such as **Neon**, **Supabase**, or **Vercel Postgres**):

1. Provision a PostgreSQL 16 database and copy its pooled connection string (`DATABASE_URL`).
2. Generate a random 32+ character signing secret (`JWT_SECRET`, e.g., `openssl rand -hex 32`).
3. Go to [vercel.com/new](https://vercel.com/new), import this GitHub repository, and keep the repo root as **Root Directory**.
4. Add Environment Variables in Vercel Project Settings:
   - `DATABASE_URL` = your managed Postgres URL
   - `JWT_SECRET` = your random 32+ character secret
   *(No `COOKIE_SECURE=false` needed — Vercel serves HTTPS so cookies automatically stay `Secure; HttpOnly; SameSite=Lax`.)*
5. Click **Deploy**. On the first cold start, `backend/src/vercel.ts` automatically runs advisory-locked SQL migrations (`001_initial_schema.sql`) and caps the connection pool (`max: 5` when `VERCEL` is set).
6. *(Optional, non-production demo only)* To load demo accounts into a staging DB, run `DATABASE_URL=<url> JWT_SECRET=<secret> SEED_DEMO_PASSWORD=<strong-pw> npm run seed` once from `backend/` (`seed.ts` refuses to run in `production` unless `ALLOW_PROD_SEED=true`).

### Demo Accounts (After Running `seed`)
All seeded demo accounts use the password specified in your `SEED_DEMO_PASSWORD` environment variable:
- `maya@skillswap.local` (Student — offers React, requests UI/UX; pre-confirmed teacher on 1 sample session)
- `liam@skillswap.local` (Student — offers UI/UX, requests ReactJS; mutual 2-way swap with Maya!)
- `priya@skillswap.local` (Student — offers PostgreSQL)
- `noah@skillswap.local` (Student — requests Postgres, offers Calculus)
- `admin@skillswap.local` (Moderator — accesses Moderation Queue)

---

## Running Tests & Static Checks

### Backend (Unit + Real PostgreSQL Integration & Concurrency Tests)
```bash
cd backend
npm run typecheck
npm test          # Runs matching unit tests, crypto tests, and real Postgres integration/concurrency tests
npm run build
```

*Requires PostgreSQL reachable at `TEST_DATABASE_URL` (default `postgresql://skillswap:skillswap_local_dev@127.0.0.1:5433/skillswap_test`).*

### Frontend (`Vitest`, TypeScript, Production Build)
```bash
cd frontend
npm run typecheck
npm test
npm run build
```

---

## Privacy & Security Posture

- **No Hardcoded Secrets:** `DATABASE_URL` and `JWT_SECRET` (minimum 32 chars) must come from environment variables; the server fails fast on startup if missing or too weak. `.env` is excluded via `.gitignore`.
- **PII Minimization:** No phone numbers, physical addresses, or student IDs are collected. `email` and `password_hash` are never returned in `/posts`, `/matches`, `/sessions`, or `/reports` responses (enforced by automated integration test).
- **Safe Auth & Transport:** Passwords are hashed with Node `crypto.scrypt` + random 16-byte salt and verified with `crypto.timingSafeEqual`. Auth sessions use HS256 JWTs inside `HttpOnly; SameSite=Lax` cookies.
- **Abuse Controls:** Rate limiting guards `/api/v1/auth/*`, `POST /api/v1/posts`, and `POST /api/v1/reports` (behind Nginx with single-hop `trustProxy`; client IPs are processed transiently in memory for throttling only and never persisted). `/matches` is paginated (`limit`/`offset`). Parameterized SQL queries are used everywhere.
- **Database-Enforced Immutability & Dispute Settlement:** A PostgreSQL trigger (`trg_credit_ledger_append_only`) blocks `UPDATE`/`DELETE` on `credit_ledger`. Sessions cannot be cancelled after one participant confirms; moderators can resolve disputes with `DISMISS`, `CANCEL_SESSION`, `SETTLE_SESSION`, `CLOSE_POST`, or `SUSPEND_USER`.
- **HTTPS Cookie Note:** Set `COOKIE_SECURE=true` in production behind TLS. `docker-compose.yml` defaults `COOKIE_SECURE=false` for local plain-HTTP access on `http://localhost:3000`.
- **100% Free & Open-Source Tooling:** Node.js, Fastify, PostgreSQL, React, Vite, Tailwind CSS, Zod, `jose`, Vitest, Docker, Nginx.

---

## Limitations & Future Work

- **No Integrated Video / Real-Time Chat:** Students exchange meeting instructions via `meeting_notes` unlocked after a session is `ACCEPTED`.
- **No Email Verification / Campus SSO:** Registration accepts standard email formats without `.edu` verification or password-reset emails in this pilot.
- **Manual Moderation & No Dispute Mediation Credits:** Moderators review flagged disputes manually and can unfreeze (`DISMISS`), cancel sessions, close posts, or suspend accounts; partial credit refunds require future `ADMIN_ADJUSTMENT` UI tooling.
- **Simplified Timezones:** Weekly availability slots are entered and compared in UTC.
- **Sybil Resistance:** Preventing a single individual from creating multiple accounts for signup bonuses requires institutional identity verification outside this pilot's scope.

---

## License

MIT
