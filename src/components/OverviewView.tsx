import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Plus,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { formatMoney, formatPeriodLabel, isPayableOverdue, isReceivableOverdue } from '../accounting/engine';
import { computeCashFlowForecast, detectUnusualSpending } from '../accounting/smartFeatures';
import type {
  Account,
  BalanceSheetReport,
  BudgetProgress,
  CashFlowReport,
  CurrencyCode,
  IncomeStatementReport,
  JournalEntry,
  MonthlyTrendPoint,
  PayableItem,
  ReceivableItem,
  ReconciliationItem,
  RecurringBill,
  TrialBalanceReport,
} from '../accounting/types';
import { CashFlowTrendChart, ExpenseAllocationChart } from './Charts';

export type WorkspaceTab =
  | 'overview'
  | 'ledger'
  | 'accounts'
  | 'assets'
  | 'receivables'
  | 'payables'
  | 'budgets'
  | 'reconciliation'
  | 'statements'
  | 'directory';

interface OverviewViewProps {
  period: string;
  currency: CurrencyCode;
  isPeriodClosed: boolean;
  accounts: Account[];
  pnl: IncomeStatementReport;
  balanceSheet: BalanceSheetReport;
  cashFlow: CashFlowReport;
  trialBalance: TrialBalanceReport;
  trends: MonthlyTrendPoint[];
  budgets: BudgetProgress[];
  realTimeCashOutflowCents: number;
  entries: JournalEntry[];
  reconciliationItems: ReconciliationItem[];
  receivables?: ReceivableItem[];
  payables?: PayableItem[];
  recurringBills?: RecurringBill[];
  onNavigate: (tab: WorkspaceTab, filterAccountId?: string) => void;
  onSelectPeriod: (period: string) => void;
  onOpenNewEntry: () => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  period,
  currency,
  isPeriodClosed,
  accounts,
  pnl,
  balanceSheet,
  cashFlow,
  trialBalance,
  trends,
  budgets,
  realTimeCashOutflowCents,
  entries,
  reconciliationItems,
  receivables = [],
  payables = [],
  recurringBills = [],
  onNavigate,
  onSelectPeriod,
  onOpenNewEntry,
}) => {
  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const periodEntries = entries.filter((e) => e.period === period);
  const draftCount = periodEntries.filter((e) => e.status === 'draft').length;
  const unmatchedCount = reconciliationItems.filter(
    (i) => i.period === period && i.matchStatus === 'unmatched',
  ).length;
  const overBudgetCount = budgets.filter((b) => b.status === 'exceeded').length;

  const todayIso = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  const unusualAlerts = useMemo(
    () => detectUnusualSpending({ accounts, entries, period }),
    [accounts, entries, period],
  );

  const forecast = useMemo(
    () =>
      computeCashFlowForecast({
        accounts,
        entries,
        receivables,
        payables,
        recurringBills,
        asOfDate: todayIso,
      }),
    [accounts, entries, receivables, payables, recurringBills, todayIso],
  );

  const [showUpcoming, setShowUpcoming] = useState(false);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefingError, setBriefingError] = useState<string | null>(null);
  const [briefing, setBriefing] = useState<{
    period: string;
    headline: string;
    highlights: string[];
    watchouts: string[];
    nextSteps: string[];
  } | null>(null);

  const activeBriefing = briefing?.period === period ? briefing : null;

  const handleGenerateBriefing = async () => {
    setBriefingLoading(true);
    setBriefingError(null);
    const overdueArItems = receivables.filter((r) => isReceivableOverdue(r, todayIso));
    const overdueApItems = payables.filter((p) => isPayableOverdue(p, todayIso));
    const overdueArTotal = overdueArItems.reduce(
      (s, r) => s + Math.max(0, (r.amountCents ?? 0) - (r.paidCents ?? 0)),
      0,
    );
    const overdueApTotal = overdueApItems.reduce(
      (s, p) => s + Math.max(0, (p.amountCents ?? 0) - (p.paidCents ?? 0)),
      0,
    );
    try {
      const resp = await fetch('/api/ai/monthly-briefing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodLabel: formatPeriodLabel(period),
          currency,
          totalCash: Number((cashFlow.endingCashCents / 100).toFixed(2)),
          moneyIn: Number((pnl.totalRevenueCents / 100).toFixed(2)),
          moneyOut: Number((pnl.totalExpenseCents / 100).toFixed(2)),
          netSavings: Number((pnl.netIncomeCents / 100).toFixed(2)),
          savingsRatePct: pnl.savingsRatePct,
          overdueReceivablesTotal: Number((overdueArTotal / 100).toFixed(2)),
          overdueReceivablesCount: overdueArItems.length,
          overduePayablesTotal: Number((overdueApTotal / 100).toFixed(2)),
          overduePayablesCount: overdueApItems.length,
          overBudgetCategories: budgets
            .filter((b) => b.status === 'exceeded')
            .map((b) => accountMap.get(b.budget.accountId)?.name ?? b.budget.accountName),
          topExpenses: [...pnl.expenseLines]
            .sort((a, b) => b.amountCents - a.amountCents)
            .slice(0, 6)
            .map((l) => ({ name: l.name, amount: Number((l.amountCents / 100).toFixed(2)) })),
          unusualSpikes: unusualAlerts.slice(0, 4).map((u) => ({
            name: u.accountName,
            current: Number((u.currentCents / 100).toFixed(2)),
            average: Number((u.averageCents / 100).toFixed(2)),
            ratio: u.ratio,
          })),
          forecast30DayCash: Number(((forecast.buckets[0]?.projectedCashCents ?? 0) / 100).toFixed(2)),
          forecast90DayCash: Number(((forecast.buckets[2]?.projectedCashCents ?? 0) / 100).toFixed(2)),
          draftCount,
          unmatchedBankCount: unmatchedCount,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setBriefingError(
          data.error || `Could not generate monthly briefing right now (HTTP ${resp.status}).`,
        );
        return;
      }
      setBriefing({
        period,
        headline: data.headline,
        highlights: Array.isArray(data.highlights) ? data.highlights : [],
        watchouts: Array.isArray(data.watchouts) ? data.watchouts : [],
        nextSteps: Array.isArray(data.nextSteps) ? data.nextSteps : [],
      });
    } catch {
      setBriefingError('Could not reach the server. Please try again.');
    } finally {
      setBriefingLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <section aria-label="Money summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Total Cash</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1.5">
            {formatMoney(cashFlow.endingCashCents, currency)}
          </div>
          <div className="text-xs text-[#6E7681] font-mono tabular-nums mt-1">
            Change {formatMoney(cashFlow.netCashChangeCents, currency, true)} · {formatPeriodLabel(period)}
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Money In</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-400 mt-1.5">
            {formatMoney(pnl.totalRevenueCents, currency)}
          </div>
          <div className="text-xs text-[#6E7681] font-mono tabular-nums mt-1">
            {pnl.revenueLines.length} income {pnl.revenueLines.length === 1 ? 'source' : 'sources'}
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Money Out</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1.5">
            {formatMoney(pnl.totalExpenseCents, currency)}
          </div>
          <div className="text-xs font-mono tabular-nums mt-1 space-y-0.5">
            {realTimeCashOutflowCents !== pnl.totalExpenseCents && (
              <div className="text-[#8B949E]">
                Cash paid: {formatMoney(realTimeCashOutflowCents, currency)}
              </div>
            )}
            {overBudgetCount > 0 ? (
              <div className="text-red-400">
                {overBudgetCount} {overBudgetCount === 1 ? 'category' : 'categories'} over budget
              </div>
            ) : (
              <div className="text-[#6E7681]">All budgets on track</div>
            )}
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Net Savings</div>
          <div
            className={`text-2xl font-semibold font-mono tabular-nums mt-1.5 ${
              pnl.netIncomeCents >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {formatMoney(pnl.netIncomeCents, currency, true)}
          </div>
          <div className="text-xs text-[#6E7681] font-mono tabular-nums mt-1">
            Saved {pnl.savingsRatePct}% · Net worth {formatMoney(balanceSheet.totalEquityCents, currency)}
          </div>
        </div>
      </section>

      {/* Book Check Bar */}
      <section
        aria-label="Month check status"
        className="bg-[#11161F] border border-[#1E2736] rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-4"
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          <div className="flex items-center gap-2">
            {trialBalance.isBalanced && balanceSheet.isBalanced ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            )}
            <span className="text-[#E6EDF3] font-medium">
              Books:{' '}
              <span className="font-mono tabular-nums text-emerald-400">
                {trialBalance.isBalanced
                  ? `Balanced (${formatMoney(0, currency)} diff)`
                  : 'Out of Balance'}
              </span>
            </span>
          </div>

          <span className="hidden sm:inline text-[#6E7681]" aria-hidden="true">|</span>

          <button
            type="button"
            onClick={() => onNavigate('ledger')}
            className="text-[#8B949E] hover:text-[#E6EDF3] transition-colors font-mono tabular-nums"
          >
            Drafts: <span className={draftCount > 0 ? 'text-amber-400' : 'text-[#E6EDF3]'}>{draftCount}</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('reconciliation')}
            className="text-[#8B949E] hover:text-[#E6EDF3] transition-colors font-mono tabular-nums"
          >
            Unmatched Bank Items:{' '}
            <span className={unmatchedCount > 0 ? 'text-amber-400' : 'text-emerald-400'}>
              {unmatchedCount}
            </span>
          </button>

          <span className="text-[#8B949E] font-mono">
            Month Status:{' '}
            <span className={isPeriodClosed ? 'text-emerald-400' : 'text-[#E6EDF3]'}>
              {isPeriodClosed ? 'Closed' : 'Open'}
            </span>
          </span>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('statements')}
          className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300 whitespace-nowrap shrink-0"
        >
          Open Reports
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </section>

      {/* Unusual Spending Alerts (#2) */}
      {unusualAlerts.length > 0 && (
        <section
          aria-label="Unusual spending alerts"
          className="bg-amber-950/25 border border-amber-800/60 rounded-lg p-4 space-y-2"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Unusual Spending Detected ({formatPeriodLabel(period)})
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {unusualAlerts.slice(0, 4).map((alert) => (
              <button
                key={alert.accountId}
                type="button"
                onClick={() => onNavigate('ledger', alert.accountId)}
                className="text-left px-3 py-2 rounded bg-[#0A0E14]/80 border border-amber-900/50 hover:border-amber-600/70 transition-colors flex items-center justify-between gap-2 text-xs"
              >
                <span className="text-[#E6EDF3] truncate">
                  <span className="font-mono text-[#6E7681] mr-1.5">{alert.accountCode}</span>
                  {alert.accountName}
                </span>
                <span className="font-mono tabular-nums text-amber-300 shrink-0">
                  {formatMoney(alert.currentCents, currency)} ({alert.ratio}× avg)
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Smart Cash-Flow Forecast (#3) & Plain-English Monthly Briefing (#8) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 bg-[#11161F] border border-[#1E2736] rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
                  Cash-Flow Forecast
                </h2>
                <p className="text-xs text-[#8B949E]">
                  Current cash + due receivables − payables − recurring bills
                </p>
              </div>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#8B949E]">
              Now: <span className="text-[#E6EDF3]">{formatMoney(forecast.currentCashCents, currency)}</span>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {forecast.buckets.map((b) => (
              <div
                key={b.horizonDays}
                className="bg-[#0A0E14] border border-[#1E2736] rounded-md p-3 space-y-1.5"
              >
                <div className="text-[11px] font-medium text-[#8B949E]">
                  Next {b.horizonDays} Days
                </div>
                <div
                  className={`text-lg font-semibold font-mono tabular-nums ${
                    b.projectedCashCents >= 0 ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {formatMoney(b.projectedCashCents, currency)}
                </div>
                <div className="space-y-0.5 text-[11px] font-mono tabular-nums text-[#6E7681]">
                  <div className="flex justify-between">
                    <span>In (AR)</span>
                    <span className="text-emerald-400/90">
                      +{formatMoney(b.inflowReceivablesCents, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Out (AP)</span>
                    <span className="text-[#C9D1D9]">
                      −{formatMoney(b.outflowPayablesCents, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Bills</span>
                    <span className="text-[#C9D1D9]">
                      −{formatMoney(b.outflowRecurringCents, currency)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {forecast.shortfallWarning && (
            <div className="px-3 py-2 text-xs text-red-300 bg-red-950/35 border border-red-900/60 rounded flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{forecast.shortfallWarning}</span>
            </div>
          )}

          {(forecast.undatedReceivablesCents > 0 || forecast.undatedPayablesCents > 0) && (
            <div className="text-[11px] text-[#6E7681] font-mono">
              Excluded (no due date):{' '}
              {forecast.undatedReceivablesCents > 0
                ? `${formatMoney(forecast.undatedReceivablesCents, currency)} owed to you`
                : ''}
              {forecast.undatedReceivablesCents > 0 && forecast.undatedPayablesCents > 0 ? ' · ' : ''}
              {forecast.undatedPayablesCents > 0
                ? `${formatMoney(forecast.undatedPayablesCents, currency)} you owe`
                : ''}
            </div>
          )}

          {forecast.upcomingItems.length > 0 && (
            <div className="pt-2 border-t border-[#1E2736]">
              <button
                type="button"
                onClick={() => setShowUpcoming((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs text-emerald-400 hover:text-emerald-300 font-medium"
              >
                {showUpcoming ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {showUpcoming ? 'Hide' : 'Show'} {forecast.upcomingItems.length} Upcoming Scheduled Item
                {forecast.upcomingItems.length === 1 ? '' : 's'}
              </button>
              {showUpcoming && (
                <div className="mt-2.5 divide-y divide-[#1A2230] max-h-48 overflow-y-auto text-xs font-mono">
                  {forecast.upcomingItems.slice(0, 12).map((item) => (
                    <div key={item.id} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="text-[#C9D1D9] truncate">
                        <span className={item.overdue ? 'text-red-400 mr-2' : 'text-[#6E7681] mr-2'}>
                          {item.dueDate}
                        </span>
                        {item.label}
                      </span>
                      <span
                        className={`tabular-nums shrink-0 ${
                          item.amountCents >= 0 ? 'text-emerald-400' : 'text-[#E6EDF3]'
                        }`}
                      >
                        {formatMoney(item.amountCents, currency, true)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="xl:col-span-5 bg-[#11161F] border border-[#1E2736] rounded-lg p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
                    Monthly Briefing
                  </h2>
                  <p className="text-xs text-[#8B949E]">
                    Plain-English summary for {formatPeriodLabel(period)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={briefingLoading}
                onClick={handleGenerateBriefing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Sparkles className="w-3 h-3" />
                {briefingLoading
                  ? 'Writing...'
                  : activeBriefing
                  ? 'Refresh'
                  : 'Generate Briefing'}
              </button>
            </div>

            {briefingError && (
              <div
                role="alert"
                className="px-3 py-2 text-xs text-amber-200 bg-amber-950/35 border border-amber-800/60 rounded"
              >
                {briefingError}
              </div>
            )}

            {activeBriefing ? (
              <div className="space-y-3 text-xs">
                <div className="text-[#E6EDF3] font-medium leading-relaxed">
                  {activeBriefing.headline}
                </div>
                {activeBriefing.highlights.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-emerald-400">Highlights</div>
                    <ul className="space-y-1 text-[#C9D1D9] list-disc list-inside">
                      {activeBriefing.highlights.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {activeBriefing.watchouts.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-amber-400">Watch Out</div>
                    <ul className="space-y-1 text-[#C9D1D9] list-disc list-inside">
                      {activeBriefing.watchouts.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {activeBriefing.nextSteps.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-[#8B949E]">Suggested Next Steps</div>
                    <ul className="space-y-1 text-[#C9D1D9] list-disc list-inside">
                      {activeBriefing.nextSteps.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : !briefingError ? (
              <div className="py-6 text-xs text-[#6E7681] leading-relaxed">
                Click <span className="text-[#C9D1D9]">Generate Briefing</span> for a short summary of your income, spending spikes, budgets, overdue balances, and 30/90-day cash outlook based only on your recorded books.
              </div>
            ) : null}
          </div>

          <div className="text-[11px] text-[#6E7681] border-t border-[#1E2736] pt-2.5">
            Read-only insight · never changes or posts entries automatically
          </div>
        </div>
      </section>

      {/* Interactive Charts Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7">
          <CashFlowTrendChart
            data={trends}
            currency={currency}
            activePeriod={period}
            onSelectPeriod={onSelectPeriod}
          />
        </div>
        <div className="xl:col-span-5">
          <ExpenseAllocationChart
            lines={pnl.expenseLines}
            totalExpenseCents={pnl.totalExpenseCents}
            currency={currency}
            onSelectAccount={(accId) => onNavigate('ledger', accId)}
          />
        </div>
      </div>

      {/* Bottom Split: Monthly Budgets + Recent Entries */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 bg-[#11161F] border border-[#1E2736] rounded-lg p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
                Monthly Budgets
              </h2>
              <p className="text-xs text-[#8B949E] mt-0.5">
                {formatPeriodLabel(period)} spending vs. limit
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('budgets')}
              className="text-xs text-emerald-400 hover:text-emerald-300 font-medium whitespace-nowrap shrink-0"
            >
              Set Budgets
            </button>
          </div>

          {budgets.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6E7681]">
              No budgets set for {formatPeriodLabel(period)} yet.
            </div>
          ) : (
            <div className="space-y-3.5">
              {budgets.map((item) => {
                const barWidth = Math.min(100, Math.max(0, item.utilizationPct));
                const barColor =
                  item.status === 'exceeded'
                    ? 'bg-red-500'
                    : item.status === 'warning'
                    ? 'bg-amber-500'
                    : 'bg-emerald-500';
                const statusLabel =
                  item.status === 'exceeded'
                    ? 'Over Budget'
                    : item.status === 'warning'
                    ? 'Near Limit'
                    : 'On Track';

                const liveAcc = accountMap.get(item.budget.accountId);
                const accCode = liveAcc?.code ?? item.budget.accountCode;
                const accName = liveAcc?.name ?? item.budget.accountName;

                return (
                  <div key={item.budget.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="text-[#E6EDF3] truncate">
                        <span className="font-mono text-[#6E7681] mr-1.5">{accCode}</span>
                        {accName}
                        {item.accountType === 'liability' && (
                          <span className="ml-1.5 text-[10px] font-mono text-amber-400">
                            · Payable
                          </span>
                        )}
                      </span>
                      <span className="font-mono tabular-nums text-[#8B949E] shrink-0">
                        {formatMoney(item.actualCents, currency)} / {formatMoney(item.budget.limitCents, currency)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-[#1B2331] rounded-full overflow-hidden">
                      <div className={`h-full ${barColor} transition-all`} style={{ width: `${barWidth}%` }} />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#6E7681]">
                      <span
                        className={
                          item.status === 'exceeded'
                            ? 'text-red-400'
                            : item.status === 'warning'
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }
                      >
                        {statusLabel} ({item.utilizationPct}%)
                      </span>
                      <span>
                        {item.remainingCents >= 0
                          ? `${formatMoney(item.remainingCents, currency)} left`
                          : `${formatMoney(Math.abs(item.remainingCents), currency)} over`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="xl:col-span-7 bg-[#11161F] border border-[#1E2736] rounded-lg p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
                Recent Entries
              </h2>
              <p className="text-xs text-[#8B949E] mt-0.5">
                Latest entries in {formatPeriodLabel(period)}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onOpenNewEntry}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#E6EDF3] hover:text-emerald-400 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Entry
              </button>
              <button
                type="button"
                onClick={() => onNavigate('ledger')}
                className="text-xs text-emerald-400 hover:text-emerald-300 font-medium whitespace-nowrap shrink-0"
              >
                See All
              </button>
            </div>
          </div>

          {periodEntries.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-xs text-[#6E7681]">
                No entries yet for {formatPeriodLabel(period)}. Start by adding your cash balance, income, or an expense.
              </p>
              <button
                type="button"
                onClick={onOpenNewEntry}
                className="px-3.5 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded"
              >
                Add First Entry
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                    <th className="py-2 pr-3">Entry</th>
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 pr-3">Note</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A2230] text-xs">
                  {periodEntries.slice(0, 6).map((entry) => (
                    <tr key={entry.id} className="hover:bg-[#161D29] transition-colors">
                      <td className="py-2.5 pr-3 font-mono text-[#8B949E] whitespace-nowrap">
                        {entry.entryNumber}
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-[#8B949E] whitespace-nowrap">
                        {entry.date}
                      </td>
                      <td className="py-2.5 pr-3 text-[#E6EDF3] max-w-[240px] truncate">
                        {entry.memo}
                      </td>
                      <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                        <span
                          className={
                            entry.status === 'posted'
                              ? entry.reconciled
                                ? 'text-emerald-400'
                                : 'text-[#8B949E]'
                              : entry.status === 'draft'
                              ? 'text-amber-400'
                              : 'text-red-400'
                          }
                        >
                          {entry.status === 'posted'
                            ? entry.reconciled
                              ? 'Matched'
                              : 'Posted'
                            : entry.status === 'draft'
                            ? 'Draft'
                            : 'Voided'}
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#E6EDF3] whitespace-nowrap">
                        {formatMoney(entry.totalCents, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
