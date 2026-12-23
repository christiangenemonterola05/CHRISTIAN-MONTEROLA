import React from 'react';
import { Banknote, Check, Copy } from 'lucide-react';
import { formatMoney } from '../accounting/engine';
import type { MonthlyReceivableDeficit } from '../accounting/receivableMonthly';
import type { CurrencyCode } from '../accounting/types';

interface MonthlyDeficitsSectionProps {
  rows: MonthlyReceivableDeficit[];
  currency: CurrencyCode;
  showClientColumn: boolean;
  onlyDeficits: boolean;
  onToggleOnlyDeficits: (next: boolean) => void;
  copiedReminderKey: string | null;
  onCopyReminder: (
    key: string,
    params: { clientName: string; description: string; balanceCents: number; dueDate: string },
  ) => void;
  onPayClient: (clientKey: string, suggestedCents?: number) => void;
  onViewMonthRecords: (clientKey: string, monthKey: string) => void;
}

export const MonthlyDeficitsSection: React.FC<MonthlyDeficitsSectionProps> = ({
  rows,
  currency,
  showClientColumn,
  onlyDeficits,
  onToggleOnlyDeficits,
  copiedReminderKey,
  onCopyReminder,
  onPayClient,
  onViewMonthRecords,
}) => {
  const totalBilledCents = rows.reduce((sum, r) => sum + r.billedCents, 0);
  const totalPaidCents = rows.reduce((sum, r) => sum + r.paidCents, 0);
  const totalDeficitCents = rows.reduce((sum, r) => sum + r.deficitCents, 0);
  const monthsWithDeficit = rows.filter((r) => r.deficitCents > 0).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="text-[#8B949E]">
          <span className="font-mono tabular-nums text-[#E6EDF3] font-medium">
            {monthsWithDeficit}
          </span>{' '}
          {monthsWithDeficit === 1 ? 'month' : 'months'} with deficit · Remaining{' '}
          <span
            className={`font-mono tabular-nums font-medium ${
              totalDeficitCents > 0 ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {formatMoney(totalDeficitCents, currency)}
          </span>
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8B949E] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={onlyDeficits}
            onChange={(e) => onToggleOnlyDeficits(e.target.checked)}
            className="rounded border-[#242E3F] bg-[#0A0E14] text-emerald-500 focus:ring-emerald-500"
          />
          Show deficit months only
        </label>
      </div>

      {rows.length === 0 ? (
        <div className="py-8 text-center text-xs text-[#6E7681]">
          {onlyDeficits
            ? 'No monthly deficits remaining.'
            : 'No monthly receivable records yet.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                <th className="py-2 pr-2.5">
                  {showClientColumn ? 'Month & Person' : 'Month'}
                </th>
                <th className="py-2 pr-2">Status</th>
                <th className="py-2 pr-2 text-right">Billed</th>
                <th className="py-2 pr-2 text-right">Paid</th>
                <th className="py-2 pr-2 text-right">Deficit</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2230] text-xs">
              {rows.map((row) => {
                const statusLabel =
                  row.status === 'paid'
                    ? 'Paid'
                    : row.status === 'overdue'
                    ? 'Overdue'
                    : row.status === 'partial'
                    ? 'Partial'
                    : 'Unpaid';
                const statusClass =
                  row.status === 'paid'
                    ? 'text-emerald-400'
                    : row.status === 'overdue'
                    ? 'text-red-400'
                    : row.status === 'partial'
                    ? 'text-amber-400'
                    : 'text-[#8B949E]';
                const reminderKey = `month-${row.groupKey}`;

                return (
                  <tr key={row.groupKey} className="hover:bg-[#151C28]">
                    <td className="py-2.5 pr-2.5 min-w-[140px]">
                      <div className="text-[#E6EDF3] font-medium">
                        {row.monthLabel}
                        {showClientColumn && (
                          <span className="text-[#8B949E] font-normal"> · {row.clientName}</span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#6E7681] font-mono">
                        <span>
                          {row.itemCount} {row.itemCount === 1 ? 'record' : 'records'}
                        </span>
                        {row.earliestDueDate && (
                          <span className="whitespace-nowrap"> · Due {row.earliestDueDate}</span>
                        )}
                      </div>
                    </td>
                    <td className={`py-2.5 pr-2 font-mono whitespace-nowrap ${statusClass}`}>
                      {statusLabel}
                    </td>
                    <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#8B949E] whitespace-nowrap">
                      {formatMoney(row.billedCents, currency)}
                    </td>
                    <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#8B949E] whitespace-nowrap">
                      {formatMoney(row.paidCents, currency)}
                    </td>
                    <td
                      className={`py-2.5 pr-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                        row.deficitCents > 0 ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {formatMoney(row.deficitCents, currency)}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`View ${row.clientName} ${row.monthLabel} records`}
                          onClick={() => onViewMonthRecords(row.clientKey, row.monthKey)}
                          className="px-2 py-1 text-[11px] text-[#8B949E] hover:text-[#E6EDF3] border border-[#242E3F] rounded transition-colors"
                        >
                          View
                        </button>
                        {row.overdueCount > 0 && row.deficitCents > 0 && (
                          <button
                            type="button"
                            aria-label={`Copy ${row.monthLabel} deficit reminder for ${row.clientName}`}
                            onClick={() =>
                              onCopyReminder(reminderKey, {
                                clientName: row.clientName,
                                description: `${row.monthLabel} deficit`,
                                balanceCents: row.deficitCents,
                                dueDate: row.earliestDueDate,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-amber-300 border border-amber-800/60 bg-amber-950/30 hover:bg-amber-900/40 rounded transition-colors"
                          >
                            {copiedReminderKey === reminderKey ? (
                              <>
                                <Check className="w-3 h-3" />
                                Copied!
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                Remind
                              </>
                            )}
                          </button>
                        )}
                        {row.deficitCents > 0 && (
                          <button
                            type="button"
                            aria-label={`Pay ${row.clientName} balance oldest first`}
                            onClick={() => onPayClient(row.clientKey, row.deficitCents)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-300 border border-emerald-800/60 bg-emerald-950/30 hover:bg-emerald-900/40 rounded transition-colors"
                          >
                            <Banknote className="w-3 h-3" />
                            Pay
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-[#242E3F] text-xs font-mono tabular-nums">
                <td
                  colSpan={2}
                  className="pt-2.5 pr-2 text-[#8B949E] font-sans font-medium"
                >
                  Total ({rows.length} {rows.length === 1 ? 'month row' : 'month rows'})
                </td>
                <td className="pt-2.5 pr-2 text-right text-[#8B949E] whitespace-nowrap">
                  {formatMoney(totalBilledCents, currency)}
                </td>
                <td className="pt-2.5 pr-2 text-right text-[#8B949E] whitespace-nowrap">
                  {formatMoney(totalPaidCents, currency)}
                </td>
                <td
                  className={`pt-2.5 pr-2 text-right font-semibold whitespace-nowrap ${
                    totalDeficitCents > 0 ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {formatMoney(totalDeficitCents, currency)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
};
