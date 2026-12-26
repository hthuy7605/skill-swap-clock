import { type DbClient, type DbPool, withTransaction } from "../db/pool.js";
import {
  type DurationMinutes,
  HttpError,
  type LedgerEntryDto,
  type LedgerEntryType,
  type SessionDto,
  type SessionStatus,
} from "../domain/types.js";
import { getUserBalanceMinutes } from "./authService.js";

const MIN_BALANCE_FLOOR_MINUTES = -60;

interface SessionJoinRow {
  id: string;
  offer_post_id: string;
  request_post_id: string | null;
  teacher_id: string;
  learner_id: string;
  skill_name: string;
  scheduled_start: Date;
  duration_minutes: DurationMinutes;
  meeting_notes: string;
  status: SessionStatus;
  pre_dispute_status: "PROPOSED" | "ACCEPTED" | null;
  teacher_confirmed_at: Date | null;
  learner_confirmed_at: Date | null;
  settled_at: Date | null;
  created_at: Date;
  teacher_name: string;
  teacher_major: string;
  teacher_tz: string;
  learner_name: string;
  learner_major: string;
  learner_tz: string;
}

const SESSION_SELECT_SQL = `
  SELECT
    s.id, s.offer_post_id, s.request_post_id, s.teacher_id, s.learner_id,
    s.skill_name, s.scheduled_start, s.duration_minutes, s.meeting_notes,
    s.status, s.pre_dispute_status, s.teacher_confirmed_at, s.learner_confirmed_at, s.settled_at,
    s.created_at,
    t.display_name AS teacher_name, t.campus_major AS teacher_major, t.timezone AS teacher_tz,
    l.display_name AS learner_name, l.campus_major AS learner_major, l.timezone AS learner_tz
  FROM sessions s
  INNER JOIN users t ON t.id = s.teacher_id
  INNER JOIN users l ON l.id = s.learner_id
`;

function canViewMeetingNotes(
  status: SessionStatus,
  preDisputeStatus: "PROPOSED" | "ACCEPTED" | null,
): boolean {
  return (
    status === "ACCEPTED" ||
    status === "SETTLED" ||
    (status === "DISPUTED" && preDisputeStatus === "ACCEPTED")
  );
}

function toSessionDto(row: SessionJoinRow, viewerId: string): SessionDto {
  const isParticipant = viewerId === row.teacher_id || viewerId === row.learner_id;
  return {
    id: row.id,
    offerPostId: row.offer_post_id,
    requestPostId: row.request_post_id,
    teacher: {
      id: row.teacher_id,
      displayName: row.teacher_name,
      campusMajor: row.teacher_major,
      timezone: row.teacher_tz,
    },
    learner: {
      id: row.learner_id,
      displayName: row.learner_name,
      campusMajor: row.learner_major,
      timezone: row.learner_tz,
    },
    skillName: row.skill_name,
    scheduledStart: row.scheduled_start.toISOString(),
    durationMinutes: row.duration_minutes,
    meetingNotes:
      isParticipant && canViewMeetingNotes(row.status, row.pre_dispute_status)
        ? row.meeting_notes
        : "",
    status: row.status,
    teacherConfirmedAt: row.teacher_confirmed_at?.toISOString() ?? null,
    learnerConfirmedAt: row.learner_confirmed_at?.toISOString() ?? null,
    settledAt: row.settled_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

async function fetchSessionById(
  db: DbPool | DbClient,
  sessionId: string,
  viewerId: string,
): Promise<SessionDto> {
  const res = await db.query<SessionJoinRow>(`${SESSION_SELECT_SQL} WHERE s.id = $1`, [sessionId]);
  const row = res.rows[0];
  if (!row) throw new HttpError(404, "Session not found.");
  return toSessionDto(row, viewerId);
}

export async function listUserSessions(
  pool: DbPool,
  userId: string,
): Promise<readonly SessionDto[]> {
  const res = await pool.query<SessionJoinRow>(
    `${SESSION_SELECT_SQL}
     WHERE s.teacher_id = $1 OR s.learner_id = $1
     ORDER BY s.scheduled_start DESC, s.created_at DESC`,
    [userId],
  );
  return res.rows.map((row) => toSessionDto(row, userId));
}

export async function proposeSession(
  pool: DbPool,
  callerId: string,
  input: {
    offerPostId: string;
    requestPostId?: string | null;
    scheduledStart: string;
    durationMinutes: DurationMinutes;
    meetingNotes?: string;
  },
): Promise<SessionDto> {
  return withTransaction(pool, async (client) => {
    const offerRes = await client.query<{
      id: string;
      user_id: string;
      post_type: string;
      skill_name: string;
      status: string;
      owner_status: string;
    }>(
      `
        SELECT p.id, p.user_id, p.post_type, p.skill_name, p.status, u.status AS owner_status
        FROM skill_posts p
        INNER JOIN users u ON u.id = p.user_id
        WHERE p.id = $1
      `,
      [input.offerPostId],
    );
    const offer = offerRes.rows[0];
    if (!offer || offer.post_type !== "OFFER") {
      throw new HttpError(404, "Skill offer post not found.");
    }
    if (offer.status !== "OPEN" || offer.owner_status !== "ACTIVE") {
      throw new HttpError(409, "This skill offer is no longer accepting sessions.");
    }

    const teacherId = offer.user_id;
    const learnerId = callerId;
    if (teacherId === learnerId) {
      throw new HttpError(400, "You cannot book a session with yourself.");
    }

    if (input.requestPostId) {
      const reqRes = await client.query<{ id: string }>(
        `
          SELECT id FROM skill_posts
          WHERE id = $1 AND post_type = 'REQUEST' AND user_id = $2 AND status = 'OPEN'
        `,
        [input.requestPostId, learnerId],
      );
      if (!reqRes.rows[0]) {
        throw new HttpError(404, "Referenced open request post not found.");
      }
    }

    const scheduledMs = Date.parse(input.scheduledStart);
    const nowMs = Date.now();
    const minMs = nowMs - 5 * 60_000;
    const maxMs = nowMs + 180 * 24 * 60 * 60_000;
    if (Number.isNaN(scheduledMs) || scheduledMs < minMs || scheduledMs > maxMs) {
      throw new HttpError(
        400,
        "Session start time must be between now and 180 days from now.",
      );
    }

    // Lock the learner's user row with FOR NO KEY UPDATE (never conflicts with FK FOR KEY SHARE
    // locks on teacher_id during cross-bookings) while serializing same-learner overdraft checks.
    await client.query("SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE", [learnerId]);
    const learnerBalance = await getUserBalanceMinutes(client, learnerId);
    const pendingRes = await client.query<{ reserved: string | null }>(
      `
        SELECT COALESCE(SUM(duration_minutes), 0)::text AS reserved
        FROM sessions
        WHERE learner_id = $1 AND status IN ('PROPOSED', 'ACCEPTED', 'DISPUTED')
      `,
      [learnerId],
    );
    const reservedMinutes = Number(pendingRes.rows[0]?.reserved ?? "0");
    if (learnerBalance - reservedMinutes - input.durationMinutes < MIN_BALANCE_FLOOR_MINUTES) {
      throw new HttpError(
        409,
        `Insufficient available time credits after pending sessions. Minimum allowed balance is ${MIN_BALANCE_FLOOR_MINUTES} minutes.`,
      );
    }

    const inserted = await client.query<{ id: string }>(
      `
        INSERT INTO sessions (
          offer_post_id, request_post_id, teacher_id, learner_id,
          skill_name, scheduled_start, duration_minutes, meeting_notes, status
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PROPOSED')
        RETURNING id
      `,
      [
        offer.id,
        input.requestPostId ?? null,
        teacherId,
        learnerId,
        offer.skill_name,
        input.scheduledStart,
        input.durationMinutes,
        input.meetingNotes?.trim() ?? "",
      ],
    );
    const sessionId = inserted.rows[0]?.id;
    if (!sessionId) throw new HttpError(500, "Failed to create session.");
    return fetchSessionById(client, sessionId, callerId);
  });
}

export async function respondToSession(
  pool: DbPool,
  callerId: string,
  sessionId: string,
  input: { action: "ACCEPT" | "DECLINE"; meetingNotes?: string },
): Promise<SessionDto> {
  return withTransaction(pool, async (client) => {
    const locked = await client.query<{
      teacher_id: string;
      learner_id: string;
      status: SessionStatus;
      meeting_notes: string;
    }>(
      "SELECT teacher_id, learner_id, status, meeting_notes FROM sessions WHERE id = $1 FOR UPDATE",
      [sessionId],
    );
    const row = locked.rows[0];
    if (!row) throw new HttpError(404, "Session not found.");
    if (row.teacher_id !== callerId) {
      throw new HttpError(403, "Only the offering teacher can accept or decline this proposal.");
    }
    if (row.status !== "PROPOSED") {
      throw new HttpError(409, `Cannot respond to session in status ${row.status}.`);
    }

    const nextStatus = input.action === "ACCEPT" ? "ACCEPTED" : "DECLINED";
    const nextNotes =
      input.action === "ACCEPT" && input.meetingNotes !== undefined
        ? input.meetingNotes.trim()
        : row.meeting_notes;

    await client.query(
      `
        UPDATE sessions
        SET status = $1, meeting_notes = $2, updated_at = NOW()
        WHERE id = $3
      `,
      [nextStatus, nextNotes, sessionId],
    );

    return fetchSessionById(client, sessionId, callerId);
  });
}

export async function cancelSession(
  pool: DbPool,
  callerId: string,
  sessionId: string,
): Promise<SessionDto> {
  return withTransaction(pool, async (client) => {
    const locked = await client.query<{
      teacher_id: string;
      learner_id: string;
      status: SessionStatus;
      teacher_confirmed_at: Date | null;
      learner_confirmed_at: Date | null;
    }>(
      `
        SELECT teacher_id, learner_id, status, teacher_confirmed_at, learner_confirmed_at
        FROM sessions
        WHERE id = $1
        FOR UPDATE
      `,
      [sessionId],
    );
    const row = locked.rows[0];
    if (!row) throw new HttpError(404, "Session not found.");
    if (row.teacher_id !== callerId && row.learner_id !== callerId) {
      throw new HttpError(403, "Only session participants can cancel a session.");
    }
    if (row.status !== "PROPOSED" && row.status !== "ACCEPTED") {
      throw new HttpError(409, `Cannot cancel session in status ${row.status}.`);
    }
    if (row.teacher_confirmed_at !== null || row.learner_confirmed_at !== null) {
      throw new HttpError(
        409,
        "Cannot cancel a session after a participant has confirmed completion. Submit a dispute report instead.",
      );
    }

    await client.query(
      "UPDATE sessions SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1",
      [sessionId],
    );
    return fetchSessionById(client, sessionId, callerId);
  });
}

/**
 * Dual-participant confirmation with row-level lock and DB unique constraints.
 * Calling confirm repeatedly or concurrently settles credits EXACTLY ONCE.
 */
export async function confirmSession(
  pool: DbPool,
  callerId: string,
  sessionId: string,
): Promise<SessionDto> {
  return withTransaction(pool, async (client) => {
    const locked = await client.query<{
      id: string;
      teacher_id: string;
      learner_id: string;
      skill_name: string;
      scheduled_start: Date;
      duration_minutes: DurationMinutes;
      status: SessionStatus;
      teacher_confirmed_at: Date | null;
      learner_confirmed_at: Date | null;
    }>(
      `
        SELECT
          id, teacher_id, learner_id, skill_name, scheduled_start, duration_minutes,
          status, teacher_confirmed_at, learner_confirmed_at
        FROM sessions
        WHERE id = $1
        FOR UPDATE
      `,
      [sessionId],
    );

    const row = locked.rows[0];
    if (!row) throw new HttpError(404, "Session not found.");

    const isTeacher = row.teacher_id === callerId;
    const isLearner = row.learner_id === callerId;
    if (!isTeacher && !isLearner) {
      throw new HttpError(403, "Only session participants can confirm completion.");
    }

    // Idempotent when already settled
    if (row.status === "SETTLED") {
      return fetchSessionById(client, sessionId, callerId);
    }

    if (row.status !== "ACCEPTED") {
      throw new HttpError(
        409,
        `Session cannot be confirmed while in status ${row.status}.`,
      );
    }

    if (row.scheduled_start.getTime() > Date.now()) {
      throw new HttpError(
        409,
        "Session cannot be confirmed before its scheduled start time.",
      );
    }

    const alreadyConfirmed = isTeacher
      ? row.teacher_confirmed_at !== null
      : row.learner_confirmed_at !== null;
    if (alreadyConfirmed) {
      return fetchSessionById(client, sessionId, callerId);
    }

    const updateCol = isTeacher ? "teacher_confirmed_at" : "learner_confirmed_at";
    await client.query(
      `UPDATE sessions SET ${updateCol} = NOW(), updated_at = NOW() WHERE id = $1`,
      [sessionId],
    );

    const otherAlreadyConfirmed = isTeacher
      ? row.learner_confirmed_at !== null
      : row.teacher_confirmed_at !== null;

    if (otherAlreadyConfirmed) {
      await client.query(
        "UPDATE sessions SET status = 'SETTLED', settled_at = NOW(), updated_at = NOW() WHERE id = $1",
        [sessionId],
      );

      // Atomic double-entry append-only ledger insert guarded by unique partial index
      await client.query(
        `
          INSERT INTO credit_ledger (user_id, session_id, entry_type, delta_minutes, note)
          VALUES
            ($1, $3, 'SESSION_EARN', $4, $5),
            ($2, $3, 'SESSION_SPEND', $6, $7)
          ON CONFLICT (session_id, user_id, entry_type) WHERE session_id IS NOT NULL DO NOTHING
        `,
        [
          row.teacher_id,
          row.learner_id,
          row.id,
          row.duration_minutes,
          `Taught ${row.skill_name} (${row.duration_minutes} min)`,
          -row.duration_minutes,
          `Learned ${row.skill_name} (${row.duration_minutes} min)`,
        ],
      );
    }

    return fetchSessionById(client, sessionId, callerId);
  });
}

export async function getUserLedger(
  pool: DbPool,
  userId: string,
): Promise<{
  readonly balanceMinutes: number;
  readonly totalEarnedMinutes: number;
  readonly totalSpentMinutes: number;
  readonly entries: readonly LedgerEntryDto[];
}> {
  const res = await pool.query<{
    id: string;
    session_id: string | null;
    entry_type: LedgerEntryType;
    delta_minutes: number;
    note: string;
    created_at: Date;
  }>(
    `
      SELECT id, session_id, entry_type, delta_minutes, note, created_at
      FROM credit_ledger
      WHERE user_id = $1
      ORDER BY created_at DESC, id DESC
    `,
    [userId],
  );

  let balanceMinutes = 0;
  let totalEarnedMinutes = 0;
  let totalSpentMinutes = 0;
  const entries: LedgerEntryDto[] = res.rows.map((row) => {
    balanceMinutes += row.delta_minutes;
    if (row.delta_minutes > 0) {
      totalEarnedMinutes += row.delta_minutes;
    } else {
      totalSpentMinutes += Math.abs(row.delta_minutes);
    }
    return {
      id: row.id,
      sessionId: row.session_id,
      entryType: row.entry_type,
      deltaMinutes: row.delta_minutes,
      note: row.note,
      createdAt: row.created_at.toISOString(),
    };
  });

  return { balanceMinutes, totalEarnedMinutes, totalSpentMinutes, entries };
}
