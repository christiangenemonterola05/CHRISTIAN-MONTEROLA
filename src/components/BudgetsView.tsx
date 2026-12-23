import React, { useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Copy, Plus, Trash2 } from 'lucide-react';
import { formatMoney, formatPeriodLabel, parseMoneyToCents, shiftPeriod } from '../accounting/engine';
import type { Account, BudgetProgress, CostCenter, CurrencyCode, RecurringBill } from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';

interface BudgetsViewProps {
  period: string;
  currency: CurrencyCode;
  accounts: Account[];
  costCenters?: CostCenter[];
  costCenterFilter?: string;
  onCostCenterFilterChange?: (val: string) => void;
  budgets: BudgetProgress[];
  recurringBills: RecurringBill[];
  realTimeCashOutflowCents: number;
  cashOutflowOnly: boolean;
  onToggleCashOutflowOnly: (val: boolean) => void;
  onUpsertBudget: (input: {
    period: string;
    accountId: string;
    limitCents: number;
    alertThresholdPct: number;
    costCenterId?: string;
  }) => Promise<StoreActionResult>;
  onDeleteBudget: (budgetId: string) => Promise<void>;
  onCopyFromPreviousMonth: (targetPeriod: string) => Promise<StoreActionResult>;
  onAddRecurringBill: (input: {
    name: string;
    dueDay: number;
    amountCents: number;
    targetAccountId: string;
    paymentAccountId: string;
    notes?: string;
  }) => Promise<StoreActionResult>;
  onRecordRecurringBill: (billId: string, period: string) => Promise<StoreActionResult>;
  onDeleteRecurringBill: (billId: string) => Promise<void>;
}

export const BudgetsView: React.FC<BudgetsViewProps> = ({
  period,
  currency,
  accounts,
  costCenters = [],
  costCenterFilter = '',
  onCostCenterFilterChange,
  budgets,
  recurringBills,
  realTimeCashOutflowCents,
  cashOutflowOnly,
  onToggleCashOutflowOnly,
  onUpsertBudget,
  onDeleteBudget,
  onCopyFromPreviousMonth,
  onAddRecurringBill,
  onRecordRecurringBill,
  onDeleteRecurringBill,
}) => {
  const expenseAccounts = useMemo(
    () => accounts.filter((a) => a.type === 'expense' && a.isActive),
    [accounts],
  );
  const payableAccounts = useMemo(
    () => accounts.filter((a) => a.type === 'liability' && a.isActive),
    [accounts],
  );
  const revenueAccounts = useMemo(
    () => accounts.filter((a) => a.type === 'revenue' && a.isActive),
    [accounts],
  );
  const fundingAccounts = useMemo(
    () => accounts.filter((a) => (a.isCash || a.type === 'liability') && a.isActive),
    [accounts],
  );
  const accountMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts],
  );
  const costCenterMap = useMemo(
    () => new Map(costCenters.map((c) => [c.id, c])),
    [costCenters],
  );
  const activeCostCenters = useMemo(() => costCenters.filter((c) => c.isActive), [costCenters]);

  const [selectedAccountId, setSelectedAccountId] = useState(
    expenseAccounts[0]?.id ?? payableAccounts[0]?.id ?? '',
  );
  const [selectedCostCenterId, setSelectedCostCenterId] = useState('');
  const [limitInput, setLimitInput] = useState('5000.00');
  const [thresholdInput, setThresholdInput] = useState('80');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLimit, setEditLimit] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Recurring Bills form state
  const [rbName, setRbName] = useState('');
  const [rbDueDay, setRbDueDay] = useState('15');
  const [rbAmount, setRbAmount] = useState('');
  const [rbTargetId, setRbTargetId] = useState(
    expenseAccounts[0]?.id ?? payableAccounts[0]?.id ?? '',
  );
  const [rbPaymentId, setRbPaymentId] = useState(fundingAccounts[0]?.id ?? '');
  const [rbNotes, setRbNotes] = useState('');
  const [rbFeedback, setRbFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const prevPeriod = shiftPeriod(period, -1);

  const totals = useMemo(() => {
    const totalLimit = budgets.reduce((s, b) => s + b.budget.limitCents, 0);
    const totalActual = budgets.reduce((s, b) => s + b.actualCents, 0);
    return {
      totalLimit,
      totalActual,
      remaining: totalLimit - totalActual,
      pct: totalLimit > 0 ? Math.round((totalActual / totalLimit) * 1000) / 10 : 0,
    };
  }, [budgets]);

  const handleSaveNew = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const limitCents = parseMoneyToCents(limitInput);
    const threshold = Number.parseInt(thresholdInput, 10) || 80;
    const res = await onUpsertBudget({
      period,
      accountId: selectedAccountId || expenseAccounts[0]?.id || payableAccounts[0]?.id || '',
      limitCents,
      alertThresholdPct: threshold,
      costCenterId: selectedCostCenterId || undefined,
    });
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Failed to save budget.');
    }
  };

  const handleCopyPrev = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await onCopyFromPreviousMonth(period);
    if (!res.ok) {
      setErrorMsg(res.error ?? `Could not copy budgets from ${formatPeriodLabel(prevPeriod)}.`);
    } else {
      setStatusMsg(res.message ?? `Copied budgets from ${formatPeriodLabel(prevPeriod)}.`);
    }
  };

  const handleSaveInline = async (accountId: string, threshold: number, costCenterId?: string) => {
    const limitCents = parseMoneyToCents(editLimit);
    const res = await onUpsertBudget({
      period,
      accountId,
      limitCents,
      alertThresholdPct: threshold,
      costCenterId,
    });
    if (res.ok) {
      setEditingId(null);
    } else {
      setErrorMsg(res.error ?? 'Failed to update budget.');
    }
  };

  const handleCreateRecurringBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setRbFeedback(null);
    const amountCents = parseMoneyToCents(rbAmount);
    const dueDay = Number.parseInt(rbDueDay, 10) || 1;
    const res = await onAddRecurringBill({
      name: rbName,
      dueDay,
      amountCents,
      targetAccountId: rbTargetId || expenseAccounts[0]?.id || '',
      paymentAccountId: rbPaymentId || fundingAccounts[0]?.id || '',
      notes: rbNotes,
    });
    if (!res.ok) {
      setRbFeedback({ ok: false, text: res.error ?? 'Could not save recurring bill.' });
      return;
    }
    setRbName('');
    setRbAmount('');
    setRbNotes('');
    setRbFeedback({ ok: true, text: 'Recurring schedule saved.' });
  };

  const handleRecordBill = async (billId: string) => {
    setRbFeedback(null);
    const res = await onRecordRecurringBill(billId, period);
    if (!res.ok) {
      setRbFeedback({ ok: false, text: res.error ?? 'Could not record bill.' });
    } else {
      setRbFeedback({ ok: true, text: res.message ?? `Recorded for ${formatPeriodLabel(period)}.` });
    }
  };

  return (
    <div className="space-y-6">
      {/* Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Total Monthly Budget ({formatPeriodLabel(period)})</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1">
            {formatMoney(totals.totalLimit, currency)}
          </div>
        </div>
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Budgeted Spent &amp; Paid</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1">
            {formatMoney(totals.totalActual, currency)}
          </div>
        </div>
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Left in Budget</div>
          <div
            className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
              totals.remaining >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {formatMoney(totals.remaining, currency)} ({totals.pct}% used)
          </div>
        </div>
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Real-Time Cash Outflow</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-emerald-400 mt-1">
            {formatMoney(realTimeCashOutflowCents, currency)}
          </div>
          <div className="text-[11px] text-[#6E7681] mt-0.5">
            All cash &amp; bank money paid out
          </div>
        </div>
      </div>

      {/* Add / Update Budget Form */}
      <form
        onSubmit={handleSaveNew}
        className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 space-y-3"
      >
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <label htmlFor="budget-account" className="block text-xs text-[#8B949E] mb-1">
              Category or Monthly Payable (Credit Card / Loans)
            </label>
            <select
              id="budget-account"
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
            >
              <optgroup label="Expenses">
                {expenseAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.code} · {acc.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Monthly Payables (Credit Card, Loans, Bills)">
                {payableAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.code} · {acc.name} (Payable)
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          {activeCostCenters.length > 0 && (
            <div className="w-44">
              <label htmlFor="budget-cc" className="block text-xs text-[#8B949E] mb-1">
                Cost Center (Optional)
              </label>
              <select
                id="budget-cc"
                value={selectedCostCenterId}
                onChange={(e) => setSelectedCostCenterId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              >
                <option value="">All / Shared</option>
                {activeCostCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} · {cc.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="w-40">
            <label htmlFor="budget-limit" className="block text-xs text-[#8B949E] mb-1">
              Monthly Limit ({currency})
            </label>
            <input
              id="budget-limit"
              type="number"
              step="0.01"
              min="0"
              value={limitInput}
              onChange={(e) => setLimitInput(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="w-32">
            <label htmlFor="budget-alert" className="block text-xs text-[#8B949E] mb-1">
              Warn at (%)
            </label>
            <input
              id="budget-alert"
              type="number"
              min="10"
              max="100"
              value={thresholdInput}
              onChange={(e) => setThresholdInput(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Set Budget
          </button>

          <button
            type="button"
            onClick={handleCopyPrev}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded transition-colors whitespace-nowrap shrink-0"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy {formatPeriodLabel(prevPeriod)} Budgets
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1E2736] text-xs">
          <label className="inline-flex items-center gap-2 text-[#8B949E] cursor-pointer">
            <input
              type="checkbox"
              checked={cashOutflowOnly}
              onChange={(e) => onToggleCashOutflowOnly(e.target.checked)}
              className="rounded border-[#242E3F] bg-[#0A0E14] text-emerald-500"
            />
            Count cash/bank outflows only (skip unpaid credit card charges on expense budgets)
          </label>
          {costCenters.length > 0 && onCostCenterFilterChange ? (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#6E7681]">View Filter:</span>
              <select
                aria-label="Filter budgets by cost center"
                value={costCenterFilter}
                onChange={(e) => onCostCenterFilterChange(e.target.value)}
                className="px-2.5 py-1 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              >
                <option value="">All Cost Centers</option>
                <option value="__unassigned__">Unassigned Only</option>
                {costCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} · {cc.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <span className="text-[11px] text-[#6E7681]">
              Payable budgets track real-time payments made toward your credit card or loans
            </span>
          )}
        </div>
      </form>

      {errorMsg && (
        <div role="alert" className="px-4 py-2 text-xs text-red-300 bg-red-950/40 border border-red-900/60 rounded">
          {errorMsg}
        </div>
      )}

      {statusMsg && (
        <div role="status" className="px-4 py-2 text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-800/50 rounded">
          {statusMsg}
        </div>
      )}

      {/* Budgets Table */}
      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg overflow-hidden">
        {budgets.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#6E7681]">
            No budgets set for {formatPeriodLabel(period)} yet. Pick an expense or payable above, or copy last month&apos;s budgets.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2736] bg-[#0D1219] text-[11px] font-medium text-[#8B949E]">
                  <th className="py-3 px-4">Category / Payable</th>
                  <th className="py-3 px-4 text-right">Monthly Limit</th>
                  <th className="py-3 px-4 text-right">Spent / Paid</th>
                  <th className="py-3 px-4 text-right">Left / Over</th>
                  <th className="py-3 px-4 w-56">Progress</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2230] text-xs">
                {budgets.map((item) => {
                  const isEditing = editingId === item.budget.id;
                  const liveAcc = accountMap.get(item.budget.accountId);
                  const displayName = liveAcc?.name ?? item.budget.accountName;
                  const displayCode = liveAcc?.code ?? item.budget.accountCode;
                  const barColor =
                    item.status === 'exceeded'
                      ? 'bg-red-500'
                      : item.status === 'warning'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';
                  return (
                    <tr key={item.budget.id} className="hover:bg-[#161D29] transition-colors">
                      <td className="py-3 px-4">
                        <span className="font-mono text-emerald-400 mr-2">{displayCode}</span>
                        <span className="text-[#E6EDF3] font-medium">{displayName}</span>
                        {item.accountType === 'liability' && (
                          <span className="ml-2 text-[11px] font-mono text-sky-400">· Payable</span>
                        )}
                        {item.budget.costCenterId && costCenterMap.get(item.budget.costCenterId) && (
                          <span className="ml-2 text-[11px] font-mono text-amber-300">
                            · [{costCenterMap.get(item.budget.costCenterId)?.code}]
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#E6EDF3]">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              aria-label={`Edit budget limit for ${displayName}`}
                              type="number"
                              step="0.01"
                              min="0"
                              value={editLimit}
                              onChange={(e) => setEditLimit(e.target.value)}
                              className="w-24 px-2 py-1 text-xs text-right bg-[#0A0E14] border border-emerald-500 rounded text-[#E6EDF3]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                handleSaveInline(
                                  item.budget.accountId,
                                  item.budget.alertThresholdPct,
                                  item.budget.costCenterId,
                                )
                              }
                              className="px-2 py-1 text-[11px] bg-emerald-600 text-white rounded"
                            >
                              Save
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(item.budget.id);
                              setEditLimit((item.budget.limitCents / 100).toFixed(2));
                            }}
                            className="hover:text-emerald-400 underline decoration-dotted underline-offset-4"
                          >
                            {formatMoney(item.budget.limitCents, currency)}
                          </button>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#E6EDF3]">
                        {formatMoney(item.actualCents, currency)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums ${
                          item.remainingCents >= 0 ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {formatMoney(item.remainingCents, currency, true)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 bg-[#1B2331] rounded-full overflow-hidden">
                            <div
                              className={`h-full ${barColor}`}
                              style={{ width: `${Math.min(100, item.utilizationPct)}%` }}
                            />
                          </div>
                          <span
                            className={`font-mono tabular-nums w-12 text-right ${
                              item.status === 'exceeded'
                                ? 'text-red-400'
                                : item.status === 'warning'
                                ? 'text-amber-400'
                                : 'text-[#8B949E]'
                            }`}
                          >
                            {item.utilizationPct}%
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onDeleteBudget(item.budget.id)}
                          aria-label={`Delete budget for ${displayName}`}
                          className="p-1.5 text-[#6E7681] hover:text-red-400 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recurring Monthly Bills Section */}
      <section aria-label="Recurring Monthly Bills" className="space-y-4 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#E6EDF3] font-display flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-emerald-400" />
              Recurring Monthly Bills &amp; Payables
            </h2>
            <p className="text-xs text-[#8B949E] mt-0.5">
              Save repeating monthly items (rent, internet, utilities, credit card, loans) and record them in one click.
            </p>
          </div>
        </div>

        <form
          onSubmit={handleCreateRecurringBill}
          className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="lg:col-span-2">
              <label htmlFor="rb-name" className="block text-xs text-[#8B949E] mb-1">
                Bill / Schedule Name
              </label>
              <input
                id="rb-name"
                type="text"
                value={rbName}
                onChange={(e) => setRbName(e.target.value)}
                placeholder="e.g. Apartment Rent or PLDT Fiber"
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label htmlFor="rb-target" className="block text-xs text-[#8B949E] mb-1">
                Category / Payable
              </label>
              <select
                id="rb-target"
                value={rbTargetId}
                onChange={(e) => setRbTargetId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
              >
                <optgroup label="Expenses">
                  {expenseAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} · {acc.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Payables / Loans">
                  {payableAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} · {acc.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Income">
                  {revenueAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} · {acc.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div>
              <label htmlFor="rb-payment" className="block text-xs text-[#8B949E] mb-1">
                Paid From / Deposit To
              </label>
              <select
                id="rb-payment"
                value={rbPaymentId}
                onChange={(e) => setRbPaymentId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
              >
                {fundingAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.code} · {acc.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rb-amount" className="block text-xs text-[#8B949E] mb-1">
                Amount ({currency})
              </label>
              <input
                id="rb-amount"
                type="number"
                step="0.01"
                min="0.01"
                value={rbAmount}
                onChange={(e) => setRbAmount(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label htmlFor="rb-day" className="block text-xs text-[#8B949E] mb-1">
                Due Day (1–31)
              </label>
              <input
                id="rb-day"
                type="number"
                min="1"
                max="31"
                value={rbDueDay}
                onChange={(e) => setRbDueDay(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex-1 min-w-[220px]">
              <label htmlFor="rb-notes" className="block text-xs text-[#8B949E] mb-1">
                Notes / Account # (Optional)
              </label>
              <input
                id="rb-notes"
                type="text"
                value={rbNotes}
                onChange={(e) => setRbNotes(e.target.value)}
                placeholder="e.g. BPI auto-debit or landlord GCash"
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Save Recurring Bill
            </button>
          </div>
        </form>

        {rbFeedback && (
          <div
            role={rbFeedback.ok ? 'status' : 'alert'}
            className={`px-4 py-2 text-xs rounded border ${
              rbFeedback.ok
                ? 'text-emerald-300 bg-emerald-950/30 border-emerald-800/50'
                : 'text-red-300 bg-red-950/40 border-red-900/60'
            }`}
          >
            {rbFeedback.text}
          </div>
        )}

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg overflow-hidden">
          {recurringBills.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#6E7681]">
              No recurring monthly bills saved yet. Add rent, utilities, or monthly loan payments above.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2736] bg-[#0D1219] text-[11px] font-medium text-[#8B949E]">
                    <th className="py-3 px-4">Bill / Schedule</th>
                    <th className="py-3 px-4">Due Day</th>
                    <th className="py-3 px-4">Accounts</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">{formatPeriodLabel(period)} Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A2230] text-xs">
                  {recurringBills.map((bill) => {
                    const targetAcc = accountMap.get(bill.targetAccountId);
                    const payAcc = accountMap.get(bill.paymentAccountId);
                    const alreadyRecorded = bill.lastLoggedPeriod === period;
                    return (
                      <tr key={bill.id} className="hover:bg-[#161D29] transition-colors">
                        <td className="py-3 px-4">
                          <div className="text-[#E6EDF3] font-medium">{bill.name}</div>
                          {bill.notes && (
                            <div className="text-[11px] text-[#6E7681]">{bill.notes}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-[#8B949E]">
                          Day {bill.dueDay}
                        </td>
                        <td className="py-3 px-4 text-[#8B949E]">
                          <span>{targetAcc?.code ?? ''} {targetAcc?.name ?? 'Category'}</span>
                          <span className="text-[#6E7681]"> · via {payAcc?.name ?? 'Account'}</span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#E6EDF3]">
                          {formatMoney(bill.amountCents, currency)}
                        </td>
                        <td className="py-3 px-4 font-mono">
                          {alreadyRecorded ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Recorded
                            </span>
                          ) : (
                            <span className="text-amber-300">Due this month</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleRecordBill(bill.id)}
                              className="px-2.5 py-1 text-[11px] font-medium text-emerald-300 bg-emerald-950/40 hover:bg-emerald-900/50 border border-emerald-800/60 rounded whitespace-nowrap"
                            >
                              {alreadyRecorded ? 'Record Again' : `Record for ${formatPeriodLabel(period)}`}
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete recurring bill ${bill.name}`}
                              onClick={() => onDeleteRecurringBill(bill.id)}
                              className="p-1.5 text-[#6E7681] hover:text-red-400 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};

