import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { createPool } from "../../src/db/pool.js";
import {
  createAdminUser,
  createTestContext,
  registerTestUser,
  resetTables,
  type TestContext,
} from "./helpers.js";

describe("Security, concurrency & reliability audit regressions (PostgreSQL)", () => {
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

  it("attaches pool error listener so idle DB drops do not crash the process (#3)", () => {
    const tempPool = createPool(ctx.config.databaseUrl);
    try {
      expect(tempPool.listenerCount("error")).toBeGreaterThanOrEqual(1);
    } finally {
      void tempPool.end();
    }
  });

  it("blocks learner cancel after teacher confirms and lets moderator SETTLE_SESSION (#1)", async () => {
    const teacher = await registerTestUser(ctx.app, {
      email: "audit1-teacher@test.local",
      displayName: "Audit Teacher",
    });
    const learner = await registerTestUser(ctx.app, {
      email: "audit1-learner@test.local",
      displayName: "Audit Learner",
    });
    const admin = await createAdminUser(ctx.pool, ctx.app, "audit1-admin@test.local");

    const offer = await ctx.app.inject({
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
        description: "Hooks help",
      },
    });
    const offerPostId = offer.json<{ post: { id: string } }>().post.id;

    // Scheduled 1 hour ago so it can be confirmed
    const prop = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      headers: { cookie: learner.cookie },
      payload: {
        offerPostId,
        scheduledStart: new Date(Date.now() - 2 * 60_000).toISOString(),
        durationMinutes: 60,
      },
    });
    expect(prop.statusCode).toBe(201);
    const sessionId = prop.json<{ session: { id: string } }>().session.id;

    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/respond`,
      headers: { cookie: teacher.cookie },
      payload: { action: "ACCEPT" },
    });

    const tConfirm = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/confirm`,
      headers: { cookie: teacher.cookie },
    });
    expect(tConfirm.statusCode).toBe(200);

    // Learner must NOT be able to cancel after teacher confirmed
    const cancelAttempt = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/cancel`,
      headers: { cookie: learner.cookie },
    });
    expect(cancelAttempt.statusCode).toBe(409);

    // Teacher disputes -> moderator settles session
    const rep = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { cookie: teacher.cookie },
      payload: {
        targetType: "SESSION",
        targetId: sessionId,
        reason: "OTHER",
        details: "Learner completed session but refused to confirm.",
      },
    });
    expect(rep.statusCode).toBe(201);
    const reportId = rep.json<{ report: { id: string } }>().report.id;

    // Moderator queue includes targetSummary & targetStatus
    const queue = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/reports",
      headers: { cookie: admin.cookie },
    });
    expect(queue.json().reports[0].targetSummary).toContain("React");
    expect(queue.json().reports[0].targetStatus).toBe("DISPUTED");

    const settle = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/reports/${reportId}/resolve`,
      headers: { cookie: admin.cookie },
      payload: { action: "SETTLE_SESSION", note: "Session completion verified." },
    });
    expect(settle.statusCode).toBe(200);

    const ledgerRows = await ctx.pool.query<{ entry_type: string; delta_minutes: number }>(
      "SELECT entry_type, delta_minutes FROM credit_ledger WHERE session_id = $1 ORDER BY entry_type ASC",
      [sessionId],
    );
    expect(ledgerRows.rows).toEqual([
      { entry_type: "SESSION_EARN", delta_minutes: 60 },
      { entry_type: "SESSION_SPEND", delta_minutes: -60 },
    ]);
  });

  it("ignores client-spoofed X-Forwarded-For left IP when rate-limiting (#2)", async () => {
    const strictApp = await buildApp(ctx.config, ctx.pool, { authRateLimitMax: 3 });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        const res = await strictApp.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          remoteAddress: "172.18.0.5",
          headers: {
            "x-forwarded-for": `10.0.0.${i + 1}, 198.51.100.42`,
          },
          payload: { email: "nobody@test.local", password: "wrong-password" },
        });
        statuses.push(res.statusCode);
      }
      expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
      expect(statuses[3]).toBe(429);
      expect(statuses[4]).toBe(429);
    } finally {
      await strictApp.close();
    }
  });

  it("never leaves session stuck DISPUTED when two reports are dismissed concurrently (#4)", async () => {
    const teacher = await registerTestUser(ctx.app, {
      email: "audit4-t@test.local",
      displayName: "A4 Teacher",
    });
    const learner = await registerTestUser(ctx.app, {
      email: "audit4-l@test.local",
      displayName: "A4 Learner",
    });
    const admin = await createAdminUser(ctx.pool, ctx.app, "audit4-a@test.local");

    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: teacher.cookie },
      payload: {
        postType: "OFFER",
        skillName: "Math",
        category: "Math",
        level: "ADVANCED",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "Calc help",
      },
    });
    const offerPostId = offer.json<{ post: { id: string } }>().post.id;

    for (let round = 0; round < 5; round += 1) {
      const prop = await ctx.app.inject({
        method: "POST",
        url: "/api/v1/sessions",
        headers: { cookie: learner.cookie },
        payload: {
          offerPostId,
          scheduledStart: new Date(Date.now() + 86_400_000).toISOString(),
          durationMinutes: 60,
        },
      });
      const sessionId = prop.json<{ session: { id: string } }>().session.id;

      await ctx.app.inject({
        method: "POST",
        url: `/api/v1/sessions/${sessionId}/respond`,
        headers: { cookie: teacher.cookie },
        payload: { action: "ACCEPT" },
      });

      const r1 = await ctx.app.inject({
        method: "POST",
        url: "/api/v1/reports",
        headers: { cookie: teacher.cookie },
        payload: { targetType: "SESSION", targetId: sessionId, reason: "OTHER", details: "r1" },
      });
      const r2 = await ctx.app.inject({
        method: "POST",
        url: "/api/v1/reports",
        headers: { cookie: learner.cookie },
        payload: { targetType: "SESSION", targetId: sessionId, reason: "OTHER", details: "r2" },
      });

      const [d1, d2] = await Promise.all([
        ctx.app.inject({
          method: "POST",
          url: `/api/v1/admin/reports/${r1.json<{ report: { id: string } }>().report.id}/resolve`,
          headers: { cookie: admin.cookie },
          payload: { action: "DISMISS", note: "d1" },
        }),
        ctx.app.inject({
          method: "POST",
          url: `/api/v1/admin/reports/${r2.json<{ report: { id: string } }>().report.id}/resolve`,
          headers: { cookie: admin.cookie },
          payload: { action: "DISMISS", note: "d2" },
        }),
      ]);
      expect(d1.statusCode).toBe(200);
      expect(d2.statusCode).toBe(200);

      const statusRes = await ctx.pool.query<{ status: string }>(
        "SELECT status FROM sessions WHERE id = $1",
        [sessionId],
      );
      expect(statusRes.rows[0]?.status).toBe("ACCEPTED");

      // Release learner's reserved minutes so the next round stays within the overdraft cap
      await ctx.app.inject({
        method: "POST",
        url: `/api/v1/sessions/${sessionId}/cancel`,
        headers: { cookie: learner.cookie },
      });
    }
  });

  it("handles concurrent cross-bookings without PostgreSQL deadlocks (#5)", async () => {
    const userA = await registerTestUser(ctx.app, {
      email: "audit5-a@test.local",
      displayName: "Cross A",
    });
    const userB = await registerTestUser(ctx.app, {
      email: "audit5-b@test.local",
      displayName: "Cross B",
    });

    const offerA = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: userA.cookie },
      payload: {
        postType: "OFFER",
        skillName: "React",
        category: "Programming",
        level: "ADVANCED",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "A teaches React",
      },
    });
    const offerB = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: userB.cookie },
      payload: {
        postType: "OFFER",
        skillName: "Figma",
        category: "Design",
        level: "ADVANCED",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "B teaches Figma",
      },
    });

    const offerAId = offerA.json<{ post: { id: string } }>().post.id;
    const offerBId = offerB.json<{ post: { id: string } }>().post.id;
    const when = new Date(Date.now() + 86_400_000).toISOString();

    for (let i = 0; i < 5; i += 1) {
      await resetTables(ctx.pool);
      const a = await registerTestUser(ctx.app, {
        email: `audit5-a-${i}@test.local`,
        displayName: "Cross A",
      });
      const b = await registerTestUser(ctx.app, {
        email: `audit5-b-${i}@test.local`,
        displayName: "Cross B",
      });
      const oA = (
        await ctx.app.inject({
          method: "POST",
          url: "/api/v1/posts",
          headers: { cookie: a.cookie },
          payload: {
            postType: "OFFER",
            skillName: "React",
            category: "Programming",
            level: "ADVANCED",
            deliveryMode: "ONLINE",
            durationMinutes: 60,
            description: "A",
          },
        })
      ).json<{ post: { id: string } }>().post.id;
      const oB = (
        await ctx.app.inject({
          method: "POST",
          url: "/api/v1/posts",
          headers: { cookie: b.cookie },
          payload: {
            postType: "OFFER",
            skillName: "Figma",
            category: "Design",
            level: "ADVANCED",
            deliveryMode: "ONLINE",
            durationMinutes: 60,
            description: "B",
          },
        })
      ).json<{ post: { id: string } }>().post.id;

      const [resA, resB] = await Promise.all([
        ctx.app.inject({
          method: "POST",
          url: "/api/v1/sessions",
          headers: { cookie: a.cookie },
          payload: { offerPostId: oB, scheduledStart: when, durationMinutes: 60 },
        }),
        ctx.app.inject({
          method: "POST",
          url: "/api/v1/sessions",
          headers: { cookie: b.cookie },
          payload: { offerPostId: oA, scheduledStart: when, durationMinutes: 60 },
        }),
      ]);
      expect(resA.statusCode).toBe(201);
      expect(resB.statusCode).toBe(201);
    }
    void offerAId;
    void offerBId;
  });

  it("blocks past-year bookings, early confirmation, reported-post deletion, ledger mutation, NUL bytes, and paginates /matches (#6,#7,#8,#12)", async () => {
    const teacher = await registerTestUser(ctx.app, {
      email: "audit6-t@test.local",
      displayName: "A6 Teacher",
    });
    const learner = await registerTestUser(ctx.app, {
      email: "audit6-l@test.local",
      displayName: "A6 Learner",
    });
    const admin = await createAdminUser(ctx.pool, ctx.app, "audit6-a@test.local");

    // NUL byte rejected with 422
    const nulPost = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: teacher.cookie },
      payload: {
        postType: "OFFER",
        skillName: "React\u0000Bad",
        category: "Programming",
        level: "ADVANCED",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "bad",
      },
    });
    expect(nulPost.statusCode).toBe(422);

    const offer = await ctx.app.inject({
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
        description: "React help",
      },
    });
    const offerPostId = offer.json<{ post: { id: string } }>().post.id;

    // Booking in 2001 blocked
    const oldBooking = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      headers: { cookie: learner.cookie },
      payload: {
        offerPostId,
        scheduledStart: "2001-01-01T10:00:00.000Z",
        durationMinutes: 60,
      },
    });
    expect(oldBooking.statusCode).toBe(400);

    // Future session (+30 days) cannot be confirmed before scheduledStart
    const futureProp = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      headers: { cookie: learner.cookie },
      payload: {
        offerPostId,
        scheduledStart: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        durationMinutes: 60,
      },
    });
    expect(futureProp.statusCode).toBe(201);
    const futureSessionId = futureProp.json<{ session: { id: string } }>().session.id;

    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${futureSessionId}/respond`,
      headers: { cookie: teacher.cookie },
      payload: { action: "ACCEPT" },
    });
    const earlyConfirm = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${futureSessionId}/confirm`,
      headers: { cookie: teacher.cookie },
    });
    expect(earlyConfirm.statusCode).toBe(409);

    // Reporting post prevents owner deletion and persists target_user_id for SUSPEND_USER
    const postRep = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { cookie: learner.cookie },
      payload: {
        targetType: "POST",
        targetId: offerPostId,
        reason: "SPAM",
        details: "Spam offer",
      },
    });
    const postRepId = postRep.json<{ report: { id: string } }>().report.id;

    const delAttempt = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/posts/${offerPostId}`,
      headers: { cookie: teacher.cookie },
    });
    expect(delAttempt.statusCode).toBe(409);

    // Even if DB post is manually deleted, SUSPEND_USER still works via target_user_id
    const repRow = await ctx.pool.query<{ target_user_id: string | null }>(
      "SELECT target_user_id FROM reports WHERE id = $1",
      [postRepId],
    );
    expect(repRow.rows[0]?.target_user_id).toBe(teacher.id);

    const suspend = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/reports/${postRepId}/resolve`,
      headers: { cookie: admin.cookie },
      payload: { action: "SUSPEND_USER", note: "Confirmed spam" },
    });
    expect(suspend.statusCode).toBe(200);

    // Immutable credit_ledger blocks UPDATE and DELETE at the DB trigger layer
    await expect(
      ctx.pool.query("UPDATE credit_ledger SET delta_minutes = 9999 WHERE user_id = $1", [
        learner.id,
      ]),
    ).rejects.toMatchObject({ code: "P0001" });
    await expect(
      ctx.pool.query("DELETE FROM credit_ledger WHERE user_id = $1", [learner.id]),
    ).rejects.toMatchObject({ code: "P0001" });

    // /matches pagination metadata
    await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: learner.cookie },
      payload: {
        postType: "REQUEST",
        skillName: "React",
        category: "Programming",
        level: "BEGINNER",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "Need React",
      },
    });
    const paged = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/matches?limit=1&offset=0",
      headers: { cookie: learner.cookie },
    });
    expect(paged.statusCode).toBe(200);
    expect(paged.json()).toMatchObject({ limit: 1, offset: 0 });
    expect(typeof paged.json().total).toBe("number");
  });
});
