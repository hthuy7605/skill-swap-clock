import { ArrowLeftRight, Calendar, Flag, Sparkles, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { DAY_NAMES, formatMinutesAsClock, proposeSessionApi } from "../api/client";
import type { DurationMinutes, MatchResult, ReportTargetType } from "../types/api";

interface MatchesTabProps {
  matches: MatchResult[];
  requireOverlap: boolean;
  onToggleOverlap: (value: boolean) => void;
  onSessionProposed: () => Promise<void>;
  onOpenReport: (target: {
    targetType: ReportTargetType;
    targetId: string;
    targetLabel: string;
  }) => void;
}

function toLocalDateTimeInputValue(date: Date): string {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

export function MatchesTab({
  matches,
  requireOverlap,
  onToggleOverlap,
  onSessionProposed,
  onOpenReport,
}: MatchesTabProps) {
  const [selectedMatch, setSelectedMatch] = useState<MatchResult | null>(null);
  const [scheduledDate, setScheduledDate] = useState(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)),
  );
  const [durationMinutes, setDurationMinutes] = useState<DurationMinutes>(60);
  const [meetingNotes, setMeetingNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedMatch) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedMatch(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedMatch]);

  const openProposal = (match: MatchResult) => {
    setSelectedMatch(match);
    setScheduledDate(toLocalDateTimeInputValue(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)));
    setDurationMinutes(match.candidatePost.durationMinutes);
    setMeetingNotes("");
    setError(null);
  };

  const handlePropose = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedMatch) return;
    setSubmitting(true);
    setError(null);
    try {
      const offerPostId =
        selectedMatch.candidatePost.postType === "OFFER"
          ? selectedMatch.candidatePost.id
          : selectedMatch.viewerPostId;
      const requestPostId =
        selectedMatch.candidatePost.postType === "OFFER"
          ? selectedMatch.viewerPostId
          : selectedMatch.candidatePost.id;

      await proposeSessionApi({
        offerPostId,
        requestPostId,
        scheduledStart: new Date(scheduledDate).toISOString(),
        durationMinutes,
        meetingNotes,
      });
      await onSessionProposed();
      setSelectedMatch(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to propose session.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Complementary Skill Matches</h2>
          <p className="text-xs text-slate-500">
            Ranked by skill overlap, shared weekly availability, mutual swaps, and mode.
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
          <input
            type="checkbox"
            checked={requireOverlap}
            onChange={(e) => onToggleOverlap(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
          />
          Only show overlapping times
        </label>
      </div>

      {matches.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <Sparkles className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-slate-700">No matches found yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Add an offer or request and set your weekly availability in the Skills &amp;
            Availability tab.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {matches.map((match) => (
            <article
              key={`${match.viewerPostId}-${match.candidatePost.id}`}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                        {match.candidatePost.postType === "OFFER" ? "Offers" : "Requests"}{" "}
                        {match.candidatePost.skillName}
                      </span>
                      {match.isMutualSwap && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                          <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
                          2-Way Swap
                        </span>
                      )}
                    </div>
                    <h3 className="mt-2 text-sm font-bold text-slate-900">
                      {match.candidatePost.author.displayName}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {match.candidatePost.author.campusMajor || "Student"} ·{" "}
                      {match.candidatePost.deliveryMode} · {match.candidatePost.durationMinutes} min
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-900 px-2.5 py-1 text-center text-white">
                    <div className="text-xs font-bold tabular-nums">{match.score}</div>
                    <div className="text-[9px] text-slate-300 uppercase">Score</div>
                  </div>
                </div>

                {match.candidatePost.description && (
                  <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
                    {match.candidatePost.description}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {match.matchReasons.map((reason) => (
                    <span
                      key={reason}
                      className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600"
                    >
                      {reason}
                    </span>
                  ))}
                </div>

                {match.overlappingSlots.length > 0 && (
                  <div className="mt-3 rounded-lg bg-slate-50 p-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                      <Calendar className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                      Overlapping UTC Windows
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {match.overlappingSlots.slice(0, 4).map((slot) => (
                        <span
                          key={`${slot.dayOfWeek}-${slot.startMinute}-${slot.endMinute}`}
                          className="rounded bg-white px-2 py-0.5 text-[11px] text-slate-700 ring-1 ring-slate-200 tabular-nums"
                        >
                          {DAY_NAMES[slot.dayOfWeek]} {formatMinutesAsClock(slot.startMinute)}–
                          {formatMinutesAsClock(slot.endMinute)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenReport({
                        targetType: "POST",
                        targetId: match.candidatePost.id,
                        targetLabel: match.candidatePost.skillName,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                  >
                    <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    Report Post
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenReport({
                        targetType: "USER",
                        targetId: match.candidatePost.author.id,
                        targetLabel: match.candidatePost.author.displayName,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                  >
                    Report User
                  </button>
                </div>
                {match.candidatePost.postType === "OFFER" ? (
                  <button
                    type="button"
                    onClick={() => openProposal(match)}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Propose Session
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-500">
                    Waiting for them to book your offer
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {selectedMatch && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="propose-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 id="propose-title" className="text-sm font-semibold text-slate-900">
                Propose {selectedMatch.candidatePost.skillName} Session
              </h3>
              <button
                type="button"
                aria-label="Close proposal dialog"
                onClick={() => setSelectedMatch(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {error && (
              <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </p>
            )}

            <form onSubmit={(e) => void handlePropose(e)} className="mt-4 space-y-3">
              <div>
                <label htmlFor="session-start" className="block text-xs font-medium text-slate-700">
                  Proposed Start (Local Time — availability slots above are UTC)
                </label>
                <input
                  id="session-start"
                  type="datetime-local"
                  required
                  min={toLocalDateTimeInputValue(new Date())}
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="session-duration"
                  className="block text-xs font-medium text-slate-700"
                >
                  Duration (Time Credits)
                </label>
                <select
                  id="session-duration"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value) as DurationMinutes)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                >
                  <option value={30}>30 minutes (0.5 credit hr)</option>
                  <option value={60}>60 minutes (1.0 credit hr)</option>
                  <option value={90}>90 minutes (1.5 credit hr)</option>
                  <option value={120}>120 minutes (2.0 credit hr)</option>
                </select>
              </div>

              <div>
                <label htmlFor="session-notes" className="block text-xs font-medium text-slate-700">
                  Meeting Notes (shared only after acceptance)
                </label>
                <input
                  id="session-notes"
                  type="text"
                  maxLength={500}
                  value={meetingNotes}
                  onChange={(e) => setMeetingNotes(e.target.value)}
                  placeholder="Optional topic or location hint"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedMatch(null)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {submitting ? "Sending..." : "Send Proposal"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
