import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createAdminUser,
  createTestContext,
  registerTestUser,
  resetTables,
  type TestContext,
} from "./helpers.js";

describe("Reporting freeze, moderation controls, and PII protection (PostgreSQL)", () => {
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

  it("freezes disputed sessions, prevents duplicate reports, restricts admin endpoints, and hides PII", async () => {
    const maya = await registerTestUser(ctx.app, {
      email: "private-maya@secret.edu",
      displayName: "Maya Lin",
    });
    const liam = await registerTestUser(ctx.app, {
      email: "private-liam@secret.edu",
      displayName: "Liam Patel",
    });
    const admin = await createAdminUser(ctx.pool, ctx.app);

    // Posts + availability
    const offerRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: maya.cookie },
      payload: {
        postType: "OFFER",
        skillName: "React",
        category: "Programming",
        level: "ADVANCED",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "React coaching",
      },
    });
    const offerPostId = offerRes.json<{ post: { id: string } }>().post.id;

    await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: liam.cookie },
      payload: {
        postType: "REQUEST",
        skillName: "ReactJS",
        category: "Programming",
        level: "BEGINNER",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "Need help with hooks",
      },
    });

    // PII audit on /posts and /matches
    const publicPosts = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/posts",
      headers: { cookie: liam.cookie },
    });
    expect(publicPosts.body).not.toContain("private-maya@secret.edu");
    expect(publicPosts.body).not.toContain("passwordHash");
    expect(publicPosts.body).not.toContain("password_hash");

    const matchesRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/matches",
      headers: { cookie: liam.cookie },
    });
    expect(matchesRes.statusCode).toBe(200);
    expect(matchesRes.json().matches.length).toBe(1);
    expect(matchesRes.body).not.toContain("private-maya@secret.edu");
    expect(matchesRes.body).not.toContain("password_hash");

    // Propose with secret meeting note -> hidden while PROPOSED
    const proposeRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      headers: { cookie: liam.cookie },
      payload: {
        offerPostId,
        scheduledStart: new Date(Date.now() + 86_400_000).toISOString(),
        durationMinutes: 60,
        meetingNotes: "Private Room Link XYZ",
      },
    });
    const sessionId = proposeRes.json<{ session: { id: string } }>().session.id;
    expect(proposeRes.json().session.meetingNotes).toBe("");
    expect(proposeRes.body).not.toContain("private-maya@secret.edu");

    // Accept -> notes visible to participants
    const acceptRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/respond`,
      headers: { cookie: maya.cookie },
      payload: { action: "ACCEPT" },
    });
    expect(acceptRes.json().session.meetingNotes).toBe("Private Room Link XYZ");

    // Liam reports session -> freezes to DISPUTED
    const reportRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { cookie: liam.cookie },
      payload: {
        targetType: "SESSION",
        targetId: sessionId,
        reason: "NO_SHOW",
        details: "Partner missed session start window.",
      },
    });
    expect(reportRes.statusCode).toBe(201);
    const reportId = reportRes.json<{ report: { id: string } }>().report.id;

    // Duplicate open report rejected
    const dupReport = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { cookie: liam.cookie },
      payload: {
        targetType: "SESSION",
        targetId: sessionId,
        reason: "NO_SHOW",
        details: "Duplicate attempt.",
      },
    });
    expect(dupReport.statusCode).toBe(409);

    // Confirmation MUST be blocked while DISPUTED
    const blockedConfirm = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/confirm`,
      headers: { cookie: maya.cookie },
    });
    expect(blockedConfirm.statusCode).toBe(409);

    // Student forbidden from admin moderation endpoint
    const studentAdminAttempt = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/reports",
      headers: { cookie: liam.cookie },
    });
    expect(studentAdminAttempt.statusCode).toBe(403);

    // Admin dismisses dispute -> session unfrozen back to ACCEPTED and logged
    const dismissRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/reports/${reportId}/resolve`,
      headers: { cookie: admin.cookie },
      payload: { action: "DISMISS", note: "Verified rescheduled time." },
    });
    expect(dismissRes.statusCode).toBe(200);
    expect(dismissRes.json().report.status).toBe("DISMISSED");

    const sessionsAfter = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/sessions",
      headers: { cookie: maya.cookie },
    });
    expect(sessionsAfter.json().sessions[0].status).toBe("ACCEPTED");

    const logCount = await ctx.pool.query<{ cnt: number }>(
      "SELECT COUNT(*)::int AS cnt FROM moderation_logs WHERE report_id = $1",
      [reportId],
    );
    expect(logCount.rows[0]?.cnt).toBe(1);

    // Admin suspends a user via post report -> login blocked & open posts closed
    const postReport = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { cookie: liam.cookie },
      payload: {
        targetType: "POST",
        targetId: offerPostId,
        reason: "SPAM",
        details: "Spam post test",
      },
    });
    const postReportId = postReport.json<{ report: { id: string } }>().report.id;

    const suspendRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/reports/${postReportId}/resolve`,
      headers: { cookie: admin.cookie },
      payload: { action: "SUSPEND_USER", note: "Repeated spam violation" },
    });
    expect(suspendRes.statusCode).toBe(200);

    const blockedLogin = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "private-maya@secret.edu", password: "password-1234" },
    });
    expect(blockedLogin.statusCode).toBe(403);

    const postStatus = await ctx.pool.query<{ status: string }>(
      "SELECT status FROM skill_posts WHERE id = $1",
      [offerPostId],
    );
    expect(postStatus.rows[0]?.status).toBe("CLOSED");

    // Owner cannot reopen a CLOSED post
    const reopenAttempt = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/posts/${offerPostId}`,
      headers: { cookie: maya.cookie },
      payload: { status: "OPEN" },
    });
    expect([403, 409]).toContain(reopenAttempt.statusCode);
  });

  it("preserves PROPOSED status and hides meeting_notes across dispute and dismiss", async () => {
    const teacher = await registerTestUser(ctx.app, {
      email: "pd-teacher@test.local",
      displayName: "PD Teacher",
    });
    const learner = await registerTestUser(ctx.app, {
      email: "pd-learner@test.local",
      displayName: "PD Learner",
    });
    const admin = await createAdminUser(ctx.pool, ctx.app, "pd-admin@test.local");

    const offerRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/posts",
      headers: { cookie: teacher.cookie },
      payload: {
        postType: "OFFER",
        skillName: "Python",
        category: "Programming",
        level: "ADVANCED",
        deliveryMode: "ONLINE",
        durationMinutes: 60,
        description: "Python basics",
      },
    });
    const offerPostId = offerRes.json<{ post: { id: string } }>().post.id;

    const proposeRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      headers: { cookie: learner.cookie },
      payload: {
        offerPostId,
        scheduledStart: new Date(Date.now() + 86_400_000).toISOString(),
        durationMinutes: 60,
        meetingNotes: "Should stay hidden",
      },
    });
    const sessionId = proposeRes.json<{ session: { id: string } }>().session.id;

    const repRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { cookie: teacher.cookie },
      payload: {
        targetType: "SESSION",
        targetId: sessionId,
        reason: "SPAM",
        details: "Disputing unaccepted proposal",
      },
    });
    expect(repRes.statusCode).toBe(201);
    const reportId = repRes.json<{ report: { id: string } }>().report.id;

    // meetingNotes MUST remain hidden while disputing a never-accepted PROPOSED session
    const disputedList = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/sessions",
      headers: { cookie: teacher.cookie },
    });
    expect(disputedList.json().sessions[0].status).toBe("DISPUTED");
    expect(disputedList.json().sessions[0].meetingNotes).toBe("");

    // Mismatched moderator action rejected
    const wrongAction = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/reports/${reportId}/resolve`,
      headers: { cookie: admin.cookie },
      payload: { action: "CLOSE_POST", note: "Wrong target type" },
    });
    expect(wrongAction.statusCode).toBe(400);

    // Dismissing restores PROPOSED (never auto-accepts!)
    const dismissRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/reports/${reportId}/resolve`,
      headers: { cookie: admin.cookie },
      payload: { action: "DISMISS", note: "Cleared" },
    });
    expect(dismissRes.statusCode).toBe(200);

    const restoredList = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/sessions",
      headers: { cookie: teacher.cookie },
    });
    expect(restoredList.json().sessions[0].status).toBe("PROPOSED");
    expect(restoredList.json().sessions[0].meetingNotes).toBe("");
  });
});
