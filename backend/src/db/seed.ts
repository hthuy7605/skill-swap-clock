import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import { normalizeSkill } from "../matching/normalize.js";
import { hashPassword } from "../services/authService.js";
import { createPool, type DbClient, withTransaction } from "./pool.js";

interface SeedUser {
  readonly email: string;
  readonly displayName: string;
  readonly campusMajor: string;
  readonly timezone: string;
  readonly role: "STUDENT" | "ADMIN";
}

const DEMO_USERS: readonly SeedUser[] = [
  {
    email: "maya@skillswap.local",
    displayName: "Maya Lin",
    campusMajor: "Computer Science",
    timezone: "UTC",
    role: "STUDENT",
  },
  {
    email: "liam@skillswap.local",
    displayName: "Liam Patel",
    campusMajor: "Design & Media",
    timezone: "UTC",
    role: "STUDENT",
  },
  {
    email: "priya@skillswap.local",
    displayName: "Priya Nair",
    campusMajor: "Data Science",
    timezone: "UTC",
    role: "STUDENT",
  },
  {
    email: "noah@skillswap.local",
    displayName: "Noah Rivera",
    campusMajor: "Applied Math",
    timezone: "UTC",
    role: "STUDENT",
  },
  {
    email: "admin@skillswap.local",
    displayName: "Campus Moderator",
    campusMajor: "Student Success Office",
    timezone: "UTC",
    role: "ADMIN",
  },
];

async function upsertUser(
  client: DbClient,
  user: SeedUser,
  passwordHash: string,
): Promise<string> {
  const res = await client.query<{ id: string }>(
    `
      INSERT INTO users (email, password_hash, display_name, campus_major, timezone, role)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name
      RETURNING id
    `,
    [
      user.email,
      passwordHash,
      user.displayName,
      user.campusMajor,
      user.timezone,
      user.role,
    ],
  );
  const id = res.rows[0]?.id;
  if (!id) throw new Error(`Failed to seed user ${user.email}`);

  await client.query(
    `
      INSERT INTO credit_ledger (user_id, entry_type, delta_minutes, note)
      VALUES ($1, 'SIGNUP_BONUS', 120, 'Welcome pilot credit grant (2.0 hours)')
      ON CONFLICT (user_id, entry_type) WHERE entry_type = 'SIGNUP_BONUS' DO NOTHING
    `,
    [id],
  );

  return id;
}

async function ensurePost(
  client: DbClient,
  params: {
    userId: string;
    postType: "OFFER" | "REQUEST";
    skillName: string;
    category: string;
    level: "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
    deliveryMode: "ONLINE" | "IN_PERSON" | "EITHER";
    durationMinutes: 30 | 60 | 90 | 120;
    description: string;
  },
): Promise<string> {
  const normalized = normalizeSkill(params.skillName);
  const existing = await client.query<{ id: string }>(
    `
      SELECT id FROM skill_posts
      WHERE user_id = $1 AND post_type = $2 AND normalized_skill = $3
      LIMIT 1
    `,
    [params.userId, params.postType, normalized],
  );
  if (existing.rows[0]?.id) {
    return existing.rows[0].id;
  }
  const inserted = await client.query<{ id: string }>(
    `
      INSERT INTO skill_posts (
        user_id, post_type, skill_name, normalized_skill, category,
        level, delivery_mode, duration_minutes, description
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING id
    `,
    [
      params.userId,
      params.postType,
      params.skillName,
      normalized,
      params.category,
      params.level,
      params.deliveryMode,
      params.durationMinutes,
      params.description,
    ],
  );
  const id = inserted.rows[0]?.id;
  if (!id) throw new Error(`Failed to seed post ${params.skillName}`);
  return id;
}

async function ensureAvailability(
  client: DbClient,
  userId: string,
  slots: readonly { day: number; start: number; end: number }[],
): Promise<void> {
  const count = await client.query<{ cnt: string }>(
    "SELECT COUNT(*)::text AS cnt FROM availability_slots WHERE user_id = $1",
    [userId],
  );
  if (Number(count.rows[0]?.cnt ?? "0") > 0) return;

  for (const slot of slots) {
    await client.query(
      `
        INSERT INTO availability_slots (user_id, day_of_week, start_minute, end_minute)
        VALUES ($1, $2, $3, $4)
      `,
      [userId, slot.day, slot.start, slot.end],
    );
  }
}

export async function seedDatabase(): Promise<void> {
  const cfg = loadConfig();
  if (cfg.nodeEnv === "production" && process.env["ALLOW_PROD_SEED"] !== "true") {
    throw new Error(
      "Refusing to seed demo accounts in production without ALLOW_PROD_SEED=true.",
    );
  }
  const demoPassword = process.env["SEED_DEMO_PASSWORD"]?.trim();
  if (!demoPassword || demoPassword.length < 8) {
    throw new Error(
      "SEED_DEMO_PASSWORD must be set (>= 8 characters) to run demo seed.",
    );
  }

  const pool = createPool(cfg.databaseUrl);
  try {
    const passwordHash = await hashPassword(demoPassword);
    await withTransaction(pool, async (client) => {
      const ids = new Map<string, string>();
      for (const user of DEMO_USERS) {
        ids.set(user.email, await upsertUser(client, user, passwordHash));
      }

      const mayaId = ids.get("maya@skillswap.local")!;
      const liamId = ids.get("liam@skillswap.local")!;
      const priyaId = ids.get("priya@skillswap.local")!;
      const noahId = ids.get("noah@skillswap.local")!;

      // Overlapping weekday/weekend UTC windows so matches show immediate overlap slots
      await ensureAvailability(client, mayaId, [
        { day: 1, start: 1080, end: 1200 }, // Mon 18:00-20:00
        { day: 3, start: 1020, end: 1140 }, // Wed 17:00-19:00
        { day: 6, start: 600, end: 780 },   // Sat 10:00-13:00
      ]);
      await ensureAvailability(client, liamId, [
        { day: 1, start: 1110, end: 1230 }, // Mon 18:30-20:30 (90m overlap w/ Maya)
        { day: 4, start: 1080, end: 1200 }, // Thu 18:00-20:00
        { day: 6, start: 660, end: 780 },   // Sat 11:00-13:00 (120m overlap w/ Maya)
      ]);
      await ensureAvailability(client, priyaId, [
        { day: 3, start: 1050, end: 1170 }, // Wed 17:30-19:30 (90m overlap w/ Maya)
        { day: 5, start: 960, end: 1080 },  // Fri 16:00-18:00
      ]);
      await ensureAvailability(client, noahId, [
        { day: 2, start: 1020, end: 1140 }, // Tue 17:00-19:00
        { day: 6, start: 600, end: 720 },   // Sat 10:00-12:00
      ]);

      // Mutual 2-way swap pair: Maya <-> Liam (React <-> UI/UX Design)
      const mayaReactOffer = await ensurePost(client, {
        userId: mayaId,
        postType: "OFFER",
        skillName: "React",
        category: "Programming",
        level: "ADVANCED",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "Hooks, TypeScript component design, and debugging state bugs.",
      });
      await ensurePost(client, {
        userId: mayaId,
        postType: "REQUEST",
        skillName: "UI/UX Design",
        category: "Design",
        level: "BEGINNER",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "Looking for Figma wireframing feedback and layout hierarchy tips.",
      });

      await ensurePost(client, {
        userId: liamId,
        postType: "OFFER",
        skillName: "UI/UX Design",
        category: "Design",
        level: "ADVANCED",
        deliveryMode: "EITHER",
        durationMinutes: 60,
        description: "Figma systems, spacing, accessible contrast, and portfolio critique.",
      });
      const liamReactReq = await ensurePost(client, {
        userId: liamId,
        postType: "REQUEST",
        skillName: "ReactJS",
        category: "Programming",
        level: "BEGINNER",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "Want help wiring interactive React forms and API calls.",
      });

      // One-way match pair: Priya offers PostgreSQL, Noah requests Postgres + offers Calculus
      await ensurePost(client, {
        userId: priyaId,
        postType: "OFFER",
        skillName: "PostgreSQL",
        category: "Data",
        level: "INTERMEDIATE",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "SQL joins, indexing basics, transactions, and schema modeling.",
      });
      await ensurePost(client, {
        userId: noahId,
        postType: "REQUEST",
        skillName: "Postgres",
        category: "Data",
        level: "BEGINNER",
        deliveryMode: "EITHER",
        durationMinutes: 60,
        description: "Need practice writing normalized tables and safe queries.",
      });
      await ensurePost(client, {
        userId: noahId,
        postType: "OFFER",
        skillName: "Calculus",
        category: "Math",
        level: "ADVANCED",
        deliveryMode: "IN_PERSON",
        durationMinutes: 60,
        description: "Derivatives, integration strategies, and midterm review.",
      });

      // Seed 1 ACCEPTED session (teacher Maya already confirmed) so reviewers can test 2nd confirm!
      const existingSession = await client.query<{ id: string }>(
        `
          SELECT id FROM sessions
          WHERE offer_post_id = $1 AND teacher_id = $2 AND learner_id = $3
          LIMIT 1
        `,
        [mayaReactOffer, mayaId, liamId],
      );
      if (!existingSession.rows[0]) {
        const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
        await client.query(
          `
            INSERT INTO sessions (
              offer_post_id, request_post_id, teacher_id, learner_id,
              skill_name, scheduled_start, duration_minutes, meeting_notes,
              status, teacher_confirmed_at
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ACCEPTED', NOW())
          `,
          [
            mayaReactOffer,
            liamReactReq,
            mayaId,
            liamId,
            "React",
            twoHoursAgo,
            60,
            "Study Room B / Meet link shared after accept (demo note).",
          ],
        );
      }
    });
    console.log("Seeded SkillSwap Clock demo accounts, posts, availability, and sample session.");
  } finally {
    await pool.end();
  }
}

const isCli =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  seedDatabase().catch((err: unknown) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  });
}
