import React from 'react';
import { ArrowUpRight, CheckCircle2, AlertTriangle, Plus } from 'lucide-react';
import { formatMoney, formatPeriodLabel } from '../accounting/engine';
import type {
  Account,
  BalanceSheetReport,
  BudgetProgress,
  CashFlowReport,
  CurrencyCode,
  IncomeStatementReport,
  JournalEntry,
  MonthlyTrendPoint,
  ReconciliationItem,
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
  onNavigate,
  onSelectPeriod,
  onOpenNewEntry,
}) => {
  const accountMap = React.useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const periodEntries = entries.filter((e) => e.period === period);
  const draftCount = periodEntries.filter((e) => e.status === 'draft').length;
  const unmatchedCount = reconciliationItems.filter(
    (i) => i.period === period && i.matchStatus === 'unmatched',
  ).length;
  const overBudgetCount = budgets.filter((b) => b.status === 'exceeded').length;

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
