import React, { useMemo, useState } from 'react';
import { CalendarPlus, CheckCircle2, Pause, Play, Plus, Trash2 } from 'lucide-react';
import { formatMoney, formatPeriodLabel, parseMoneyToCents } from '../accounting/engine';
import {
  computeAllInstallmentProgress,
  summarizeInstallmentPlans,
  type InstallmentPlanProgress,
} from '../accounting/installments';
import type { CurrencyCode, InstallmentPlan, ReceivableItem } from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';

interface InstallmentsSectionProps {
  currency: CurrencyCode;
  activePeriod: string;
  plans: InstallmentPlan[];
  receivables: ReceivableItem[];
  selectedClientKey: string | null;
  selectedClientName: string | null;
  clientSuggestions: string[];
  searchQuery: string;
  onAddPlan: (input: {
    clientName: string;
    itemName: string;
    startMonth: string;
    totalMonths: number;
    monthlyAmountCents: number;
    monthsPaidBeforeStart: number;
    dueDay: number;
    notes?: string;
  }) => Promise<StoreActionResult>;
  onPostDue: (planId: string, period: string, alsoPostEntry: boolean) => Promise<StoreActionResult>;
  onToggleActive: (planId: string) => Promise<void>;
  onDeletePlan: (planId: string) => Promise<void>;
  onFeedback: (fb: { ok: boolean; text: string }) => void;
}

export const InstallmentsSection: React.FC<InstallmentsSectionProps> = ({
  currency,
  activePeriod,
  plans,
  receivables,
  selectedClientKey,
  selectedClientName,
  clientSuggestions,
  searchQuery,
  onAddPlan,
  onPostDue,
  onToggleActive,
  onDeletePlan,
  onFeedback,
}) => {
  const [formOpen, setFormOpen] = useState(plans.length === 0);
  const [clientName, setClientName] = useState(selectedClientName ?? '');
  const [itemName, setItemName] = useState('');
  const [startMonth, setStartMonth] = useState(activePeriod);
  const [totalMonthsInput, setTotalMonthsInput] = useState('12');
  const [monthlyInput, setMonthlyInput] = useState('');
  const [priorPaidInput, setPriorPaidInput] = useState('0');
  const [dueDayInput, setDueDayInput] = useState('30');
  const [notes, setNotes] = useState('');
  const [alsoPostEntry, setAlsoPostEntry] = useState(true);
  const [saving, setSaving] = useState(false);
  const [postingId, setPostingId] = useState<string | null>(null);

  const periodLabel = formatPeriodLabel(activePeriod);

  const allProgress = useMemo(
    () => computeAllInstallmentProgress(plans, receivables, activePeriod, selectedClientKey),
    [plans, receivables, activePeriod, selectedClientKey],
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allProgress;
    return allProgress.filter((row) =>
      `${row.plan.itemName} ${row.plan.clientName} ${row.scheduleLabel} ${row.plan.notes}`
        .toLowerCase()
        .includes(q),
    );
  }, [allProgress, searchQuery]);

  const summary = useMemo(() => summarizeInstallmentPlans(filteredRows), [filteredRows]);

  const previewTotal = useMemo(() => {
    const m = Math.max(0, Math.round(Number(totalMonthsInput) || 0));
    const p = Math.max(0, Math.min(m, Math.round(Number(priorPaidInput) || 0)));
    const amt = parseMoneyToCents(monthlyInput);
    if (m <= 0 || amt <= 0) return null;
    return {
      totalCents: m * amt,
      remainingCents: (m - p) * amt,
      remainingMonths: m - p,
    };
  }, [totalMonthsInput, priorPaidInput, monthlyInput]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const monthlyAmountCents = parseMoneyToCents(monthlyInput);
    const totalMonths = Math.round(Number(totalMonthsInput) || 0);
    const monthsPaidBeforeStart = Math.round(Number(priorPaidInput) || 0);
    const dueDay = Math.max(1, Math.min(31, Math.round(Number(dueDayInput) || 30)));
    setSaving(true);
    try {
      const res = await onAddPlan({
        clientName: clientName.trim() || selectedClientName || '',
        itemName: itemName.trim(),
        startMonth,
        totalMonths,
        monthlyAmountCents,
        monthsPaidBeforeStart,
        dueDay,
        notes,
      });
      if (!res.ok) {
        onFeedback({ ok: false, text: res.error ?? 'Could not add installment plan.' });
        return;
      }
      setItemName('');
      setMonthlyInput('');
      setPriorPaidInput('0');
      setNotes('');
      setFormOpen(false);
      onFeedback({ ok: true, text: res.message ?? 'Installment plan added.' });
    } finally {
      setSaving(false);
    }
  };

  const handlePost = async (row: InstallmentPlanProgress) => {
    setPostingId(row.plan.id);
    try {
      const res = await onPostDue(row.plan.id, activePeriod, alsoPostEntry);
      if (!res.ok) {
        onFeedback({ ok: false, text: res.error ?? 'Could not post monthly due.' });
        return;
      }
      onFeedback({ ok: true, text: res.message ?? `Added ${periodLabel} due to Receivables.` });
    } finally {
      setPostingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact summary + actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="text-[#8B949E]">
          Remaining payoff:{' '}
          <span className="font-mono tabular-nums text-emerald-400 font-medium">
            {formatMoney(summary.totalRemainingPayoffCents, currency)}
          </span>
          <span className="text-[#6E7681]">
            {' '}· Monthly total{' '}
            <span className="font-mono tabular-nums text-[#E6EDF3]">
              {formatMoney(summary.totalMonthlyDueCents, currency)}
            </span>
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            if (!formOpen && selectedClientName && !clientName) {
              setClientName(selectedClientName);
            }
            setFormOpen((v) => !v);
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-300 border border-emerald-800/60 bg-emerald-950/30 hover:bg-emerald-900/40 rounded transition-colors"
        >
          <Plus className="w-3 h-3" />
          {formOpen ? 'Close Form' : 'New Plan'}
        </button>
      </div>

      {/* Add Installment Form */}
      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="bg-[#0A0E14] border border-[#1E2736] rounded-lg p-3.5 space-y-3 text-xs"
        >
          <div className="text-[#E6EDF3] font-medium">Track a Multi-Month Installment</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="inst-client" className="block text-[11px] text-[#8B949E] mb-1">
                Person / Client
              </label>
              <input
                id="inst-client"
                list="inst-client-list"
                required
                maxLength={100}
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="e.g. Dan"
                className="w-full px-2.5 py-1.5 text-xs bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
              <datalist id="inst-client-list">
                {clientSuggestions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <div>
              <label htmlFor="inst-item" className="block text-[11px] text-[#8B949E] mb-1">
                Item Name
              </label>
              <input
                id="inst-item"
                required
                maxLength={120}
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="e.g. iPhone 17 Pro Max"
                className="w-full px-2.5 py-1.5 text-xs bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <label htmlFor="inst-monthly" className="block text-[11px] text-[#8B949E] mb-1">
                Monthly Due
              </label>
              <input
                id="inst-monthly"
                type="number"
                step="0.01"
                min="0.01"
                required
                value={monthlyInput}
                onChange={(e) => setMonthlyInput(e.target.value)}
                placeholder="2610.56"
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="inst-months" className="block text-[11px] text-[#8B949E] mb-1">
                Total Months
              </label>
              <input
                id="inst-months"
                type="number"
                min="1"
                max="120"
                required
                value={totalMonthsInput}
                onChange={(e) => setTotalMonthsInput(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="inst-start" className="block text-[11px] text-[#8B949E] mb-1">
                Start Month
              </label>
              <input
                id="inst-start"
                type="month"
                required
                value={startMonth}
                onChange={(e) => setStartMonth(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="inst-prior" className="block text-[11px] text-[#8B949E] mb-1">
                Months Paid Already
              </label>
              <input
                id="inst-prior"
                type="number"
                min="0"
                max="120"
                value={priorPaidInput}
                onChange={(e) => setPriorPaidInput(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="inst-due-day" className="block text-[11px] text-[#8B949E] mb-1">
                Due Day (1–31)
              </label>
              <input
                id="inst-due-day"
                type="number"
                min="1"
                max="31"
                value={dueDayInput}
                onChange={(e) => setDueDayInput(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="inst-notes" className="block text-[11px] text-[#8B949E] mb-1">
                Notes (Optional)
              </label>
              <input
                id="inst-notes"
                type="text"
                maxLength={140}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. BDO card 0% installment"
                className="w-full px-2.5 py-1.5 text-xs bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[11px] text-[#8B949E] font-mono tabular-nums">
              {previewTotal ? (
                <>
                  Total {formatMoney(previewTotal.totalCents, currency)} · Remaining{' '}
                  <span className="text-emerald-400">
                    {formatMoney(previewTotal.remainingCents, currency)}
                  </span>{' '}
                  ({previewTotal.remainingMonths} mos left)
                </>
              ) : (
                'Enter monthly due and months to preview payoff balance.'
              )}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Plan'}
            </button>
          </div>
        </form>
      )}

      {/* Post-to-books option */}
      {filteredRows.length > 0 && (
        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8B949E] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={alsoPostEntry}
            onChange={(e) => setAlsoPostEntry(e.target.checked)}
            className="rounded border-[#242E3F] bg-[#0A0E14] text-emerald-500 focus:ring-emerald-500"
          />
          When adding {periodLabel} due, also record in books (1200 vs. 3010 Starting Balance — no fake income)
        </label>
      )}

      {/* Table */}
      {filteredRows.length === 0 ? (
        <div className="py-6 text-center text-xs text-[#6E7681]">
          No installment plans yet. Track multi-month items here so you always see each remaining payoff balance without inflating monthly deficits.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                <th className="py-2 pr-2.5">Item &amp; Schedule</th>
                <th className="py-2 pr-2 text-right">Monthly</th>
                <th className="py-2 pr-2 text-right">Remaining</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2230] text-xs">
              {filteredRows.map((row) => (
                <tr key={row.plan.id} className="hover:bg-[#151C28]">
                  <td className="py-2.5 pr-2.5 min-w-[175px]">
                    <div className="text-[#E6EDF3] font-medium">
                      {row.plan.itemName}
                      {!selectedClientKey && (
                        <span className="text-[#8B949E] font-normal"> · {row.plan.clientName}</span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#6E7681] font-mono">
                      <span>{row.scheduleLabel}</span>
                      {' · '}
                      <span
                        className={
                          row.status === 'completed'
                            ? 'text-emerald-400'
                            : row.status === 'paused'
                            ? 'text-amber-400'
                            : 'text-[#8B949E]'
                        }
                      >
                        {row.status === 'completed'
                          ? 'Paid Off'
                          : `${row.monthsRemaining} mos left`}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1 w-full max-w-[200px] bg-[#1A2230] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-all"
                        style={{ width: `${row.progressPct}%` }}
                      />
                    </div>
                  </td>
                  <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#8B949E] whitespace-nowrap">
                    {formatMoney(row.plan.monthlyAmountCents, currency)}
                  </td>
                  <td className="py-2.5 pr-2 text-right whitespace-nowrap">
                    <div
                      className={`font-mono tabular-nums font-medium ${
                        row.remainingPayoffCents > 0 ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {formatMoney(row.remainingPayoffCents, currency)}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-[#6E7681]">
                      of {formatMoney(row.totalCents, currency)}
                    </div>
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      {row.status === 'completed' ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 font-mono px-2">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Done
                        </span>
                      ) : row.alreadyPostedForPeriod ? (
                        <span className="text-[11px] text-[#6E7681] font-mono px-2">
                          Posted · {periodLabel}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={postingId === row.plan.id || row.status === 'paused'}
                          aria-label={`Add ${periodLabel} due for ${row.plan.itemName}`}
                          onClick={() => handlePost(row)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-300 border border-emerald-800/60 bg-emerald-950/30 hover:bg-emerald-900/40 rounded transition-colors disabled:opacity-40"
                        >
                          <CalendarPlus className="w-3 h-3" />
                          {postingId === row.plan.id ? 'Adding...' : `Add ${periodLabel}`}
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`${row.plan.isActive ? 'Pause' : 'Resume'} ${row.plan.itemName}`}
                        onClick={() => onToggleActive(row.plan.id)}
                        className="p-1 text-[#6E7681] hover:text-[#E6EDF3] transition-colors"
                      >
                        {row.plan.isActive ? (
                          <Pause className="w-3.5 h-3.5" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${row.plan.itemName} plan`}
                        onClick={() => onDeletePlan(row.plan.id)}
                        className="p-1 text-[#6E7681] hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-[#242E3F] text-xs font-mono tabular-nums">
                <td className="pt-2.5 pr-2 text-[#8B949E] font-sans font-medium">
                  Total ({summary.planCount} {summary.planCount === 1 ? 'plan' : 'plans'})
                </td>
                <td className="pt-2.5 pr-2 text-right text-[#8B949E] whitespace-nowrap">
                  {formatMoney(summary.totalMonthlyDueCents, currency)}
                </td>
                <td className="pt-2.5 pr-2 text-right font-semibold text-amber-400 whitespace-nowrap">
                  {formatMoney(summary.totalRemainingPayoffCents, currency)}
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
