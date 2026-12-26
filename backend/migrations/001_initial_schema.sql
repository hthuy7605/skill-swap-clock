-- SkillSwap Clock initial PostgreSQL schema
-- Enforces anti-duplicate credits, no self-booking, valid durations, and report deduplication.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 80),
  campus_major TEXT NOT NULL DEFAULT '' CHECK (char_length(campus_major) <= 100),
  timezone TEXT NOT NULL DEFAULT 'UTC' CHECK (char_length(timezone) BETWEEN 1 AND 64),
  role TEXT NOT NULL DEFAULT 'STUDENT' CHECK (role IN ('STUDENT', 'ADMIN')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS skill_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_type TEXT NOT NULL CHECK (post_type IN ('OFFER', 'REQUEST')),
  skill_name TEXT NOT NULL CHECK (char_length(btrim(skill_name)) BETWEEN 2 AND 80),
  normalized_skill TEXT NOT NULL CHECK (char_length(btrim(normalized_skill)) >= 1),
  category TEXT NOT NULL CHECK (char_length(btrim(category)) BETWEEN 2 AND 40),
  level TEXT NOT NULL CHECK (level IN ('BEGINNER', 'INTERMEDIATE', 'ADVANCED')),
  delivery_mode TEXT NOT NULL CHECK (delivery_mode IN ('ONLINE', 'IN_PERSON', 'EITHER')),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes IN (30, 60, 90, 120)),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 600),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PAUSED', 'CLOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_skill_posts_match
  ON skill_posts (post_type, status, normalized_skill);
CREATE INDEX IF NOT EXISTS idx_skill_posts_category
  ON skill_posts (post_type, status, category);
CREATE INDEX IF NOT EXISTS idx_skill_posts_user
  ON skill_posts (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS availability_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_minute SMALLINT NOT NULL CHECK (start_minute BETWEEN 0 AND 1410),
  end_minute SMALLINT NOT NULL CHECK (end_minute BETWEEN 30 AND 1440),
  CHECK (end_minute - start_minute >= 30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_availability_user_day
  ON availability_slots (user_id, day_of_week, start_minute);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_post_id UUID NOT NULL REFERENCES skill_posts(id) ON DELETE RESTRICT,
  request_post_id UUID NULL REFERENCES skill_posts(id) ON DELETE SET NULL,
  teacher_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  skill_name TEXT NOT NULL CHECK (char_length(btrim(skill_name)) BETWEEN 2 AND 80),
  scheduled_start TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes IN (30, 60, 90, 120)),
  meeting_notes TEXT NOT NULL DEFAULT '' CHECK (char_length(meeting_notes) <= 500),
  status TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (
    status IN ('PROPOSED', 'ACCEPTED', 'SETTLED', 'DECLINED', 'CANCELLED', 'DISPUTED')
  ),
  pre_dispute_status TEXT NULL CHECK (pre_dispute_status IN ('PROPOSED', 'ACCEPTED')),
  teacher_confirmed_at TIMESTAMPTZ NULL,
  learner_confirmed_at TIMESTAMPTZ NULL,
  settled_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (teacher_id <> learner_id)
);

CREATE INDEX IF NOT EXISTS idx_sessions_teacher_status
  ON sessions (teacher_id, status, scheduled_start DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_learner_status
  ON sessions (learner_id, status, scheduled_start DESC);

-- Append-only credit ledger: never update or delete rows in application code or SQL.
CREATE TABLE IF NOT EXISTS credit_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  session_id UUID NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  entry_type TEXT NOT NULL CHECK (
    entry_type IN ('SIGNUP_BONUS', 'SESSION_EARN', 'SESSION_SPEND', 'ADMIN_ADJUSTMENT')
  ),
  delta_minutes INTEGER NOT NULL CHECK (delta_minutes <> 0),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 240),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (entry_type IN ('SIGNUP_BONUS', 'SESSION_EARN') AND delta_minutes > 0)
    OR (entry_type = 'SESSION_SPEND' AND delta_minutes < 0)
    OR (entry_type = 'ADMIN_ADJUSTMENT' AND delta_minutes <> 0)
  ),
  CHECK (
    entry_type NOT IN ('SESSION_EARN', 'SESSION_SPEND')
    OR session_id IS NOT NULL
  )
);

CREATE OR REPLACE FUNCTION prevent_credit_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'credit_ledger is append-only; updates and deletes are prohibited';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_credit_ledger_append_only ON credit_ledger;
CREATE TRIGGER trg_credit_ledger_append_only
  BEFORE UPDATE OR DELETE ON credit_ledger
  FOR EACH ROW
  EXECUTE FUNCTION prevent_credit_ledger_mutation();

CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_unique_session_entry
  ON credit_ledger (session_id, user_id, entry_type)
  WHERE session_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_unique_signup_bonus
  ON credit_ledger (user_id, entry_type)
  WHERE entry_type = 'SIGNUP_BONUS';

CREATE INDEX IF NOT EXISTS idx_ledger_user_created
  ON credit_ledger (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  target_type TEXT NOT NULL CHECK (target_type IN ('USER', 'POST', 'SESSION')),
  target_id UUID NOT NULL,
  target_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL CHECK (
    reason IN (
      'NO_SHOW',
      'DUPLICATE_OR_FAKE_SESSION',
      'HARASSMENT',
      'SPAM',
      'MISLEADING_SKILL',
      'OTHER'
    )
  ),
  details TEXT NOT NULL DEFAULT '' CHECK (char_length(details) <= 1000),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (
    status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED')
  ),
  resolved_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  resolution_note TEXT NOT NULL DEFAULT '' CHECK (char_length(resolution_note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_unique_active
  ON reports (reporter_id, target_type, target_id)
  WHERE status IN ('OPEN', 'UNDER_REVIEW');

CREATE INDEX IF NOT EXISTS idx_reports_status_created
  ON reports (status, created_at DESC);

CREATE TABLE IF NOT EXISTS moderation_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports(id) ON DELETE RESTRICT,
  admin_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (
    action IN ('DISMISS', 'CANCEL_SESSION', 'SETTLE_SESSION', 'CLOSE_POST', 'SUSPEND_USER')
  ),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_moderation_logs_report
  ON moderation_logs (report_id, created_at DESC);
