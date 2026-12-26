# SkillSwap Clock — Design Specification

**Date:** 2026-12-26  
**Project:** SkillSwap Clock (Time-Credit Skill Exchange Pilot)  
**Target Directory:** `D:\Claude\Codyza\SkillSwap Clock`  
**Purpose:** Portfolio / Technical Assessment — open-source, reproducible educational pilot enabling students to exchange tutoring and skills using time credits instead of money.

---

## 1. Goals & Non-Goals

### Goals
- Allow students to register/login minimally, manage skill **offers** and **requests**, and declare recurring weekly **availability slots**.
- Match complementary offers and requests using a deterministic, explainable scoring engine combining normalized skill/category matching, availability overlap, mutual (two-way) swap bonuses, and delivery mode compatibility.
- Enforce **dual-participant confirmation** before recording time credits, using PostgreSQL transactions and row-level locking (`SELECT ... FOR UPDATE`).
- Prevent duplicate credits and self-farming at the **database layer** via `CHECK` constraints and partial `UNIQUE` indexes on an append-only `credit_ledger`.
- Provide **reporting & moderation controls** that immediately freeze disputed sessions (`DISPUTED`), prevent duplicate active reports, and log all admin actions in `moderation_logs`.
- Protect personal information (zero phone/address/student-ID collection; `email` and `password_hash` never exposed on public endpoints; `meeting_notes` restricted to accepted/settled/disputed participants) and never hardcode secrets.

### Non-Goals (Out of Scope for Pilot v1)
- Integrated video calling, real-time chat, or push/email notifications.
- University `.edu` email verification or identity KYC.
- Multi-currency or monetary payouts (strictly non-monetary time-credit pilot).

---

## 2. Architecture

```text
SkillSwap Clock/
├── backend/
│   ├── migrations/
│   │   └── 001_initial_schema.sql
│   ├── src/
│   │   ├── config.ts                  # Env loader + fail-fast validation
│   │   ├── server.ts                  # HTTP entrypoint
│   │   ├── app.ts                     # Fastify factory (CORS, cookies, rate-limit, routes)
│   │   ├── domain/
│   │   │   └── types.ts               # Shared const unions & public DTO types
│   │   ├── db/
│   │   │   ├── pool.ts                # pg Pool & withTransaction helper
│   │   │   ├── migrate.ts             # Idempotent SQL migration runner
│   │   │   └── seed.ts                # Idempotent demo data seeder
│   │   ├── matching/
│   │   │   ├── normalize.ts           # Skill normalization & alias map
│   │   │   ├── availability.ts        # Weekly UTC slot intersection engine
│   │   │   └── matcher.ts             # Deterministic 0-100 scoring engine
│   │   ├── middleware/
│   │   │   └── auth.ts                # requireAuth & requireAdmin preHandlers
│   │   ├── services/
│   │   │   ├── authService.ts         # scrypt hashing, jose JWT, register (+120m bonus)
│   │   │   ├── listingService.ts      # Skill posts CRUD, availability, matches
│   │   │   ├── sessionService.ts      # Dual-confirm state machine & atomic ledger
│   │   │   └── reportService.ts       # Reports, dispute freeze, admin moderation
│   │   └── routes/
│   │       ├── auth.ts
│   │       ├── posts.ts
│   │       ├── availability.ts
│   │       ├── matches.ts
│   │       ├── sessions.ts
│   │       ├── ledger.ts
│   │       ├── reports.ts
│   │       └── admin.ts
│   ├── tests/
│   │   ├── unit/
│   │   │   ├── matching.test.ts
│   │   │   └── auth-crypto.test.ts
│   │   └── integration/
│   │       ├── helpers.ts
│   │       ├── sessions-ledger.test.ts
│   │       └── reports-privacy.test.ts
│   ├── package.json
│   ├── tsconfig.json
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── api/client.ts
│   │   ├── types/api.ts
│   │   ├── components/
│   │   │   ├── AuthView.tsx
│   │   │   ├── MatchesTab.tsx
│   │   │   ├── SkillsAvailabilityTab.tsx
│   │   │   ├── SessionsTab.tsx
│   │   │   ├── LedgerTab.tsx
│   │   │   ├── ReportsModerationTab.tsx
│   │   │   └── ReportModal.tsx
│   │   ├── tests/App.test.tsx
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── nginx.conf
│   └── Dockerfile
├── .github/workflows/ci.yml
├── docker-compose.yml
├── .env.example
├── .gitignore
├── LICENSE
└── README.md
```

---

## 3. PostgreSQL Schema & Integrity Constraints

Seven application tables (plus `schema_migrations`):
1. `users`: `id UUID PK`, `email TEXT UNIQUE NOT NULL`, `password_hash TEXT NOT NULL`, `display_name TEXT NOT NULL`, `campus_major TEXT NOT NULL DEFAULT ''`, `timezone TEXT NOT NULL DEFAULT 'UTC'`, `role TEXT CHECK IN ('STUDENT','ADMIN')`, `status TEXT CHECK IN ('ACTIVE','SUSPENDED')`, `created_at TIMESTAMPTZ`.
2. `skill_posts`: `id UUID PK`, `user_id UUID FK -> users`, `post_type CHECK IN ('OFFER','REQUEST')`, `skill_name`, `normalized_skill`, `category`, `level`, `delivery_mode CHECK IN ('ONLINE','IN_PERSON','EITHER')`, `duration_minutes CHECK IN (30,60,90,120)`, `description`, `status CHECK IN ('OPEN','PAUSED','CLOSED')`, `created_at`, `updated_at`.
3. `availability_slots`: `id UUID PK`, `user_id UUID FK -> users`, `day_of_week SMALLINT CHECK (0..6)`, `start_minute SMALLINT CHECK (0..1410)`, `end_minute SMALLINT CHECK (30..1440)`, `CHECK (end_minute - start_minute >= 30)`.
4. `sessions`: `id UUID PK`, `offer_post_id UUID FK -> skill_posts`, `request_post_id UUID NULL FK -> skill_posts`, `teacher_id UUID FK -> users`, `learner_id UUID FK -> users`, `skill_name`, `scheduled_start TIMESTAMPTZ`, `duration_minutes CHECK IN (30,60,90,120)`, `meeting_notes TEXT NOT NULL DEFAULT ''`, `status CHECK IN ('PROPOSED','ACCEPTED','SETTLED','DECLINED','CANCELLED','DISPUTED')`, `teacher_confirmed_at TIMESTAMPTZ NULL`, `learner_confirmed_at TIMESTAMPTZ NULL`, `settled_at TIMESTAMPTZ NULL`, `created_at`, `updated_at`, **`CHECK (teacher_id <> learner_id)`**.
5. `credit_ledger` *(append-only)*: `id UUID PK`, `user_id UUID FK -> users`, `session_id UUID NULL FK -> sessions`, `entry_type CHECK IN ('SIGNUP_BONUS','SESSION_EARN','SESSION_SPEND','ADMIN_ADJUSTMENT')`, `delta_minutes INT CHECK (<> 0)`, `note TEXT`, `created_at TIMESTAMPTZ`.
   - Partial unique index `idx_ledger_unique_session_entry`: `(session_id, user_id, entry_type) WHERE session_id IS NOT NULL`.
   - Partial unique index `idx_ledger_unique_signup_bonus`: `(user_id, entry_type) WHERE entry_type = 'SIGNUP_BONUS'`.
6. `reports`: `id UUID PK`, `reporter_id UUID FK -> users`, `target_type CHECK IN ('USER','POST','SESSION')`, `target_id UUID`, `reason CHECK IN ('NO_SHOW','DUPLICATE_OR_FAKE_SESSION','HARASSMENT','SPAM','MISLEADING_SKILL','OTHER')`, `details TEXT`, `status CHECK IN ('OPEN','UNDER_REVIEW','RESOLVED','DISMISSED')`, `resolved_by UUID NULL FK -> users`, `resolution_note TEXT`, `created_at`, `resolved_at`.
   - Partial unique index `idx_reports_unique_active`: `(reporter_id, target_type, target_id) WHERE status IN ('OPEN','UNDER_REVIEW')`.
7. `moderation_logs`: `id UUID PK`, `report_id UUID FK -> reports`, `admin_id UUID FK -> users`, `action CHECK IN ('DISMISS','CANCEL_SESSION','CLOSE_POST','SUSPEND_USER')`, `note TEXT`, `created_at TIMESTAMPTZ`.

---

## 4. Matching Engine Formula (0–100 Points)

- **Hard filters:** Exclude self (`candidate.userId === viewer.userId`), `SUSPENDED` accounts, non-`OPEN` posts, and non-complementary post types (`OFFER` ↔ `REQUEST`).
- **Score components:**
  - Exact normalized skill match: **`+45`** (else same category: **`+20`**; otherwise excluded).
  - Overlapping availability (`overlap >= minRequiredMinutes`, default `30`): **`min(30, overlaps.length * 10)`**.
  - Mutual 2-way reciprocal swap bonus (candidate also offers a skill matching one of viewer's open requests, or vice versa): **`+15`**.
  - Compatible delivery mode (`ONLINE`/`IN_PERSON`/`EITHER`): **`+10`**.
- **Ordering:** `score DESC`, then total overlapping minutes `DESC`, then `postId ASC` (deterministic).

---

## 5. Dual-Confirmation State Machine & Concurrency

```text
PROPOSED ──ACCEPT──► ACCEPTED ──(Teacher + Learner confirm)──► SETTLED (+2 ledger rows)
   │                    │
   ├─DECLINE─► DECLINED ├─CANCEL──► CANCELLED
   └─CANCEL──► CANCELLED └─REPORT──► DISPUTED ──(Admin DISMISS)──► ACCEPTED
                                        └───────(Admin CANCEL)───► CANCELLED
```

- `POST /api/v1/sessions/:id/confirm` executes inside `BEGIN ... COMMIT` with `SELECT ... FROM sessions WHERE id = $1 FOR UPDATE`.
- Calling confirm repeatedly by the same user or after `SETTLED` is idempotent (`200 OK`, no extra ledger entries).
- Concurrent `Promise.all` confirmations serialize on the row lock and insert `SESSION_EARN` (`+duration_minutes`) and `SESSION_SPEND` (`-duration_minutes`) **exactly once**.
- New users receive `+120` minutes (`2.0` hours) as a one-time `SIGNUP_BONUS`. Learners may book sessions as long as `balance >= duration_minutes - 60` (a `-60` minute overdraft floor prevents deadlock while limiting abuse).

---

## 6. Privacy, Authentication & Secrets Hygiene

- Password hashing uses Node stdlib `crypto.scrypt` with a 16-byte random salt and `crypto.timingSafeEqual`.
- Session tokens are HS256 JWTs (`jose`) stored in `HttpOnly; SameSite=Lax; Path=/` cookies (`Secure` when `NODE_ENV=production`).
- `DATABASE_URL` and `JWT_SECRET` (minimum 32 characters) are required via environment variables; startup fails fast if missing or invalid.
- Public DTOs omit `email` and `password_hash`. Only `GET /api/v1/auth/me` returns the signed-in user's own `email`.
- `sessions.meeting_notes` is masked to `""` unless caller is a participant and status is `ACCEPTED`, `SETTLED`, or `DISPUTED`.
- Rate limiting (`@fastify/rate-limit`) guards `/api/v1/auth/*` and `POST /api/v1/reports`.
