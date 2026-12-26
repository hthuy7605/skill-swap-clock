import { CheckCircle2, Clock, Flag, Lock } from "lucide-react";
import { useState } from "react";
import { cancelSessionApi, confirmSessionApi, respondSessionApi } from "../api/client";
import type { ReportTargetType, SessionRecord } from "../types/api";

interface SessionsTabProps {
  currentUserId: string;
  sessions: SessionRecord[];
  onRefresh: () => Promise<void>;
  onOpenReport: (target: {
    targetType: ReportTargetType;
    targetId: string;
    targetLabel: string;
  }) => void;
}

const STATUS_BADGE: Record<SessionRecord["status"], string> = {
  PROPOSED: "bg-amber-50 text-amber-800 ring-amber-200",
  ACCEPTED: "bg-indigo-50 text-indigo-800 ring-indigo-200",
  SETTLED: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  DECLINED: "bg-slate-100 text-slate-600 ring-slate-200",
  CANCELLED: "bg-slate-100 text-slate-600 ring-slate-200",
  DISPUTED: "bg-rose-50 text-rose-800 ring-rose-200",
};

export function SessionsTab({
  currentUserId,
  sessions,
  onRefresh,
  onOpenReport,
}: SessionsTabProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [acceptNotesById, setAcceptNotesById] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const runAction = async (id: string, fn: () => Promise<unknown>) => {
    setBusyId(id);
    setError(null);
    try {
      await fn();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <h2 className="text-sm font-semibold text-slate-900">Sessions &amp; Dual Confirmation</h2>
        <p className="text-xs text-slate-500">
          Time credits are transferred strictly AFTER both the teacher and learner confirm
          completion. Disputes immediately freeze the session.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800">
          {error}
        </div>
      )}

      {sessions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
          No sessions proposed yet. Visit the Matches tab to propose a skill swap.
        </div>
      ) : (
        <div className="space-y-3">
          {sessions.map((session) => {
            const isTeacher = session.teacher.id === currentUserId;
            const myConfirmed = isTeacher
              ? session.teacherConfirmedAt !== null
              : session.learnerConfirmedAt !== null;
            const anyConfirmed =
              session.teacherConfirmedAt !== null || session.learnerConfirmedAt !== null;
            const partnerName = isTeacher
              ? session.learner.displayName
              : session.teacher.displayName;
            const busy = busyId === session.id;

            return (
              <article
                key={session.id}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{session.skillName}</h3>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${STATUS_BADGE[session.status]}`}
                      >
                        {session.status}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {session.durationMinutes} min ({isTeacher ? "Teaching" : "Learning"})
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      With <strong>{partnerName}</strong> ·{" "}
                      {new Date(session.scheduledStart).toLocaleString()}
                    </p>
                  </div>

                  {/* Dual Confirmation Status Pills */}
                  {(session.status === "ACCEPTED" ||
                    session.status === "SETTLED" ||
                    session.status === "DISPUTED") && (
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${
                          session.teacherConfirmedAt
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {session.teacherConfirmedAt ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Teacher {session.teacherConfirmedAt ? "confirmed" : "pending"}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${
                          session.learnerConfirmedAt
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {session.learnerConfirmedAt ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Learner {session.learnerConfirmedAt ? "confirmed" : "pending"}
                      </span>
                    </div>
                  )}
                </div>

                {session.meetingNotes ? (
                  <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    <strong>Meeting notes:</strong> {session.meetingNotes}
                  </p>
                ) : (
                  session.status === "PROPOSED" && (
                    <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500">
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      Meeting notes remain private until the session is accepted.
                    </p>
                  )
                )}

                <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                  {session.status === "PROPOSED" && isTeacher && (
                    <>
                      <input
                        type="text"
                        maxLength={500}
                        aria-label={`Meeting link or note for ${session.skillName}`}
                        placeholder="Optional meeting link / room note"
                        value={acceptNotesById[session.id] ?? ""}
                        onChange={(e) =>
                          setAcceptNotesById((prev) => ({
                            ...prev,
                            [session.id]: e.target.value,
                          }))
                        }
                        className="min-w-48 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(session.id, () =>
                            respondSessionApi(session.id, { action: "DECLINE" }),
                          )
                        }
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(session.id, () =>
                            respondSessionApi(session.id, {
                              action: "ACCEPT",
                              meetingNotes: acceptNotesById[session.id]?.trim() || undefined,
                            }),
                          )
                        }
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        Accept Session
                      </button>
                    </>
                  )}

                  {(session.status === "PROPOSED" || session.status === "ACCEPTED") &&
                    !anyConfirmed && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(session.id, () => cancelSessionApi(session.id))
                        }
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    )}

                  {session.status === "ACCEPTED" && !myConfirmed && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(session.id, () => confirmSessionApi(session.id))
                      }
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      {busy ? "Confirming..." : "Confirm Completion"}
                    </button>
                  )}

                  {session.status === "ACCEPTED" && myConfirmed && (
                    <span className="text-xs font-medium text-amber-700">
                      Waiting for partner confirmation before credits settle
                    </span>
                  )}

                  {(session.status === "PROPOSED" ||
                    session.status === "ACCEPTED" ||
                    session.status === "SETTLED") && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenReport({
                          targetType: "SESSION",
                          targetId: session.id,
                          targetLabel: session.skillName,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                    >
                      <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                      Report Dispute
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
