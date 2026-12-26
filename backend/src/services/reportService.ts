import { withTransaction, type DbPool } from "../db/pool.js";
import {
  HttpError,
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
    if (input.targetType === "USER") {
      if (input.targetId === reporterId) {
        throw new HttpError(400, "You cannot report yourself.");
      }
      const userRes = await client.query<{ id: string }>("SELECT id FROM users WHERE id = $1", [
        input.targetId,
      ]);
      if (!userRes.rows[0]) throw new HttpError(404, "Reported user not found.");
    } else if (input.targetType === "POST") {
      const postRes = await client.query<{ id: string }>(
        "SELECT id FROM skill_posts WHERE id = $1",
        [input.targetId],
      );
      if (!postRes.rows[0]) throw new HttpError(404, "Reported skill post not found.");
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
          INSERT INTO reports (reporter_id, target_type, target_id, reason, details)
          VALUES ($1, $2, $3, $4, $5)
          RETURNING id, reporter_id, target_type, target_id, reason, details,
                    status, resolution_note, created_at, resolved_at
        `,
        [
          reporterId,
          input.targetType,
          input.targetId,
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
      SELECT id, reporter_id, target_type, target_id, reason, details,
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
        r.target_type, r.target_id, r.reason, r.details,
        r.status, r.resolution_note, r.created_at, r.resolved_at
      FROM reports r
      INNER JOIN users u ON u.id = r.reporter_id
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
    const locked = await client.query<ReportRow>(
      `
        SELECT id, reporter_id, target_type, target_id, reason, details,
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
    } else if (input.action === "CLOSE_POST") {
      if (report.target_type !== "POST") {
        throw new HttpError(400, "CLOSE_POST requires a POST report target.");
      }
      await client.query(
        "UPDATE skill_posts SET status = 'CLOSED', updated_at = NOW() WHERE id = $1",
        [report.target_id],
      );
    } else if (input.action === "SUSPEND_USER") {
      let targetUserId: string | null = null;
      if (report.target_type === "USER") {
        targetUserId = report.target_id;
      } else if (report.target_type === "POST") {
        const postRes = await client.query<{ user_id: string }>(
          "SELECT user_id FROM skill_posts WHERE id = $1",
          [report.target_id],
        );
        targetUserId = postRes.rows[0]?.user_id ?? null;
      }
      if (!targetUserId) {
        throw new HttpError(400, "SUSPEND_USER requires a USER or POST report target.");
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
        RETURNING id, reporter_id, target_type, target_id, reason, details,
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
