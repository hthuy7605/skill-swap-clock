import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestContext,
  registerTestUser,
  resetTables,
  type TestContext,
} from "./helpers.js";

describe("Sessions dual confirmation & duplicate-credit prevention (PostgreSQL)", () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  beforeEach(async () => {
    await resetTables(ctx.pool);
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.app.close();
      await ctx.pool.end();
    }
  });

  it("grants signup bonus once, enforces dual confirmation, and prevents duplicate credits under concurrency", async () => {
    const teacher = await registerTestUser(ctx.app, {
      email: "teacher@test.local",
      displayName: "Maya Teacher",
    });
    const learner = await registerTestUser(ctx.app, {
      email: "learner@test.local",
      displayName: "Liam Learner",
    });
    const outsider = await registerTestUser(ctx.app, {
      email: "outsider@test.local",
      displayName: "Outsider User",
    });

    // Check signup bonus (+120m each)
    const teacherMe = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { cookie: teacher.cookie },
    });
    expect(teacherMe.json().user.balanceMinutes).toBe(120);

    // Teacher posts offer
    const offerRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: teacher.cookie },
      payload: {
        postType: "OFFER",
        skillName: "React",
        category: "Programming",
        level: "ADVANCED",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "React hooks tutoring",
      },
    });
    expect(offerRes.statusCode).toBe(201);
    const offerPostId = offerRes.json<{ post: { id: string } }>().post.id;

    // Self-booking blocked
    const selfBook = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      headers: { cookie: teacher.cookie },
      payload: {
        offerPostId,
        scheduledStart: new Date(Date.now() + 86_400_000).toISOString(),
        durationMinutes: 60,
      },
    });
    expect(selfBook.statusCode).toBe(400);

    // Learner proposes session (scheduled 2 minutes ago so it is eligible for confirmation)
    const proposeRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      headers: { cookie: learner.cookie },
      payload: {
        offerPostId,
        scheduledStart: new Date(Date.now() - 2 * 60_000).toISOString(),
        durationMinutes: 60,
      },
    });
    expect(proposeRes.statusCode).toBe(201);
    const sessionId = proposeRes.json<{ session: { id: string } }>().session.id;

    // Confirm while PROPOSED is blocked
    const earlyConfirm = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/confirm`,
      headers: { cookie: teacher.cookie },
    });
    expect(earlyConfirm.statusCode).toBe(409);

    // Teacher accepts with meeting link/notes
    const acceptRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/respond`,
      headers: { cookie: teacher.cookie },
      payload: { action: "ACCEPT", meetingNotes: "Library Room 204" },
    });
    expect(acceptRes.statusCode).toBe(200);
    expect(acceptRes.json().session.status).toBe("ACCEPTED");

    // 3rd-party cannot confirm
    const thirdPartyConfirm = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/confirm`,
      headers: { cookie: outsider.cookie },
    });
    expect(thirdPartyConfirm.statusCode).toBe(403);

    // Single-side confirmation must NOT record any session credits
    const firstConfirm = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/confirm`,
      headers: { cookie: teacher.cookie },
    });
    expect(firstConfirm.statusCode).toBe(200);
    expect(firstConfirm.json().session.status).toBe("ACCEPTED");
    expect(firstConfirm.json().session.teacherConfirmedAt).not.toBeNull();
    expect(firstConfirm.json().session.learnerConfirmedAt).toBeNull();

    const preLedger = await ctx.pool.query(
      "SELECT COUNT(*)::int AS cnt FROM credit_ledger WHERE session_id = $1",
      [sessionId],
    );
    expect(preLedger.rows[0]?.cnt).toBe(0);

    // Race condition test: fire concurrent confirmations from BOTH participants simultaneously
    const raceResults = await Promise.all([
      ctx.app.inject({
        method: "POST",
        url: `/api/v1/sessions/${sessionId}/confirm`,
        headers: { cookie: learner.cookie },
      }),
      ctx.app.inject({
        method: "POST",
        url: `/api/v1/sessions/${sessionId}/confirm`,
        headers: { cookie: learner.cookie },
      }),
      ctx.app.inject({
        method: "POST",
        url: `/api/v1/sessions/${sessionId}/confirm`,
        headers: { cookie: teacher.cookie },
      }),
      ctx.app.inject({
        method: "POST",
        url: `/api/v1/sessions/${sessionId}/confirm`,
        headers: { cookie: learner.cookie },
      }),
    ]);

    for (const r of raceResults) {
      expect(r.statusCode).toBe(200);
      expect(r.json().session.status).toBe("SETTLED");
    }

    // DB MUST contain EXACTLY 2 rows for this session (+60 earn, -60 spend)
    const ledgerRows = await ctx.pool.query<{
      user_id: string;
      entry_type: string;
      delta_minutes: number;
    }>(
      "SELECT user_id, entry_type, delta_minutes FROM credit_ledger WHERE session_id = $1 ORDER BY entry_type ASC",
      [sessionId],
    );
    expect(ledgerRows.rows).toEqual([
      { user_id: teacher.id, entry_type: "SESSION_EARN", delta_minutes: 60 },
      { user_id: learner.id, entry_type: "SESSION_SPEND", delta_minutes: -60 },
    ]);

    const teacherLedger = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/ledger",
      headers: { cookie: teacher.cookie },
    });
    const learnerLedger = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/ledger",
      headers: { cookie: learner.cookie },
    });
    expect(teacherLedger.json().balanceMinutes).toBe(180);
    expect(learnerLedger.json().balanceMinutes).toBe(60);
  });

  it("blocks duplicate ledger inserts at the PostgreSQL constraint layer directly", async () => {
    const teacher = await registerTestUser(ctx.app, {
      email: "db-teacher@test.local",
      displayName: "DB Teacher",
    });
    const learner = await registerTestUser(ctx.app, {
      email: "db-learner@test.local",
      displayName: "DB Learner",
    });

    // Self-booking CHECK constraint enforced by Postgres
    const offerRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: teacher.cookie },
      payload: {
        postType: "OFFER",
        skillName: "SQL",
        category: "Data",
        level: "INTERMEDIATE",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "SQL basics",
      },
    });
    const offerPostId = offerRes.json<{ post: { id: string } }>().post.id;

    await expect(
      ctx.pool.query(
        `
          INSERT INTO sessions (offer_post_id, teacher_id, learner_id, skill_name, scheduled_start, duration_minutes)
          VALUES ($1, $2, $2, 'SQL', NOW(), 60)
        `,
        [offerPostId, teacher.id],
      ),
    ).rejects.toMatchObject({ code: "23514" });

    // Duplicate SIGNUP_BONUS blocked by partial unique index
    await expect(
      ctx.pool.query(
        "INSERT INTO credit_ledger (user_id, entry_type, delta_minutes, note) VALUES ($1, 'SIGNUP_BONUS', 120, 'dup')",
        [learner.id],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("prevents overdraft bypass via unreserved pending sessions and blocks cross-user requestPostId", async () => {
    const teacher = await registerTestUser(ctx.app, {
      email: "od-teacher@test.local",
      displayName: "OD Teacher",
    });
    const learner = await registerTestUser(ctx.app, {
      email: "od-learner@test.local",
      displayName: "OD Learner",
    });
    const other = await registerTestUser(ctx.app, {
      email: "od-other@test.local",
      displayName: "OD Other",
    });

    const offerRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: teacher.cookie },
      payload: {
        postType: "OFFER",
        skillName: "TypeScript",
        category: "Programming",
        level: "ADVANCED",
        deliveryMode: "ONLINE",
        durationMinutes: 120,
        description: "Deep dive TS",
      },
    });
    const offerPostId = offerRes.json<{ post: { id: string } }>().post.id;

    const otherReqRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: other.cookie },
      payload: {
        postType: "REQUEST",
        skillName: "TypeScript",
        category: "Programming",
        level: "BEGINNER",
        deliveryMode: "ONLINE",
        durationMinutes: 120,
        description: "Other student's request",
      },
    });
    const otherReqId = otherReqRes.json<{ post: { id: string } }>().post.id;

    // Cross-user requestPostId must be rejected
    const hijack = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      headers: { cookie: learner.cookie },
      payload: {
        offerPostId,
        requestPostId: otherReqId,
        scheduledStart: new Date(Date.now() + 86_400_000).toISOString(),
        durationMinutes: 60,
      },
    });
    expect(hijack.statusCode).toBe(404);

    // Learner starts with +120m and floor is -60m -> max pending commitment is 180m
    // Proposing two concurrent 120m sessions (total 240m) must allow only 1
    const [p1, p2] = await Promise.all([
      ctx.app.inject({
        method: "POST",
        url: "/api/v1/sessions",
        headers: { cookie: learner.cookie },
        payload: {
          offerPostId,
          scheduledStart: new Date(Date.now() + 86_400_000).toISOString(),
          durationMinutes: 120,
        },
      }),
      ctx.app.inject({
        method: "POST",
        url: "/api/v1/sessions",
        headers: { cookie: learner.cookie },
        payload: {
          offerPostId,
          scheduledStart: new Date(Date.now() + 172_800_000).toISOString(),
          durationMinutes: 120,
        },
      }),
    ]);
    const codes = [p1.statusCode, p2.statusCode].sort();
    expect(codes).toEqual([201, 409]);
  });
});
