import { type DbPool, withTransaction } from "../db/pool.js";
import {
  type AvailabilitySlotDto,
  type DeliveryMode,
  type DurationMinutes,
  HttpError,
  type PostStatus,
  type PostType,
  type SkillLevel,
  type SkillPostDto,
  type UserStatus,
} from "../domain/types.js";
import {
  findMatches,
  type MatchablePost,
  type MatchResult,
} from "../matching/matcher.js";
import { normalizeSkill } from "../matching/normalize.js";

interface PostJoinRow {
  id: string;
  user_id: string;
  post_type: PostType;
  skill_name: string;
  normalized_skill: string;
  category: string;
  level: SkillLevel;
  delivery_mode: DeliveryMode;
  duration_minutes: DurationMinutes;
  description: string;
  status: PostStatus;
  created_at: Date;
  updated_at: Date;
  display_name: string;
  campus_major: string;
  timezone: string;
  user_status: UserStatus;
}

function toSkillPostDto(row: PostJoinRow): SkillPostDto {
  return {
    id: row.id,
    userId: row.user_id,
    author: {
      id: row.user_id,
      displayName: row.display_name,
      campusMajor: row.campus_major,
      timezone: row.timezone,
    },
    postType: row.post_type,
    skillName: row.skill_name,
    normalizedSkill: row.normalized_skill,
    category: row.category,
    level: row.level,
    deliveryMode: row.delivery_mode,
    durationMinutes: row.duration_minutes,
    description: row.description,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toMatchablePost(row: PostJoinRow): MatchablePost {
  return {
    id: row.id,
    userId: row.user_id,
    author: {
      id: row.user_id,
      displayName: row.display_name,
      campusMajor: row.campus_major,
      timezone: row.timezone,
    },
    userStatus: row.user_status,
    postType: row.post_type,
    skillName: row.skill_name,
    normalizedSkill: row.normalized_skill,
    category: row.category,
    level: row.level,
    deliveryMode: row.delivery_mode,
    durationMinutes: row.duration_minutes,
    description: row.description,
    status: row.status,
  };
}

const POST_SELECT_SQL = `
  SELECT
    p.id, p.user_id, p.post_type, p.skill_name, p.normalized_skill,
    p.category, p.level, p.delivery_mode, p.duration_minutes,
    p.description, p.status, p.created_at, p.updated_at,
    u.display_name, u.campus_major, u.timezone, u.status AS user_status
  FROM skill_posts p
  INNER JOIN users u ON u.id = p.user_id
`;

export async function listSkillPosts(
  pool: DbPool,
  filters: {
    postType?: PostType;
    category?: string;
    ownerOnlyUserId?: string;
    includeNonOpen?: boolean;
  },
): Promise<readonly SkillPostDto[]> {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filters.ownerOnlyUserId) {
    params.push(filters.ownerOnlyUserId);
    clauses.push(`p.user_id = $${params.length}`);
  } else {
    clauses.push("u.status = 'ACTIVE'");
    if (!filters.includeNonOpen) {
      clauses.push("p.status = 'OPEN'");
    }
  }

  if (filters.postType) {
    params.push(filters.postType);
    clauses.push(`p.post_type = $${params.length}`);
  }

  if (filters.category) {
    params.push(filters.category.trim().toLowerCase());
    clauses.push(`LOWER(p.category) = $${params.length}`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const res = await pool.query<PostJoinRow>(
    `${POST_SELECT_SQL} ${where} ORDER BY p.created_at DESC`,
    params,
  );
  return res.rows.map(toSkillPostDto);
}

export async function createSkillPost(
  pool: DbPool,
  userId: string,
  input: {
    postType: PostType;
    skillName: string;
    category: string;
    level: SkillLevel;
    deliveryMode: DeliveryMode;
    durationMinutes: DurationMinutes;
    description: string;
  },
): Promise<SkillPostDto> {
  const cleanSkill = input.skillName.trim();
  const normalized = normalizeSkill(cleanSkill);

  const inserted = await pool.query<{ id: string }>(
    `
      INSERT INTO skill_posts (
        user_id, post_type, skill_name, normalized_skill, category,
        level, delivery_mode, duration_minutes, description
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING id
    `,
    [
      userId,
      input.postType,
      cleanSkill,
      normalized,
      input.category.trim(),
      input.level,
      input.deliveryMode,
      input.durationMinutes,
      input.description.trim(),
    ],
  );
  const newId = inserted.rows[0]?.id;
  if (!newId) throw new HttpError(500, "Failed to create skill post.");

  const rowRes = await pool.query<PostJoinRow>(`${POST_SELECT_SQL} WHERE p.id = $1`, [newId]);
  const row = rowRes.rows[0];
  if (!row) throw new HttpError(500, "Created skill post could not be loaded.");
  return toSkillPostDto(row);
}

export async function updateSkillPost(
  pool: DbPool,
  userId: string,
  postId: string,
  patch: {
    skillName?: string;
    category?: string;
    level?: SkillLevel;
    deliveryMode?: DeliveryMode;
    durationMinutes?: DurationMinutes;
    description?: string;
    status?: PostStatus;
  },
): Promise<SkillPostDto> {
  const existing = await pool.query<{ user_id: string; status: PostStatus }>(
    "SELECT user_id, status FROM skill_posts WHERE id = $1",
    [postId],
  );
  const found = existing.rows[0];
  if (!found) {
    throw new HttpError(404, "Skill post not found.");
  }
  if (found.user_id !== userId) {
    throw new HttpError(403, "You can only edit your own skill posts.");
  }
  if (found.status === "CLOSED" && patch.status !== undefined && patch.status !== "CLOSED") {
    throw new HttpError(409, "Closed skill posts cannot be reopened.");
  }

  const updates: string[] = ["updated_at = NOW()"];
  const params: unknown[] = [];

  if (patch.skillName !== undefined) {
    const clean = patch.skillName.trim();
    params.push(clean);
    updates.push(`skill_name = $${params.length}`);
    params.push(normalizeSkill(clean));
    updates.push(`normalized_skill = $${params.length}`);
  }
  if (patch.category !== undefined) {
    params.push(patch.category.trim());
    updates.push(`category = $${params.length}`);
  }
  if (patch.level !== undefined) {
    params.push(patch.level);
    updates.push(`level = $${params.length}`);
  }
  if (patch.deliveryMode !== undefined) {
    params.push(patch.deliveryMode);
    updates.push(`delivery_mode = $${params.length}`);
  }
  if (patch.durationMinutes !== undefined) {
    params.push(patch.durationMinutes);
    updates.push(`duration_minutes = $${params.length}`);
  }
  if (patch.description !== undefined) {
    params.push(patch.description.trim());
    updates.push(`description = $${params.length}`);
  }
  if (patch.status !== undefined) {
    params.push(patch.status);
    updates.push(`status = $${params.length}`);
  }

  params.push(postId);
  await pool.query(
    `UPDATE skill_posts SET ${updates.join(", ")} WHERE id = $${params.length}`,
    params,
  );

  const rowRes = await pool.query<PostJoinRow>(`${POST_SELECT_SQL} WHERE p.id = $1`, [postId]);
  const row = rowRes.rows[0];
  if (!row) throw new HttpError(404, "Skill post not found.");
  return toSkillPostDto(row);
}

export async function deleteSkillPost(
  pool: DbPool,
  userId: string,
  postId: string,
): Promise<void> {
  const existing = await pool.query<{ user_id: string }>(
    "SELECT user_id FROM skill_posts WHERE id = $1",
    [postId],
  );
  const found = existing.rows[0];
  if (!found) throw new HttpError(404, "Skill post not found.");
  if (found.user_id !== userId) {
    throw new HttpError(403, "You can only delete your own skill posts.");
  }

  const openReportRes = await pool.query<{ cnt: string }>(
    `
      SELECT COUNT(*)::text AS cnt
      FROM reports
      WHERE target_type = 'POST' AND target_id = $1 AND status IN ('OPEN', 'UNDER_REVIEW')
    `,
    [postId],
  );
  if (Number(openReportRes.rows[0]?.cnt ?? "0") > 0) {
    throw new HttpError(409, "This post cannot be deleted while it has an active moderation report.");
  }

  try {
    await pool.query("DELETE FROM skill_posts WHERE id = $1", [postId]);
  } catch (error) {
    const pgCode = (error as { code?: string }).code;
    if (pgCode === "23503") {
      throw new HttpError(
        409,
        "This post is linked to existing sessions. Close or pause it instead of deleting.",
      );
    }
    throw error;
  }
}

export async function getUserAvailability(
  pool: DbPool,
  userId: string,
): Promise<readonly AvailabilitySlotDto[]> {
  const res = await pool.query<{
    id: string;
    day_of_week: number;
    start_minute: number;
    end_minute: number;
  }>(
    `
      SELECT id, day_of_week, start_minute, end_minute
      FROM availability_slots
      WHERE user_id = $1
      ORDER BY day_of_week ASC, start_minute ASC
    `,
    [userId],
  );
  return res.rows.map((row) => ({
    id: row.id,
    dayOfWeek: row.day_of_week,
    startMinute: row.start_minute,
    endMinute: row.end_minute,
  }));
}

export async function replaceUserAvailability(
  pool: DbPool,
  userId: string,
  slots: readonly AvailabilitySlotDto[],
): Promise<readonly AvailabilitySlotDto[]> {
  return withTransaction(pool, async (client) => {
    await client.query("DELETE FROM availability_slots WHERE user_id = $1", [userId]);
    for (const slot of slots) {
      await client.query(
        `
          INSERT INTO availability_slots (user_id, day_of_week, start_minute, end_minute)
          VALUES ($1, $2, $3, $4)
        `,
        [userId, slot.dayOfWeek, slot.startMinute, slot.endMinute],
      );
    }
    const updated = await client.query<{
      id: string;
      day_of_week: number;
      start_minute: number;
      end_minute: number;
    }>(
      `
        SELECT id, day_of_week, start_minute, end_minute
        FROM availability_slots
        WHERE user_id = $1
        ORDER BY day_of_week ASC, start_minute ASC
      `,
      [userId],
    );
    return updated.rows.map((row) => ({
      id: row.id,
      dayOfWeek: row.day_of_week,
      startMinute: row.start_minute,
      endMinute: row.end_minute,
    }));
  });
}

export async function getMatchesForUser(
  pool: DbPool,
  viewerId: string,
  filters: {
    postId?: string;
    requireOverlap?: boolean;
    deliveryMode?: DeliveryMode;
  },
): Promise<readonly MatchResult[]> {
  const [viewerRes, candidateRes, slotsRes] = await Promise.all([
    pool.query<PostJoinRow>(
      `${POST_SELECT_SQL} WHERE p.user_id = $1 AND p.status = 'OPEN'`,
      [viewerId],
    ),
    pool.query<PostJoinRow>(
      `${POST_SELECT_SQL} WHERE p.user_id <> $1 AND p.status = 'OPEN' AND u.status = 'ACTIVE'`,
      [viewerId],
    ),
    pool.query<{
      user_id: string;
      day_of_week: number;
      start_minute: number;
      end_minute: number;
    }>("SELECT user_id, day_of_week, start_minute, end_minute FROM availability_slots"),
  ]);

  const availabilityByUser = new Map<string, AvailabilitySlotDto[]>();
  for (const row of slotsRes.rows) {
    const slot: AvailabilitySlotDto = {
      dayOfWeek: row.day_of_week,
      startMinute: row.start_minute,
      endMinute: row.end_minute,
    };
    const existing = availabilityByUser.get(row.user_id);
    if (existing) {
      existing.push(slot);
    } else {
      availabilityByUser.set(row.user_id, [slot]);
    }
  }

  return findMatches({
    viewerId,
    viewerPosts: viewerRes.rows.map(toMatchablePost),
    candidatePosts: candidateRes.rows.map(toMatchablePost),
    availabilityByUser,
    focusPostId: filters.postId,
    requireOverlap: filters.requireOverlap,
    deliveryMode: filters.deliveryMode,
  });
}
