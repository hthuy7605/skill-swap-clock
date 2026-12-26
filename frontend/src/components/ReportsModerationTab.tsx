import { ShieldAlert } from "lucide-react";
import { useState } from "react";
import { resolveReportApi } from "../api/client";
import type { ModerationAction, ReportRecord } from "../types/api";

interface ReportsModerationTabProps {
  isAdmin: boolean;
  myReports: ReportRecord[];
  adminReports: ReportRecord[];
  onRefresh: () => Promise<void>;
}

export function ReportsModerationTab({
  isAdmin,
  myReports,
  adminReports,
  onRefresh,
}: ReportsModerationTabProps) {
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleResolve = async (reportId: string, action: ModerationAction) => {
    setBusyId(reportId);
    setError(null);
    try {
      await resolveReportApi(reportId, {
        action,
        note: noteById[reportId] ?? "",
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resolve report.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {isAdmin && (
        <section className="rounded-xl border border-amber-200 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <ShieldAlert className="h-4 w-4 text-amber-700" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Moderator Queue ({adminReports.length})
            </h2>
          </div>

          {error && (
            <p role="alert" className="mt-3 rounded bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
              {error}
            </p>
          )}

          {adminReports.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">Moderation queue is clear.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {adminReports.map((report) => {
                const open = report.status === "OPEN" || report.status === "UNDER_REVIEW";
                return (
                  <li key={report.id} className="py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                          {report.targetType}
                        </span>
                        <span className="font-semibold text-slate-900">
                          {report.reason.replaceAll("_", " ")}
                        </span>
                        <span className="text-slate-500">
                          by {report.reporterName ?? "Student"}
                        </span>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          open ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {report.status}
                      </span>
                    </div>

                    {report.targetSummary && (
                      <p className="mt-1 text-xs font-medium text-slate-700">
                        {report.targetSummary}
                        {report.targetStatus ? ` · ${report.targetStatus}` : ""}
                        <span className="ml-2 font-mono text-[10px] text-slate-400">
                          {report.targetId.slice(0, 8)}
                        </span>
                      </p>
                    )}

                    {report.details && (
                      <p className="mt-1.5 text-xs text-slate-600">{report.details}</p>
                    )}

                    {open ? (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          placeholder="Resolution note..."
                          value={noteById[report.id] ?? ""}
                          onChange={(e) =>
                            setNoteById((prev) => ({ ...prev, [report.id]: e.target.value }))
                          }
                          className="min-w-52 flex-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs focus:border-indigo-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={busyId === report.id}
                          onClick={() => void handleResolve(report.id, "DISMISS")}
                          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Dismiss
                        </button>
                        {report.targetType === "SESSION" && (
                          <>
                            {(report.targetStatus === "DISPUTED" ||
                              report.targetStatus === "ACCEPTED" ||
                              !report.targetStatus) && (
                              <button
                                type="button"
                                disabled={busyId === report.id}
                                onClick={() => void handleResolve(report.id, "SETTLE_SESSION")}
                                className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                              >
                                Settle Session
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyId === report.id}
                              onClick={() => void handleResolve(report.id, "CANCEL_SESSION")}
                              className="rounded bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700"
                            >
                              Cancel Session
                            </button>
                          </>
                        )}
                        {report.targetType === "POST" && (
                          <button
                            type="button"
                            disabled={busyId === report.id}
                            onClick={() => void handleResolve(report.id, "CLOSE_POST")}
                            className="rounded bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700"
                          >
                            Close Post
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === report.id}
                          onClick={() => void handleResolve(report.id, "SUSPEND_USER")}
                          className="rounded bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700"
                        >
                          Suspend User
                        </button>
                      </div>
                    ) : (
                      report.resolutionNote && (
                        <p className="mt-1.5 text-[11px] text-slate-500">
                          <strong>Resolution:</strong> {report.resolutionNote}
                        </p>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <h2 className="text-sm font-semibold text-slate-900">
          My Submitted Reports ({myReports.length})
        </h2>
        {myReports.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">You have not submitted any reports.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {myReports.map((report) => (
              <li key={report.id} className="flex items-start justify-between gap-3 py-3 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">
                    {report.targetType} · {report.reason.replaceAll("_", " ")}
                  </span>
                  {report.details && <p className="mt-0.5 text-slate-600">{report.details}</p>}
                  {report.resolutionNote && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Moderator note: {report.resolutionNote}
                    </p>
                  )}
                </div>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  {report.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
