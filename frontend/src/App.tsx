import {
  CalendarCheck2,
  Clock,
  Flag,
  LogOut,
  Sparkles,
  Wallet,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  fetchAdminReports,
  fetchAvailability,
  fetchLedger,
  fetchMatches,
  fetchMe,
  fetchMyReports,
  fetchPosts,
  fetchSessions,
  logoutApi,
} from "./api/client";
import { AuthView } from "./components/AuthView";
import { LedgerTab } from "./components/LedgerTab";
import { MatchesTab } from "./components/MatchesTab";
import { ReportModal } from "./components/ReportModal";
import { ReportsModerationTab } from "./components/ReportsModerationTab";
import { SessionsTab } from "./components/SessionsTab";
import { SkillsAvailabilityTab } from "./components/SkillsAvailabilityTab";
import type {
  AuthUser,
  AvailabilitySlot,
  LedgerResponse,
  MatchResult,
  ReportRecord,
  ReportTargetType,
  SessionRecord,
  SkillPost,
} from "./types/api";

type TabId = "matches" | "skills" | "sessions" | "ledger" | "reports";

const EMPTY_LEDGER: LedgerResponse = {
  balanceMinutes: 0,
  totalEarnedMinutes: 0,
  totalSpentMinutes: 0,
  entries: [],
};

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>("matches");
  const [requireOverlap, setRequireOverlap] = useState(false);

  const [myPosts, setMyPosts] = useState<SkillPost[]>([]);
  const [availability, setAvailability] = useState<AvailabilitySlot[]>([]);
  const [matches, setMatches] = useState<MatchResult[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [ledger, setLedger] = useState<LedgerResponse>(EMPTY_LEDGER);
  const [myReports, setMyReports] = useState<ReportRecord[]>([]);
  const [adminReports, setAdminReports] = useState<ReportRecord[]>([]);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    targetType: ReportTargetType;
    targetId: string;
    targetLabel: string;
  } | null>(null);

  const loadWorkspace = useCallback(
    async (currentUser: AuthUser, overlapOnly: boolean) => {
      setWorkspaceError(null);
      const [postsRes, availRes, matchesRes, sessionsRes, ledgerRes, myRepRes] =
        await Promise.all([
          fetchPosts({ mine: true }),
          fetchAvailability(),
          fetchMatches({ requireOverlap: overlapOnly }),
          fetchSessions(),
          fetchLedger(),
          fetchMyReports(),
        ]);

      setMyPosts(postsRes);
      setAvailability(availRes);
      setMatches(matchesRes);
      setSessions(sessionsRes);
      setLedger(ledgerRes);
      setMyReports(myRepRes);
      setUser((prev) =>
        prev ? { ...prev, balanceMinutes: ledgerRes.balanceMinutes } : currentUser,
      );

      if (currentUser.role === "ADMIN") {
        const queue = await fetchAdminReports();
        setAdminReports(queue);
      } else {
        setAdminReports([]);
      }
    },
    [],
  );

  const resetClientState = useCallback(() => {
    setUser(null);
    setMyPosts([]);
    setAvailability([]);
    setMatches([]);
    setSessions([]);
    setLedger(EMPTY_LEDGER);
    setMyReports([]);
    setAdminReports([]);
    setReportTarget(null);
    setWorkspaceError(null);
  }, []);

  const handleWorkspaceError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof ApiError && err.status === 401) {
        resetClientState();
        return;
      }
      setWorkspaceError(err instanceof Error ? err.message : fallback);
    },
    [resetClientState],
  );

  useEffect(() => {
    fetchMe()
      .then(async (me) => {
        setUser(me);
        try {
          await loadWorkspace(me, false);
        } catch (err) {
          handleWorkspaceError(err, "Failed to load workspace data.");
        }
      })
      .catch(() => {
        resetClientState();
      })
      .finally(() => {
        setCheckingAuth(false);
      });
  }, [handleWorkspaceError, loadWorkspace, resetClientState]);

  const handleAuthenticated = async (authedUser: AuthUser) => {
    setUser(authedUser);
    setActiveTab("matches");
    try {
      await loadWorkspace(authedUser, requireOverlap);
    } catch (err) {
      handleWorkspaceError(err, "Failed to load workspace data.");
    }
  };

  const handleLogout = async () => {
    try {
      await logoutApi();
    } catch (err) {
      handleWorkspaceError(err, "Sign out request failed.");
      return;
    }
    resetClientState();
  };

  const handleToggleOverlap = async (next: boolean) => {
    setWorkspaceError(null);
    if (!user) return;
    try {
      const nextMatches = await fetchMatches({ requireOverlap: next });
      setRequireOverlap(next);
      setMatches(nextMatches);
    } catch (err) {
      handleWorkspaceError(err, "Failed to refresh matches.");
    }
  };

  const refreshAll = async () => {
    if (!user) return;
    try {
      await loadWorkspace(user, requireOverlap);
    } catch (err) {
      handleWorkspaceError(err, "Failed to refresh workspace.");
    }
  };

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading SkillSwap Clock...
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={(u) => void handleAuthenticated(u)} />;
  }

  const tabs: Array<{ id: TabId; label: string; Icon: typeof Sparkles }> = [
    { id: "matches", label: "Matches", Icon: Sparkles },
    { id: "skills", label: "Skills & Availability", Icon: Wrench },
    { id: "sessions", label: "Sessions", Icon: CalendarCheck2 },
    { id: "ledger", label: "Credit Ledger", Icon: Wallet },
    {
      id: "reports",
      label: user.role === "ADMIN" ? "Moderation" : "Reports",
      Icon: Flag,
    },
  ];

  const awaitingCount = sessions.filter((s) => s.status === "ACCEPTED" || s.status === "PROPOSED")
    .length;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <Clock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900">SkillSwap Clock</h1>
              <p className="text-[11px] text-slate-500">
                {user.displayName} · {user.role === "ADMIN" ? "Moderator" : "Student"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 tabular-nums">
              Balance: {(ledger.balanceMinutes / 60).toFixed(1)}h ({ledger.balanceMinutes}m)
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign Out
            </button>
          </div>
        </div>

        <nav
          role="tablist"
          aria-label="Workspace sections"
          className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pb-2"
        >
          {tabs.map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
                {id === "sessions" && awaitingCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                      active ? "bg-white/20 text-white" : "bg-indigo-100 text-indigo-700"
                    }`}
                  >
                    {awaitingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {workspaceError && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800"
          >
            {workspaceError}
          </div>
        )}
        {activeTab === "matches" && (
          <MatchesTab
            matches={matches}
            requireOverlap={requireOverlap}
            onToggleOverlap={(v) => void handleToggleOverlap(v)}
            onSessionProposed={async () => {
              await refreshAll();
              setActiveTab("sessions");
            }}
            onOpenReport={setReportTarget}
          />
        )}

        {activeTab === "skills" && (
          <SkillsAvailabilityTab
            myPosts={myPosts}
            availability={availability}
            onRefresh={refreshAll}
          />
        )}

        {activeTab === "sessions" && (
          <SessionsTab
            currentUserId={user.id}
            sessions={sessions}
            onRefresh={refreshAll}
            onOpenReport={setReportTarget}
          />
        )}

        {activeTab === "ledger" && <LedgerTab ledger={ledger} />}

        {activeTab === "reports" && (
          <ReportsModerationTab
            isAdmin={user.role === "ADMIN"}
            myReports={myReports}
            adminReports={adminReports}
            onRefresh={refreshAll}
          />
        )}
      </main>

      {reportTarget && (
        <ReportModal
          targetType={reportTarget.targetType}
          targetId={reportTarget.targetId}
          targetLabel={reportTarget.targetLabel}
          onClose={() => setReportTarget(null)}
          onSubmitted={async () => {
            await refreshAll();
            setActiveTab("reports");
          }}
        />
      )}
    </div>
  );
}
