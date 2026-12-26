import { withTransaction, type DbPool } from "../db/pool.js";
import {
  HttpError,
  type DurationMinutes,
  type ModerationAction,
  type ReportDto,
  type ReportReason,
  type ReportStatus,
  type ReportTargetType,
} from "../domain/types.js";

interface ReportRow {
  id: string;
  reporter_id: string;
  reporter_name?: string;
  target_type: ReportTargetType;
  target_id: string;
  target_user_id: string | null;
  target_summary?: string | null;
  target_status?: string | null;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  resolution_note: string;
  created_at: Date;
  resolved_at: Date | null;
}

function toReportDto(row: ReportRow): ReportDto {
  return {
    id: row.id,
    reporterId: row.reporter_id,
    ...(row.reporter_name !== undefined ? { reporterName: row.reporter_name } : {}),
    targetType: row.target_type,
    targetId: row.target_id,
    ...(row.target_summary ? { targetSummary: row.target_summary } : {}),
    ...(row.target_status ? { targetStatus: row.target_status } : {}),
    reason: row.reason,
    details: row.details,
    status: row.status,
    resolutionNote: row.resolution_note,
    createdAt: row.created_at.toISOString(),
    resolvedAt: row.resolved_at?.toISOString() ?? null,
  };
}

export async function submitReport(
  pool: DbPool,
  reporterId: string,
  input: {
    targetType: ReportTargetType;
    targetId: string;
    reason: ReportReason;
    details: string;
  },
): Promise<ReportDto> {
  return withTransaction(pool, async (client) => {
    let targetUserId: string | null = null;

    if (input.targetType === "USER") {
      if (input.targetId === reporterId) {
        throw new HttpError(400, "You cannot report yourself.");
      }
      const userRes = await client.query<{ id: string }>("SELECT id FROM users WHERE id = $1", [
        input.targetId,
      ]);
      if (!userRes.rows[0]) throw new HttpError(404, "Reported user not found.");
      targetUserId = input.targetId;
    } else if (input.targetType === "POST") {
      const postRes = await client.query<{ id: string; user_id: string }>(
        "SELECT id, user_id FROM skill_posts WHERE id = $1 FOR UPDATE",
        [input.targetId],
      );
      const post = postRes.rows[0];
      if (!post) throw new HttpError(404, "Reported skill post not found.");
      targetUserId = post.user_id;
    } else if (input.targetType === "SESSION") {
      const sessionRes = await client.query<{
        id: string;
        teacher_id: string;
        learner_id: string;
        status: string;
      }>("SELECT id, teacher_id, learner_id, status FROM sessions WHERE id = $1 FOR UPDATE", [
        input.targetId,
      ]);
      const session = sessionRes.rows[0];
      if (!session) throw new HttpError(404, "Reported session not found.");
      if (session.teacher_id !== reporterId && session.learner_id !== reporterId) {
        throw new HttpError(403, "Only session participants can dispute a session.");
      }
      targetUserId =
        session.teacher_id === reporterId ? session.learner_id : session.teacher_id;

      // Immediately freeze unsettled sessions while remembering their prior state
      if (session.status === "PROPOSED" || session.status === "ACCEPTED") {
        await client.query(
          `
            UPDATE sessions
            SET pre_dispute_status = $2, status = 'DISPUTED', updated_at = NOW()
            WHERE id = $1
          `,
          [session.id, session.status],
        );
      }
    }

    try {
      const inserted = await client.query<ReportRow>(
        `
          INSERT INTO reports (reporter_id, target_type, target_id, target_user_id, reason, details)
          VALUES ($1, $2, $3, $4, $5, $6)
          RETURNING id, reporter_id, target_type, target_id, target_user_id, reason, details,
                    status, resolution_note, created_at, resolved_at
        `,
        [
          reporterId,
          input.targetType,
          input.targetId,
          targetUserId,
          input.reason,
          input.details.trim(),
        ],
      );
      const row = inserted.rows[0];
      if (!row) throw new HttpError(500, "Failed to save report.");
      return toReportDto(row);
    } catch (error) {
      const pgCode = (error as { code?: string }).code;
      if (pgCode === "23505") {
        throw new HttpError(409, "You already have an active report on this item.");
      }
      throw error;
    }
  });
}

export async function listMyReports(
  pool: DbPool,
  reporterId: string,
): Promise<readonly ReportDto[]> {
  const res = await pool.query<ReportRow>(
    `
      SELECT id, reporter_id, target_type, target_id, target_user_id, reason, details,
             status, resolution_note, created_at, resolved_at
      FROM reports
      WHERE reporter_id = $1
      ORDER BY created_at DESC
    `,
    [reporterId],
  );
  return res.rows.map(toReportDto);
}

export async function listAdminReports(pool: DbPool): Promise<readonly ReportDto[]> {
  const res = await pool.query<ReportRow>(
    `
      SELECT
        r.id, r.reporter_id, u.display_name AS reporter_name,
        r.target_type, r.target_id, r.target_user_id, r.reason, r.details,
        r.status, r.resolution_note, r.created_at, r.resolved_at,
        CASE
          WHEN r.target_type = 'USER' THEN
            'User: ' || COALESCE(tu.display_name, 'Deleted user')
          WHEN r.target_type = 'POST' THEN
            'Post: ' || COALESCE(sp.skill_name, 'Deleted post') ||
            COALESCE(' (by ' || sp_owner.display_name || ')', '')
          WHEN r.target_type = 'SESSION' THEN
            'Session: ' || COALESCE(s.skill_name, 'Unknown session') ||
            COALESCE(' (' || st.display_name || ' ↔ ' || sl.display_name || ')', '')
          ELSE r.target_type
        END AS target_summary,
        CASE
          WHEN r.target_type = 'USER' THEN tu.status
          WHEN r.target_type = 'POST' THEN sp.status
          WHEN r.target_type = 'SESSION' THEN s.status
          ELSE NULL
        END AS target_status
      FROM reports r
      INNER JOIN users u ON u.id = r.reporter_id
      LEFT JOIN users tu ON r.target_type = 'USER' AND tu.id = r.target_id
      LEFT JOIN skill_posts sp ON r.target_type = 'POST' AND sp.id = r.target_id
      LEFT JOIN users sp_owner ON sp_owner.id = sp.user_id
      LEFT JOIN sessions s ON r.target_type = 'SESSION' AND s.id = r.target_id
      LEFT JOIN users st ON st.id = s.teacher_id
      LEFT JOIN users sl ON sl.id = s.learner_id
      ORDER BY
        CASE WHEN r.status IN ('OPEN', 'UNDER_REVIEW') THEN 0 ELSE 1 END ASC,
        r.created_at DESC
    `,
  );
  return res.rows.map(toReportDto);
}

export async function resolveReport(
  pool: DbPool,
  adminId: string,
  reportId: string,
  input: { action: ModerationAction; note: string },
): Promise<ReportDto> {
  return withTransaction(pool, async (client) => {
    // Peek target first so SESSION locks always follow the global order: sessions -> reports
    // (matching submitReport and serializing concurrent dismissals cleanly).
    const metaRes = await client.query<{ target_type: ReportTargetType; target_id: string }>(
      "SELECT target_type, target_id FROM reports WHERE id = $1",
      [reportId],
    );
    const meta = metaRes.rows[0];
    if (!meta) throw new HttpError(404, "Report not found.");

    let lockedSession:
      | {
          id: string;
          teacher_id: string;
          learner_id: string;
          skill_name: string;
          duration_minutes: DurationMinutes;
          status: string;
          pre_dispute_status: string | null;
        }
      | undefined;

    if (meta.target_type === "SESSION") {
      const sRes = await client.query<{
        id: string;
        teacher_id: string;
        learner_id: string;
        skill_name: string;
        duration_minutes: DurationMinutes;
        status: string;
        pre_dispute_status: string | null;
      }>(
        `
          SELECT id, teacher_id, learner_id, skill_name, duration_minutes, status, pre_dispute_status
          FROM sessions
          WHERE id = $1
          FOR UPDATE
        `,
        [meta.target_id],
      );
      lockedSession = sRes.rows[0];
    }

    const locked = await client.query<ReportRow>(
      `
        SELECT id, reporter_id, target_type, target_id, target_user_id, reason, details,
               status, resolution_note, created_at, resolved_at
        FROM reports
        WHERE id = $1
        FOR UPDATE
      `,
      [reportId],
    );
    const report = locked.rows[0];
    if (!report) throw new HttpError(404, "Report not found.");
    if (report.status === "RESOLVED" || report.status === "DISMISSED") {
      throw new HttpError(409, "Report has already been closed.");
    }

    const nextReportStatus: ReportStatus = input.action === "DISMISS" ? "DISMISSED" : "RESOLVED";

    if (input.action === "DISMISS" && report.target_type === "SESSION") {
      const otherOpen = await client.query<{ cnt: string }>(
        `
          SELECT COUNT(*)::text AS cnt
          FROM reports
          WHERE target_type = 'SESSION' AND target_id = $1
            AND id <> $2 AND status IN ('OPEN', 'UNDER_REVIEW')
        `,
        [report.target_id, report.id],
      );
      if (Number(otherOpen.rows[0]?.cnt ?? "0") === 0) {
        await client.query(
          `
            UPDATE sessions
            SET status = COALESCE(pre_dispute_status, 'PROPOSED'),
                pre_dispute_status = NULL,
                updated_at = NOW()
            WHERE id = $1 AND status = 'DISPUTED'
          `,
          [report.target_id],
        );
      }
    } else if (input.action === "CANCEL_SESSION") {
      if (report.target_type !== "SESSION") {
        throw new HttpError(400, "CANCEL_SESSION requires a SESSION report target.");
      }
      const cancelled = await client.query(
        `
          UPDATE sessions
          SET status = 'CANCELLED', pre_dispute_status = NULL, updated_at = NOW()
          WHERE id = $1 AND status IN ('PROPOSED', 'ACCEPTED', 'DISPUTED')
        `,
        [report.target_id],
      );
      if ((cancelled.rowCount ?? 0) === 0) {
        throw new HttpError(409, "Session is already finalized and cannot be cancelled.");
      }
    } else if (input.action === "SETTLE_SESSION") {
      if (report.target_type !== "SESSION") {
        throw new HttpError(400, "SETTLE_SESSION requires a SESSION report target.");
      }
      if (!lockedSession || !["ACCEPTED", "DISPUTED"].includes(lockedSession.status)) {
        throw new HttpError(
          409,
          "Only accepted or disputed sessions can be settled by a moderator.",
        );
      }
      await client.query(
        `
          UPDATE sessions
          SET status = 'SETTLED',
              pre_dispute_status = NULL,
              settled_at = NOW(),
              updated_at = NOW()
          WHERE id = $1
        `,
        [lockedSession.id],
      );
      await client.query(
        `
          INSERT INTO credit_ledger (user_id, session_id, entry_type, delta_minutes, note)
          VALUES
            ($1, $3, 'SESSION_EARN', $4, $5),
            ($2, $3, 'SESSION_SPEND', $6, $7)
          ON CONFLICT (session_id, user_id, entry_type) WHERE session_id IS NOT NULL DO NOTHING
        `,
        [
          lockedSession.teacher_id,
          lockedSession.learner_id,
          lockedSession.id,
          lockedSession.duration_minutes,
          `Moderator settled ${lockedSession.skill_name} (${lockedSession.duration_minutes} min)`,
          -lockedSession.duration_minutes,
          `Moderator settled ${lockedSession.skill_name} (${lockedSession.duration_minutes} min)`,
        ],
      );
    } else if (input.action === "CLOSE_POST") {
      if (report.target_type !== "POST") {
        throw new HttpError(400, "CLOSE_POST requires a POST report target.");
      }
      await client.query(
        "UPDATE skill_posts SET status = 'CLOSED', updated_at = NOW() WHERE id = $1",
        [report.target_id],
      );
    } else if (input.action === "SUSPEND_USER") {
      let targetUserId = report.target_user_id;
      if (!targetUserId && report.target_type === "USER") {
        targetUserId = report.target_id;
      } else if (!targetUserId && report.target_type === "POST") {
        const postRes = await client.query<{ user_id: string }>(
          "SELECT user_id FROM skill_posts WHERE id = $1",
          [report.target_id],
        );
        targetUserId = postRes.rows[0]?.user_id ?? null;
      }
      if (!targetUserId) {
        throw new HttpError(400, "Unable to identify reported user account for suspension.");
      }
      if (targetUserId === adminId) {
        throw new HttpError(400, "Moderators cannot suspend their own account.");
      }
      await client.query("UPDATE users SET status = 'SUSPENDED' WHERE id = $1", [targetUserId]);
      await client.query(
        "UPDATE skill_posts SET status = 'CLOSED', updated_at = NOW() WHERE user_id = $1 AND status = 'OPEN'",
        [targetUserId],
      );
    }

    const updated = await client.query<ReportRow>(
      `
        UPDATE reports
        SET status = $1, resolved_by = $2, resolution_note = $3, resolved_at = NOW()
        WHERE id = $4
        RETURNING id, reporter_id, target_type, target_id, target_user_id, reason, details,
                  status, resolution_note, created_at, resolved_at
      `,
      [nextReportStatus, adminId, input.note.trim(), report.id],
    );

    await client.query(
      `
        INSERT INTO moderation_logs (report_id, admin_id, action, note)
        VALUES ($1, $2, $3, $4)
      `,
      [report.id, adminId, input.action, input.note.trim()],
    );

    const updatedRow = updated.rows[0];
    if (!updatedRow) throw new HttpError(500, "Failed to update report.");
    return toReportDto(updatedRow);
  });
}
