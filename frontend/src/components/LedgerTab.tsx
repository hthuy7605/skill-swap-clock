import { ArrowDownLeft, ArrowUpRight, Clock } from "lucide-react";
import { formatCredits } from "../api/client";
import type { LedgerResponse } from "../types/api";

interface LedgerTabProps {
  ledger: LedgerResponse;
}

export function LedgerTab({ ledger }: LedgerTabProps) {
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Clock className="h-4 w-4 text-indigo-600" aria-hidden="true" />
            Current Balance
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {(ledger.balanceMinutes / 60).toFixed(1)} hrs
          </p>
          <p className="text-xs text-slate-500 tabular-nums">{ledger.balanceMinutes} minutes</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <ArrowDownLeft className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            Total Earned
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">
            +{(ledger.totalEarnedMinutes / 60).toFixed(1)} hrs
          </p>
          <p className="text-xs text-slate-500">Includes pilot signup bonus</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <ArrowUpRight className="h-4 w-4 text-rose-600" aria-hidden="true" />
            Total Spent
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-700 tabular-nums">
            -{(ledger.totalSpentMinutes / 60).toFixed(1)} hrs
          </p>
          <p className="text-xs text-slate-500">Recorded only after dual confirmation</p>
        </div>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Immutable Time-Credit Ledger</h2>
          <p className="text-xs text-slate-500">
            Append-only PostgreSQL ledger with unique constraints preventing duplicate credits.
          </p>
        </div>
        {ledger.entries.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">No credit entries yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Date</th>
                  <th className="px-4 py-2.5 font-semibold">Type</th>
                  <th className="px-4 py-2.5 font-semibold">Note</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-3 text-slate-600 tabular-nums">
                      {new Date(entry.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {entry.entryType.replaceAll("_", " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{entry.note}</td>
                    <td
                      className={`px-4 py-3 text-right font-semibold tabular-nums ${
                        entry.deltaMinutes >= 0 ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {formatCredits(entry.deltaMinutes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
