import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import * as client from "../api/client";
import type { AuthUser, MatchResult, SessionRecord } from "../types/api";

const STUDENT_USER: AuthUser = {
  id: "u-maya",
  email: "maya@skillswap.local",
  displayName: "Maya Lin",
  campusMajor: "Computer Science",
  timezone: "UTC",
  role: "STUDENT",
  status: "ACTIVE",
  balanceMinutes: 120,
  createdAt: "2026-12-26T00:00:00Z",
};

const ADMIN_USER: AuthUser = {
  ...STUDENT_USER,
  id: "u-admin",
  displayName: "Campus Moderator",
  role: "ADMIN",
};

const SAMPLE_MATCH: MatchResult = {
  viewerPostId: "post-req-1",
  viewerPostType: "REQUEST",
  viewerSkillName: "UI/UX Design",
  candidatePost: {
    id: "post-offer-liam",
    userId: "u-liam",
    author: {
      id: "u-liam",
      displayName: "Liam Patel",
      campusMajor: "Design & Media",
      timezone: "UTC",
    },
    postType: "OFFER",
    skillName: "UI/UX Design",
    normalizedSkill: "ui/ux",
    category: "Design",
    level: "ADVANCED",
    deliveryMode: "ONLINE",
    durationMinutes: 60,
    description: "Figma systems and critique.",
    status: "OPEN",
  },
  score: 90,
  isMutualSwap: true,
  overlappingSlots: [{ dayOfWeek: 1, startMinute: 1110, endMinute: 1200, durationMinutes: 90 }],
  totalOverlapMinutes: 90,
  matchReasons: ["Exact skill match: UI/UX Design", "Mutual 2-way skill swap"],
};

const HALF_CONFIRMED_SESSION: SessionRecord = {
  id: "sess-1",
  offerPostId: "post-offer-maya",
  requestPostId: "post-req-liam",
  teacher: {
    id: "u-maya",
    displayName: "Maya Lin",
    campusMajor: "Computer Science",
    timezone: "UTC",
  },
  learner: {
    id: "u-liam",
    displayName: "Liam Patel",
    campusMajor: "Design & Media",
    timezone: "UTC",
  },
  skillName: "React",
  scheduledStart: "2026-12-28T18:00:00.000Z",
  durationMinutes: 60,
  meetingNotes: "Meet room B",
  status: "ACCEPTED",
  teacherConfirmedAt: null,
  learnerConfirmedAt: "2026-12-26T10:00:00.000Z",
  settledAt: null,
  createdAt: "2026-12-26T09:00:00.000Z",
};

describe("SkillSwap Clock App", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("shows privacy-first sign-in form when unauthenticated and logs into dashboard", async () => {
    const user = userEvent.setup();
    vi.spyOn(client, "fetchMe").mockRejectedValue(new Error("Unauthorized"));
    vi.spyOn(client, "loginApi").mockResolvedValue(STUDENT_USER);
    vi.spyOn(client, "fetchPosts").mockResolvedValue([]);
    vi.spyOn(client, "fetchAvailability").mockResolvedValue([]);
    vi.spyOn(client, "fetchMatches").mockResolvedValue([SAMPLE_MATCH]);
    vi.spyOn(client, "fetchSessions").mockResolvedValue([HALF_CONFIRMED_SESSION]);
    vi.spyOn(client, "fetchLedger").mockResolvedValue({
      balanceMinutes: 120,
      totalEarnedMinutes: 120,
      totalSpentMinutes: 0,
      entries: [],
    });
    vi.spyOn(client, "fetchMyReports").mockResolvedValue([]);

    render(<App />);
    expect(await screen.findByText(/privacy-first pilot/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/email address/i), "maya@skillswap.local");
    await user.type(screen.getByLabelText(/password/i), "password-123");
    await user.click(screen.getByRole("button", { name: /^sign in$/i }));

    expect(await screen.findByText(/balance: 2\.0h/i)).toBeInTheDocument();
    expect(screen.getByText(/2-way swap/i)).toBeInTheDocument();
    expect(screen.getByText(/liam patel/i)).toBeInTheDocument();
    // Student must NOT see the Moderation tab label
    expect(screen.queryByRole("tab", { name: /moderation/i })).not.toBeInTheDocument();
  });

  it("confirms session completion and refreshes ledger balance after dual confirmation", async () => {
    const user = userEvent.setup();
    vi.spyOn(client, "fetchMe").mockResolvedValue(STUDENT_USER);
    vi.spyOn(client, "fetchPosts").mockResolvedValue([]);
    vi.spyOn(client, "fetchAvailability").mockResolvedValue([]);
    vi.spyOn(client, "fetchMatches").mockResolvedValue([]);
    vi.spyOn(client, "fetchMyReports").mockResolvedValue([]);

    const settled: SessionRecord = {
      ...HALF_CONFIRMED_SESSION,
      status: "SETTLED",
      teacherConfirmedAt: "2026-12-26T11:00:00.000Z",
      settledAt: "2026-12-26T11:00:00.000Z",
    };
    const sessionsSpy = vi
      .spyOn(client, "fetchSessions")
      .mockResolvedValueOnce([HALF_CONFIRMED_SESSION])
      .mockResolvedValueOnce([settled]);
    const ledgerSpy = vi
      .spyOn(client, "fetchLedger")
      .mockResolvedValueOnce({
        balanceMinutes: 120,
        totalEarnedMinutes: 120,
        totalSpentMinutes: 0,
        entries: [],
      })
      .mockResolvedValueOnce({
        balanceMinutes: 180,
        totalEarnedMinutes: 180,
        totalSpentMinutes: 0,
        entries: [
          {
            id: "led-1",
            sessionId: "sess-1",
            entryType: "SESSION_EARN",
            deltaMinutes: 60,
            note: "Taught React (60 min)",
            createdAt: "2026-12-26T11:00:00.000Z",
          },
        ],
      });
    const confirmSpy = vi.spyOn(client, "confirmSessionApi").mockResolvedValue(settled);

    render(<App />);
    await user.click(await screen.findByRole("tab", { name: /sessions/i }));
    expect(screen.getByText(/learner confirmed/i)).toBeInTheDocument();
    expect(screen.getByText(/teacher pending/i)).toBeInTheDocument();
    // Cancel must be hidden once either participant has confirmed
    expect(screen.queryByRole("button", { name: /^cancel$/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /confirm completion/i }));

    await waitFor(() => expect(confirmSpy).toHaveBeenCalledWith("sess-1"));
    expect(sessionsSpy).toHaveBeenCalledTimes(2);
    expect(ledgerSpy).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("SETTLED")).toBeInTheDocument();
    expect(screen.getByText(/balance: 3\.0h/i)).toBeInTheDocument();
  });

  it("shows Moderator Queue only for ADMIN users", async () => {
    const user = userEvent.setup();
    vi.spyOn(client, "fetchMe").mockResolvedValue(ADMIN_USER);
    vi.spyOn(client, "fetchPosts").mockResolvedValue([]);
    vi.spyOn(client, "fetchAvailability").mockResolvedValue([]);
    vi.spyOn(client, "fetchMatches").mockResolvedValue([]);
    vi.spyOn(client, "fetchSessions").mockResolvedValue([]);
    vi.spyOn(client, "fetchLedger").mockResolvedValue({
      balanceMinutes: 120,
      totalEarnedMinutes: 120,
      totalSpentMinutes: 0,
      entries: [],
    });
    vi.spyOn(client, "fetchMyReports").mockResolvedValue([]);
    vi.spyOn(client, "fetchAdminReports").mockResolvedValue([
      {
        id: "rep-1",
        reporterId: "u-liam",
        reporterName: "Liam Patel",
        targetType: "SESSION",
        targetId: "sess-1",
        targetSummary: "Session: React (Maya Lin ↔ Liam Patel)",
        targetStatus: "DISPUTED",
        reason: "NO_SHOW",
        details: "Partner missed meeting.",
        status: "OPEN",
        resolutionNote: "",
        createdAt: "2026-12-26T12:00:00.000Z",
        resolvedAt: null,
      },
    ]);

    render(<App />);
    const modTab = await screen.findByRole("tab", { name: /moderation/i });
    await user.click(modTab);
    expect(screen.getByText(/moderator queue \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/session: react/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /settle session/i })).toBeInTheDocument();
    expect(screen.getByText(/partner missed meeting/i)).toBeInTheDocument();
  });

  it("returns user to Sign In when a workspace refresh hits HTTP 401", async () => {
    const user = userEvent.setup();
    vi.spyOn(client, "fetchMe").mockResolvedValue(STUDENT_USER);
    vi.spyOn(client, "fetchPosts").mockResolvedValue([]);
    vi.spyOn(client, "fetchAvailability").mockResolvedValue([]);
    vi.spyOn(client, "fetchMatches")
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new client.ApiError(401, "Session expired"));
    vi.spyOn(client, "fetchSessions").mockResolvedValue([]);
    vi.spyOn(client, "fetchLedger").mockResolvedValue({
      balanceMinutes: 120,
      totalEarnedMinutes: 120,
      totalSpentMinutes: 0,
      entries: [],
    });
    vi.spyOn(client, "fetchMyReports").mockResolvedValue([]);

    render(<App />);
    const checkbox = await screen.findByLabelText(/only show overlapping times/i);
    await user.click(checkbox);

    expect(await screen.findByText(/privacy-first pilot/i)).toBeInTheDocument();
  });
});
