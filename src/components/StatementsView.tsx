import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileCode2, Lock, Printer } from 'lucide-react';
import {
  computeAgingReport,
  computeBalanceSheet,
  computeCashFlowStatement,
  computeIncomeComparison,
  computeIncomeStatement,
  computeTrialBalance,
  formatMoney,
  formatPeriodLabel,
  getPeriodBounds,
  getYtdBounds,
  shiftPeriod,
} from '../accounting/engine';
import type {
  Account,
  AgingSummary,
  BalanceSheetReport,
  CashFlowReport,
  CostCenter,
  CurrencyCode,
  IncomeStatementReport,
  JournalEntry,
  PayableItem,
  ReceivableItem,
  TrialBalanceReport,
} from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';
import {
  buildStatementReportSpec,
  downloadCsvReport,
  downloadHtmlStatementReport,
  downloadJsonReport,
  printHtmlStatementReport,
  type StatementTab,
} from '../utils/exportReports';

type RangeMode = 'monthly' | 'ytd' | 'custom';

interface StatementsViewProps {
  period: string;
  currency: CurrencyCode;
  isPeriodClosed: boolean;
  accounts: Account[];
  entries: JournalEntry[];
  costCenters?: CostCenter[];
  receivables?: ReceivableItem[];
  payables?: PayableItem[];
  pnl: IncomeStatementReport;
  balanceSheet: BalanceSheetReport;
  trialBalance: TrialBalanceReport;
  cashFlow: CashFlowReport;
  onClosePeriod: (period: string) => Promise<StoreActionResult>;
  onRecordExport: (reportName: string, format: string, period: string) => Promise<void>;
}

const BUCKET_LABELS: Record<string, string> = {
  current: 'Current',
  days_1_30: '1–30 days',
  days_31_60: '31–60 days',
  days_61_90: '61–90 days',
  days_90_plus: '90+ days',
};

function shiftIsoDate(dateStr: string, daysDelta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + daysDelta);
  return dt.toISOString().slice(0, 10);
}

function diffDaysInclusive(startDate: string, endDate: string): number {
  const s = new Date(`${startDate}T00:00:00Z`).getTime();
  const e = new Date(`${endDate}T00:00:00Z`).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 30;
  return Math.round((e - s) / 86400000) + 1;
}

export const StatementsView: React.FC<StatementsViewProps> = ({
  period,
  currency,
  isPeriodClosed,
  accounts,
  entries,
  costCenters = [],
  receivables = [],
  payables = [],
  pnl: basePnl,
  balanceSheet: baseBalanceSheet,
  trialBalance: baseTrialBalance,
  cashFlow: baseCashFlow,
  onClosePeriod,
  onRecordExport,
}) => {
  const [activeTab, setActiveTab] = useState<StatementTab>('pnl');
  const [rangeMode, setRangeMode] = useState<RangeMode>('monthly');
  const [customStart, setCustomStart] = useState(() => getPeriodBounds(period).startDate);
  const [customEnd, setCustomEnd] = useState(() => getPeriodBounds(period).endDate);
  const [costCenterFilter, setCostCenterFilter] = useState('');
  const [comparePrev, setComparePrev] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const todayIso = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  const costCenterLabel = useMemo(() => {
    if (!costCenterFilter) return '';
    if (costCenterFilter === '__unassigned__') return 'Unassigned';
    const found = costCenters.find((c) => c.id === costCenterFilter);
    return found ? `${found.code} · ${found.name}` : '';
  }, [costCenterFilter, costCenters]);

  const activeBounds = useMemo(() => {
    if (rangeMode === 'ytd') {
      const b = getYtdBounds(period);
      return { ...b, label: `YTD ${b.startDate} to ${b.endDate}` };
    }
    if (rangeMode === 'custom') {
      const s = customStart || getPeriodBounds(period).startDate;
      const e = customEnd || getPeriodBounds(period).endDate;
      const start = s <= e ? s : e;
      const end = s <= e ? e : s;
      return { startDate: start, endDate: end, label: `${start} to ${end}` };
    }
    const b = getPeriodBounds(period);
    return { ...b, label: formatPeriodLabel(period) };
  }, [rangeMode, period, customStart, customEnd]);

  const isFiltered = rangeMode !== 'monthly' || Boolean(costCenterFilter);

  const pnl = useMemo(() => {
    if (!isFiltered) return basePnl;
    return computeIncomeStatement(accounts, entries, period, {
      startDate: activeBounds.startDate,
      endDate: activeBounds.endDate,
      label: activeBounds.label,
      costCenterId: costCenterFilter || undefined,
    });
  }, [isFiltered, basePnl, accounts, entries, period, activeBounds, costCenterFilter]);

  const cashFlow = useMemo(() => {
    if (!isFiltered) return baseCashFlow;
    return computeCashFlowStatement(accounts, entries, period, {
      startDate: activeBounds.startDate,
      endDate: activeBounds.endDate,
      label: activeBounds.label,
      costCenterId: costCenterFilter || undefined,
    });
  }, [isFiltered, baseCashFlow, accounts, entries, period, activeBounds, costCenterFilter]);

  const balanceSheet = useMemo(() => {
    if (rangeMode === 'monthly') return baseBalanceSheet;
    return computeBalanceSheet(accounts, entries, period, {
      upToDate: activeBounds.endDate,
    });
  }, [rangeMode, baseBalanceSheet, accounts, entries, period, activeBounds]);

  const trialBalance = useMemo(() => {
    if (rangeMode === 'monthly') return baseTrialBalance;
    return computeTrialBalance(accounts, entries, {
      upToDate: activeBounds.endDate,
    });
  }, [rangeMode, baseTrialBalance, accounts, entries, activeBounds]);

  const comparison = useMemo(() => {
    if (!comparePrev || activeTab !== 'pnl') return null;
    if (rangeMode === 'monthly') {
      const prevPeriod = shiftPeriod(period, -1);
      const prevBounds = getPeriodBounds(prevPeriod);
      const prevPnl = computeIncomeStatement(accounts, entries, prevPeriod, {
        startDate: prevBounds.startDate,
        endDate: prevBounds.endDate,
        label: formatPeriodLabel(prevPeriod),
        costCenterId: costCenterFilter || undefined,
      });
      return computeIncomeComparison(pnl, prevPnl);
    }
    if (rangeMode === 'ytd') {
      const prevYear = String((Number(period.slice(0, 4)) || 2026) - 1);
      const prevStart = `${prevYear}-01-01`;
      const prevEnd = `${prevYear}${activeBounds.endDate.slice(4)}`;
      const prevPnl = computeIncomeStatement(accounts, entries, period, {
        startDate: prevStart,
        endDate: prevEnd,
        label: `YTD ${prevStart} to ${prevEnd}`,
        costCenterId: costCenterFilter || undefined,
      });
      return computeIncomeComparison(pnl, prevPnl);
    }
    const days = diffDaysInclusive(activeBounds.startDate, activeBounds.endDate);
    const prevEnd = shiftIsoDate(activeBounds.startDate, -1);
    const prevStart = shiftIsoDate(prevEnd, -(days - 1));
    const prevPnl = computeIncomeStatement(accounts, entries, period, {
      startDate: prevStart,
      endDate: prevEnd,
      label: `${prevStart} to ${prevEnd}`,
      costCenterId: costCenterFilter || undefined,
    });
    return computeIncomeComparison(pnl, prevPnl);
  }, [comparePrev, activeTab, rangeMode, period, activeBounds, accounts, entries, costCenterFilter, pnl]);

  const aging = useMemo(
    () => computeAgingReport(receivables, payables, todayIso),
    [receivables, payables, todayIso],
  );

  const handleClosePeriod = async () => {
    const res = await onClosePeriod(period);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error ?? 'Could not close month.' });
    } else {
      setFeedback({
        ok: true,
        text: `Closed ${period} and moved net profit/loss to Saved Earnings (3020).`,
      });
    }
  };

  const fmtPct = (pct: number | null) =>
    pct === null ? '—' : `${pct > 0 ? '+' : ''}${pct}%`;

  const handleExportCsv = async () => {
    if (activeTab === 'aging') {
      downloadCsvReport(
        `GitBooks_AgingReport_${aging.asOfDate}.csv`,
        ['Type', 'Party', 'Description', 'Issue Date', 'Due Date', 'Days Overdue', 'Bucket', 'Balance'],
        [
          ...aging.receivables.rows.map((r) => [
            'Receivable (Owed to You)',
            r.partyName,
            r.description,
            r.issueDate,
            r.dueDate,
            r.daysOverdue,
            BUCKET_LABELS[r.bucket] ?? r.bucket,
            (r.remainingCents / 100).toFixed(2),
          ]),
          ...aging.payables.rows.map((r) => [
            'Payable (You Owe)',
            r.partyName,
            r.description,
            r.issueDate,
            r.dueDate,
            r.daysOverdue,
            BUCKET_LABELS[r.bucket] ?? r.bucket,
            (r.remainingCents / 100).toFixed(2),
          ]),
        ],
      );
      await onRecordExport('Aging Report', 'CSV', period);
      return;
    }

    if (activeTab === 'pnl') {
      if (comparison) {
        downloadCsvReport(
          `GitBooks_IncomeStatement_Compare_${period}.csv`,
          ['Section', 'Code', 'Account', 'Current', 'Previous', 'Change', 'Change %'],
          [
            ...comparison.revenueLines.map((l) => [
              'Income',
              l.code,
              l.name,
              (l.currentCents / 100).toFixed(2),
              (l.previousCents / 100).toFixed(2),
              (l.deltaCents / 100).toFixed(2),
              fmtPct(l.deltaPct),
            ]),
            ...comparison.expenseLines.map((l) => [
              'Expense',
              l.code,
              l.name,
              (l.currentCents / 100).toFixed(2),
              (l.previousCents / 100).toFixed(2),
              (l.deltaCents / 100).toFixed(2),
              fmtPct(l.deltaPct),
            ]),
            [
              'Summary',
              '',
              'Net Profit / Loss',
              (comparison.netIncomeCurrentCents / 100).toFixed(2),
              (comparison.netIncomePreviousCents / 100).toFixed(2),
              (comparison.netIncomeDeltaCents / 100).toFixed(2),
              fmtPct(comparison.netIncomeDeltaPct),
            ],
          ],
        );
      } else {
        downloadCsvReport(
          `GitBooks_IncomeStatement_${period}.csv`,
          ['Section', 'Code', 'Account', 'Amount'],
          [
            ...pnl.revenueLines.map((l) => ['Revenue', l.code, l.name, (l.amountCents / 100).toFixed(2)]),
            ['Revenue', '', 'Total Revenue', (pnl.totalRevenueCents / 100).toFixed(2)],
            ...pnl.expenseLines.map((l) => ['Expense', l.code, l.name, (l.amountCents / 100).toFixed(2)]),
            ['Expense', '', 'Total Expenses', (pnl.totalExpenseCents / 100).toFixed(2)],
            ['Summary', '', 'Net Income', (pnl.netIncomeCents / 100).toFixed(2)],
          ],
        );
      }
      await onRecordExport('Income Statement', 'CSV', period);
    } else if (activeTab === 'balance_sheet') {
      downloadCsvReport(
        `GitBooks_BalanceSheet_${period}.csv`,
        ['Section', 'Code', 'Account', 'Balance'],
        [
          ...balanceSheet.assetLines.map((l) => ['Assets', l.code, l.name, (l.amountCents / 100).toFixed(2)]),
          ['Assets', '', 'Total Assets', (balanceSheet.totalAssetsCents / 100).toFixed(2)],
          ...balanceSheet.liabilityLines.map((l) => ['Liabilities', l.code, l.name, (l.amountCents / 100).toFixed(2)]),
          ['Liabilities', '', 'Total Liabilities', (balanceSheet.totalLiabilitiesCents / 100).toFixed(2)],
          ...balanceSheet.equityLines.map((l) => ['Equity', l.code, l.name, (l.amountCents / 100).toFixed(2)]),
          ['Equity', '', 'Current Period Net Income', (balanceSheet.currentNetIncomeCents / 100).toFixed(2)],
          ['Equity', '', 'Total Equity', (balanceSheet.totalEquityCents / 100).toFixed(2)],
        ],
      );
      await onRecordExport('Balance Sheet', 'CSV', period);
    } else if (activeTab === 'trial_balance') {
      downloadCsvReport(
        `GitBooks_TrialBalance_${period}.csv`,
        ['Code', 'Account', 'Type', 'Debit Balance', 'Credit Balance'],
        [
          ...trialBalance.rows.map((r) => [
            r.code,
            r.name,
            r.type,
            (r.debitBalanceCents / 100).toFixed(2),
            (r.creditBalanceCents / 100).toFixed(2),
          ]),
          [
            '',
            'TOTALS',
            '',
            (trialBalance.totalDebitsCents / 100).toFixed(2),
            (trialBalance.totalCreditsCents / 100).toFixed(2),
          ],
        ],
      );
      await onRecordExport('Trial Balance', 'CSV', period);
    } else {
      downloadCsvReport(
        `GitBooks_CashFlow_${period}.csv`,
        ['Cash Flow Category', 'Amount'],
        [
          ['Operating Activities', (cashFlow.operatingCents / 100).toFixed(2)],
          ['Investing Activities', (cashFlow.investingCents / 100).toFixed(2)],
          ['Financing Activities', (cashFlow.financingCents / 100).toFixed(2)],
          ['Net Cash Change', (cashFlow.netCashChangeCents / 100).toFixed(2)],
          ['Beginning Cash Balance', (cashFlow.beginningCashCents / 100).toFixed(2)],
          ['Ending Cash Balance', (cashFlow.endingCashCents / 100).toFixed(2)],
        ],
      );
      await onRecordExport('Cash Flow Statement', 'CSV', period);
    }
  };

  const handleExportJson = async () => {
    downloadJsonReport(`GitBooks_Statements_${period}.json`, {
      period,
      rangeLabel: activeBounds.label,
      costCenterFilter: costCenterLabel || 'All',
      currency,
      isPeriodClosed,
      incomeStatement: pnl,
      comparison,
      balanceSheet,
      trialBalance,
      cashFlow,
      aging,
    });
    await onRecordExport('Financial Statements Package', 'JSON', period);
  };

  const getSpec = () =>
    buildStatementReportSpec({
      tab: activeTab,
      period,
      rangeLabel: activeBounds.label,
      costCenterLabel,
      currency,
      isPeriodClosed,
      pnl,
      balanceSheet,
      trialBalance,
      cashFlow,
      aging,
      comparison,
    });

  const handleExportHtml = async () => {
    const spec = getSpec();
    downloadHtmlStatementReport(spec.filename, spec.title, spec.subtitle, spec.sections);
    await onRecordExport(spec.recordName, 'HTML', period);
  };

  const handlePrintPdf = async () => {
    const spec = getSpec();
    printHtmlStatementReport(spec.title, spec.subtitle, spec.sections);
    await onRecordExport(spec.recordName, 'PDF', period);
  };

  const renderAgingSection = (title: string, summary: AgingSummary, accentClass: string) => (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-[#E6EDF3] font-display">{title}</h3>
        <span className={`text-xs font-mono tabular-nums font-medium ${accentClass}`}>
          Total Open: {formatMoney(summary.totalCents, currency)}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[
          { label: 'Current', value: summary.currentCents },
          { label: '1–30 days', value: summary.days1To30Cents },
          { label: '31–60 days', value: summary.days31To60Cents },
          { label: '61–90 days', value: summary.days61To90Cents },
          { label: '90+ days', value: summary.days90PlusCents },
        ].map((b) => (
          <div key={b.label} className="bg-[#0A0E14] border border-[#1E2736] rounded p-3">
            <div className="text-[11px] text-[#8B949E]">{b.label}</div>
            <div
              className={`text-sm font-semibold font-mono tabular-nums mt-1 ${
                b.label === '90+ days' && b.value > 0
                  ? 'text-red-400'
                  : b.value > 0 && b.label !== 'Current'
                  ? 'text-amber-400'
                  : 'text-[#E6EDF3]'
              }`}
            >
              {formatMoney(b.value, currency)}
            </div>
          </div>
        ))}
      </div>

      {summary.rows.length === 0 ? (
        <div className="py-5 text-center text-xs text-[#6E7681] border border-[#1E2736] rounded bg-[#0A0E14]">
          No open overdue or unpaid items.
        </div>
      ) : (
        <div className="overflow-x-auto border border-[#1E2736] rounded">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1E2736] bg-[#0D1219] text-[11px] text-[#8B949E]">
                <th className="py-2 px-3">Name</th>
                <th className="py-2 px-3">Description</th>
                <th className="py-2 px-3">Due / Date</th>
                <th className="py-2 px-3">Bucket</th>
                <th className="py-2 px-3 text-right">Days Overdue</th>
                <th className="py-2 px-3 text-right">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2230]">
              {summary.rows.map((r) => (
                <tr key={r.id} className="hover:bg-[#151C28]">
                  <td className="py-2 px-3 text-[#E6EDF3] font-medium">{r.partyName}</td>
                  <td className="py-2 px-3 text-[#8B949E]">{r.description}</td>
                  <td className="py-2 px-3 font-mono text-[#8B949E] whitespace-nowrap">
                    {r.dueDate || r.issueDate}
                  </td>
                  <td className="py-2 px-3 font-mono text-[11px] whitespace-nowrap">
                    <span
                      className={
                        r.bucket === 'days_90_plus'
                          ? 'text-red-400'
                          : r.bucket !== 'current'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }
                    >
                      {BUCKET_LABELS[r.bucket] ?? r.bucket}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#8B949E]">
                    {r.daysOverdue}
                  </td>
                  <td className={`py-2 px-3 text-right font-mono tabular-nums font-medium ${accentClass}`}>
                    {formatMoney(r.remainingCents, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'pnl', label: 'Income & Expenses' },
                { id: 'balance_sheet', label: 'Balance Sheet' },
                { id: 'trial_balance', label: 'Trial Balance' },
                { id: 'cash_flow', label: 'Cash Flow' },
                { id: 'aging', label: 'Aging (AR & AP)' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === tab.id
                    ? 'bg-[#18202C] text-emerald-400 border border-[#2B374B]'
                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download CSV
            </button>
            <button
              type="button"
              onClick={handleExportHtml}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Report
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save as PDF
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              title="Download reports in JSON data format"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#8B949E] hover:text-[#E6EDF3] border border-[#242E3F] rounded whitespace-nowrap shrink-0"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              JSON
            </button>

            {!isPeriodClosed ? (
              <button
                type="button"
                onClick={handleClosePeriod}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded whitespace-nowrap shrink-0"
              >
                <Lock className="w-3.5 h-3.5" />
                Close Month ({period})
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-mono text-emerald-400 bg-emerald-950/30 border border-emerald-900/50 rounded whitespace-nowrap shrink-0">
                <Lock className="w-3.5 h-3.5" />
                Month Closed
              </span>
            )}
          </div>
        </div>

        {/* Date Range, Cost Center & Comparison Controls */}
        {activeTab !== 'aging' && (
          <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[#1E2736] text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-[#8B949E]">Range:</span>
              <select
                aria-label="Report date range"
                value={rangeMode}
                onChange={(e) => setRangeMode(e.target.value as RangeMode)}
                className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              >
                <option value="monthly">Monthly ({formatPeriodLabel(period)})</option>
                <option value="ytd">Year-to-Date</option>
                <option value="custom">Custom Range</option>
              </select>
            </div>

            {rangeMode === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  aria-label="Report start date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
                <span className="text-[#6E7681]">to</span>
                <input
                  type="date"
                  aria-label="Report end date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>
            )}

            {costCenters.length > 0 && (activeTab === 'pnl' || activeTab === 'cash_flow') && (
              <div className="flex items-center gap-1.5">
                <span className="text-[#8B949E]">Cost Center:</span>
                <select
                  aria-label="Filter report by cost center"
                  value={costCenterFilter}
                  onChange={(e) => setCostCenterFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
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
            )}

            {activeTab === 'pnl' && (
              <label className="inline-flex items-center gap-2 text-[#E6EDF3] cursor-pointer ml-auto">
                <input
                  type="checkbox"
                  checked={comparePrev}
                  onChange={(e) => setComparePrev(e.target.checked)}
                  className="rounded border-[#242E3F] bg-[#0A0E14] text-emerald-500"
                />
                <span>Compare Previous Period</span>
              </label>
            )}
          </div>
        )}
      </div>

      {/* Equation Verification Banner */}
      {activeTab !== 'aging' && (
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2
              className={`w-4 h-4 ${
                balanceSheet.isBalanced && trialBalance.isBalanced ? 'text-emerald-400' : 'text-red-400'
              }`}
            />
            <span className="text-[#E6EDF3] font-medium">
              Balance Check:{' '}
              <span className="font-mono tabular-nums text-emerald-400">
                Assets ({formatMoney(balanceSheet.totalAssetsCents, currency)}) = Liabilities (
                {formatMoney(balanceSheet.totalLiabilitiesCents, currency)}) + Equity (
                {formatMoney(balanceSheet.totalEquityCents, currency)})
              </span>
            </span>
          </div>
          <span className="font-mono tabular-nums text-[#8B949E]">
            Difference: {formatMoney(balanceSheet.varianceCents, currency)}
          </span>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.ok ? 'status' : 'alert'}
          className={`px-4 py-2.5 text-xs rounded border ${
            feedback.ok
              ? 'text-emerald-300 bg-emerald-950/30 border-emerald-800/50'
              : 'text-red-300 bg-red-950/40 border-red-900/60'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Statement Body */}
      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-6">
        {activeTab === 'pnl' && (
          <div className="space-y-6">
            <div className="flex items-baseline justify-between border-b border-[#1E2736] pb-3">
              <div>
                <h2 className="text-base font-semibold text-[#E6EDF3] font-display">
                  Income &amp; Expenses
                </h2>
                <p className="text-xs text-[#8B949E]">
                  {activeBounds.label}
                  {costCenterLabel ? ` · Cost Center: ${costCenterLabel}` : ''}
                  {comparison ? ` · vs. ${comparison.previousLabel}` : ''}
                </p>
              </div>
              <span className="text-xs font-mono text-[#6E7681]">Currency: {currency}</span>
            </div>

            {comparison ? (
              <div className="space-y-5 overflow-x-auto">
                <div>
                  <h3 className="text-xs font-semibold text-[#8B949E] mb-2">Income</h3>
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#1E2736] text-[#8B949E]">
                        <th className="py-2 pr-3">Account</th>
                        <th className="py-2 px-3 text-right">Current</th>
                        <th className="py-2 px-3 text-right">Previous</th>
                        <th className="py-2 px-3 text-right">Change</th>
                        <th className="py-2 pl-3 text-right">%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2230] font-mono tabular-nums">
                      {comparison.revenueLines.map((l) => (
                        <tr key={l.accountId}>
                          <td className="py-2 pr-3 font-sans text-[#E6EDF3]">
                            <span className="font-mono text-[#6E7681] mr-2">{l.code}</span>
                            {l.name}
                          </td>
                          <td className="py-2 px-3 text-right text-emerald-400">
                            {formatMoney(l.currentCents, currency)}
                          </td>
                          <td className="py-2 px-3 text-right text-[#8B949E]">
                            {formatMoney(l.previousCents, currency)}
                          </td>
                          <td className={`py-2 px-3 text-right ${l.deltaCents >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                            {formatMoney(l.deltaCents, currency, true)}
                          </td>
                          <td className="py-2 pl-3 text-right text-[#8B949E]">{fmtPct(l.deltaPct)}</td>
                        </tr>
                      ))}
                      <tr className="bg-[#0D1219] font-semibold">
                        <td className="py-2.5 pr-3 font-sans text-[#E6EDF3]">Total Income</td>
                        <td className="py-2.5 px-3 text-right text-emerald-400">
                          {formatMoney(comparison.totalRevenueCurrentCents, currency)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#8B949E]">
                          {formatMoney(comparison.totalRevenuePreviousCents, currency)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-emerald-400">
                          {formatMoney(comparison.totalRevenueCurrentCents - comparison.totalRevenuePreviousCents, currency, true)}
                        </td>
                        <td className="py-2.5 pl-3 text-right text-[#8B949E]">—</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-[#8B949E] mb-2">Expenses</h3>
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#1E2736] text-[#8B949E]">
                        <th className="py-2 pr-3">Account</th>
                        <th className="py-2 px-3 text-right">Current</th>
                        <th className="py-2 px-3 text-right">Previous</th>
                        <th className="py-2 px-3 text-right">Change</th>
                        <th className="py-2 pl-3 text-right">%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2230] font-mono tabular-nums">
                      {comparison.expenseLines.map((l) => (
                        <tr key={l.accountId}>
                          <td className="py-2 pr-3 font-sans text-[#E6EDF3]">
                            <span className="font-mono text-[#6E7681] mr-2">{l.code}</span>
                            {l.name}
                          </td>
                          <td className="py-2 px-3 text-right text-[#E6EDF3]">
                            {formatMoney(l.currentCents, currency)}
                          </td>
                          <td className="py-2 px-3 text-right text-[#8B949E]">
                            {formatMoney(l.previousCents, currency)}
                          </td>
                          <td className={`py-2 px-3 text-right ${l.deltaCents <= 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                            {formatMoney(l.deltaCents, currency, true)}
                          </td>
                          <td className="py-2 pl-3 text-right text-[#8B949E]">{fmtPct(l.deltaPct)}</td>
                        </tr>
                      ))}
                      <tr className="bg-[#0D1219] font-semibold">
                        <td className="py-2.5 pr-3 font-sans text-[#E6EDF3]">Total Expenses</td>
                        <td className="py-2.5 px-3 text-right text-[#E6EDF3]">
                          {formatMoney(comparison.totalExpenseCurrentCents, currency)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#8B949E]">
                          {formatMoney(comparison.totalExpensePreviousCents, currency)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#E6EDF3]">
                          {formatMoney(comparison.totalExpenseCurrentCents - comparison.totalExpensePreviousCents, currency, true)}
                        </td>
                        <td className="py-2.5 pl-3 text-right text-[#8B949E]">—</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t-2 border-[#242E3F] text-sm font-semibold">
                  <span className="text-[#E6EDF3] font-display">Net Profit / Loss</span>
                  <div className="flex items-center gap-4 font-mono tabular-nums text-xs">
                    <span className="text-[#8B949E]">
                      Prev: {formatMoney(comparison.netIncomePreviousCents, currency, true)}
                    </span>
                    <span className={comparison.netIncomeCurrentCents >= 0 ? 'text-emerald-400 text-sm' : 'text-red-400 text-sm'}>
                      {formatMoney(comparison.netIncomeCurrentCents, currency, true)}
                    </span>
                    <span className={comparison.netIncomeDeltaCents >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                      ({formatMoney(comparison.netIncomeDeltaCents, currency, true)} · {fmtPct(comparison.netIncomeDeltaPct)})
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div>
                  <h3 className="text-xs font-semibold text-[#8B949E] mb-2">Income</h3>
                  <div className="divide-y divide-[#1A2230] border-t border-b border-[#1E2736]">
                    {pnl.revenueLines.map((line) => (
                      <div key={line.accountId} className="py-2.5 flex items-center justify-between text-xs">
                        <span className="text-[#E6EDF3]">
                          <span className="font-mono text-[#6E7681] mr-2">{line.code}</span>
                          {line.name}
                        </span>
                        <span className="font-mono tabular-nums text-emerald-400">
                          {formatMoney(line.amountCents, currency)}
                        </span>
                      </div>
                    ))}
                    <div className="py-2.5 flex items-center justify-between text-xs font-semibold bg-[#0D1219] px-2">
                      <span className="text-[#E6EDF3]">Total Income</span>
                      <span className="font-mono tabular-nums text-emerald-400">
                        {formatMoney(pnl.totalRevenueCents, currency)}
                      </span>
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-[#8B949E] mb-2">Expenses</h3>
                  <div className="divide-y divide-[#1A2230] border-t border-b border-[#1E2736]">
                    {pnl.expenseLines.map((line) => (
                      <div key={line.accountId} className="py-2.5 flex items-center justify-between text-xs">
                        <span className="text-[#E6EDF3]">
                          <span className="font-mono text-[#6E7681] mr-2">{line.code}</span>
                          {line.name}
                        </span>
                        <span className="font-mono tabular-nums text-[#E6EDF3]">
                          {formatMoney(line.amountCents, currency)}
                        </span>
                      </div>
                    ))}
                    <div className="py-2.5 flex items-center justify-between text-xs font-semibold bg-[#0D1219] px-2">
                      <span className="text-[#E6EDF3]">Total Expenses</span>
                      <span className="font-mono tabular-nums text-[#E6EDF3]">
                        {formatMoney(pnl.totalExpenseCents, currency)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t-2 border-[#242E3F] text-sm font-semibold">
                  <span className="text-[#E6EDF3] font-display">Net Profit / Loss</span>
                  <span
                    className={`font-mono tabular-nums ${
                      pnl.netIncomeCents >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {formatMoney(pnl.netIncomeCents, currency, true)}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'balance_sheet' && (
          <div className="space-y-6">
            <div className="flex items-baseline justify-between border-b border-[#1E2736] pb-3">
              <div>
                <h2 className="text-base font-semibold text-[#E6EDF3] font-display">Balance Sheet</h2>
                <p className="text-xs text-[#8B949E]">Totals up to {activeBounds.endDate}</p>
              </div>
              <span className="text-xs font-mono text-emerald-400">
                {balanceSheet.isBalanced ? `Balanced (${formatMoney(0, currency)})` : 'Out of Balance'}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div>
                <h3 className="text-xs font-semibold text-[#8B949E] mb-2">Assets (What You Own)</h3>
                <div className="divide-y divide-[#1A2230] border-t border-b border-[#1E2736]">
                  {balanceSheet.assetLines.map((line) => (
                    <div key={line.accountId} className="py-2.5 flex items-center justify-between text-xs">
                      <span className="text-[#E6EDF3]">
                        <span className="font-mono text-[#6E7681] mr-2">{line.code}</span>
                        {line.name}
                      </span>
                      <span className="font-mono tabular-nums text-[#E6EDF3]">
                        {formatMoney(line.amountCents, currency)}
                      </span>
                    </div>
                  ))}
                  <div className="py-2.5 flex items-center justify-between text-xs font-semibold bg-[#0D1219] px-2">
                    <span className="text-[#E6EDF3]">Total Assets</span>
                    <span className="font-mono tabular-nums text-emerald-400">
                      {formatMoney(balanceSheet.totalAssetsCents, currency)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-5">
                <div>
                  <h3 className="text-xs font-semibold text-[#8B949E] mb-2">Liabilities (What You Owe)</h3>
                  <div className="divide-y divide-[#1A2230] border-t border-b border-[#1E2736]">
                    {balanceSheet.liabilityLines.map((line) => (
                      <div key={line.accountId} className="py-2.5 flex items-center justify-between text-xs">
                        <span className="text-[#E6EDF3]">
                          <span className="font-mono text-[#6E7681] mr-2">{line.code}</span>
                          {line.name}
                        </span>
                        <span className="font-mono tabular-nums text-[#E6EDF3]">
                          {formatMoney(line.amountCents, currency)}
                        </span>
                      </div>
                    ))}
                    <div className="py-2.5 flex items-center justify-between text-xs font-semibold bg-[#0D1219] px-2">
                      <span className="text-[#E6EDF3]">Total Liabilities</span>
                      <span className="font-mono tabular-nums text-[#E6EDF3]">
                        {formatMoney(balanceSheet.totalLiabilitiesCents, currency)}
                      </span>
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-[#8B949E] mb-2">Equity (Net Worth)</h3>
                  <div className="divide-y divide-[#1A2230] border-t border-b border-[#1E2736]">
                    {balanceSheet.equityLines.map((line) => (
                      <div key={line.accountId} className="py-2.5 flex items-center justify-between text-xs">
                        <span className="text-[#E6EDF3]">
                          <span className="font-mono text-[#6E7681] mr-2">{line.code}</span>
                          {line.name}
                        </span>
                        <span className="font-mono tabular-nums text-[#E6EDF3]">
                          {formatMoney(line.amountCents, currency)}
                        </span>
                      </div>
                    ))}
                    <div className="py-2.5 flex items-center justify-between text-xs">
                      <span className="text-[#8B949E]">Open Month Net Profit / Loss</span>
                      <span className="font-mono tabular-nums text-emerald-400">
                        {formatMoney(balanceSheet.currentNetIncomeCents, currency)}
                      </span>
                    </div>
                    <div className="py-2.5 flex items-center justify-between text-xs font-semibold bg-[#0D1219] px-2">
                      <span className="text-[#E6EDF3]">Total Liabilities &amp; Equity</span>
                      <span className="font-mono tabular-nums text-emerald-400">
                        {formatMoney(balanceSheet.totalLiabilitiesCents + balanceSheet.totalEquityCents, currency)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'trial_balance' && (
          <div className="space-y-4">
            <div className="flex items-baseline justify-between border-b border-[#1E2736] pb-3">
              <div>
                <h2 className="text-base font-semibold text-[#E6EDF3] font-display">Trial Balance</h2>
                <p className="text-xs text-[#8B949E]">All accounts up to {activeBounds.endDate}</p>
              </div>
              <span className="text-xs font-mono text-emerald-400">
                {trialBalance.isBalanced ? 'Debits Match Credits' : 'Out of Balance'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1E2736] text-[#8B949E]">
                    <th className="py-2.5 pr-4">Code</th>
                    <th className="py-2.5 pr-4">Account Name</th>
                    <th className="py-2.5 pr-4">Type</th>
                    <th className="py-2.5 pr-4 text-right">Debit Balance</th>
                    <th className="py-2.5 text-right">Credit Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A2230] font-mono tabular-nums">
                  {trialBalance.rows.map((r) => (
                    <tr key={r.accountId} className="hover:bg-[#161D29]">
                      <td className="py-2 pr-4 text-emerald-400">{r.code}</td>
                      <td className="py-2 pr-4 font-sans text-[#E6EDF3]">{r.name}</td>
                      <td className="py-2 pr-4 font-sans capitalize text-[#8B949E]">{r.type}</td>
                      <td className="py-2 pr-4 text-right text-[#E6EDF3]">
                        {r.debitBalanceCents > 0 ? formatMoney(r.debitBalanceCents, currency) : '—'}
                      </td>
                      <td className="py-2 text-right text-[#E6EDF3]">
                        {r.creditBalanceCents > 0 ? formatMoney(r.creditBalanceCents, currency) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[#242E3F] bg-[#0D1219] font-mono tabular-nums font-semibold">
                    <td colSpan={3} className="py-3 px-2 font-sans text-[#E6EDF3]">
                      Trial Balance Totals
                    </td>
                    <td className="py-3 pr-4 text-right text-emerald-400">
                      {formatMoney(trialBalance.totalDebitsCents, currency)}
                    </td>
                    <td className="py-3 text-right text-emerald-400">
                      {formatMoney(trialBalance.totalCreditsCents, currency)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'cash_flow' && (
          <div className="space-y-5">
            <div className="border-b border-[#1E2736] pb-3">
              <h2 className="text-base font-semibold text-[#E6EDF3] font-display">Cash Flow</h2>
              <p className="text-xs text-[#8B949E]">
                Cash moving in and out for {activeBounds.label}
                {costCenterLabel ? ` · Cost Center: ${costCenterLabel}` : ''}
              </p>
            </div>
            <div className="divide-y divide-[#1A2230] border-t border-b border-[#1E2736] text-xs">
              <div className="py-3 flex items-center justify-between">
                <span className="text-[#E6EDF3]">Day-to-Day Cash (Income &amp; Expenses)</span>
                <span className="font-mono tabular-nums text-[#E6EDF3]">
                  {formatMoney(cashFlow.operatingCents, currency, true)}
                </span>
              </div>
              <div className="py-3 flex items-center justify-between">
                <span className="text-[#E6EDF3]">Buying / Selling Assets</span>
                <span className="font-mono tabular-nums text-[#E6EDF3]">
                  {formatMoney(cashFlow.investingCents, currency, true)}
                </span>
              </div>
              <div className="py-3 flex items-center justify-between">
                <span className="text-[#E6EDF3]">Starting Balance / Transfers</span>
                <span className="font-mono tabular-nums text-[#E6EDF3]">
                  {formatMoney(cashFlow.financingCents, currency, true)}
                </span>
              </div>
              <div className="py-3 flex items-center justify-between font-semibold bg-[#0D1219] px-2">
                <span className="text-[#E6EDF3]">Net Cash Change</span>
                <span className="font-mono tabular-nums text-emerald-400">
                  {formatMoney(cashFlow.netCashChangeCents, currency, true)}
                </span>
              </div>
              <div className="py-3 flex items-center justify-between">
                <span className="text-[#8B949E]">Starting Cash</span>
                <span className="font-mono tabular-nums text-[#8B949E]">
                  {formatMoney(cashFlow.beginningCashCents, currency)}
                </span>
              </div>
              <div className="py-3 flex items-center justify-between font-semibold text-sm">
                <span className="text-[#E6EDF3]">Ending Cash</span>
                <span className="font-mono tabular-nums text-emerald-400">
                  {formatMoney(cashFlow.endingCashCents, currency)}
                </span>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'aging' && (
          <div className="space-y-8">
            <div className="flex items-baseline justify-between border-b border-[#1E2736] pb-3">
              <div>
                <h2 className="text-base font-semibold text-[#E6EDF3] font-display">
                  Aging Report (Overdue Breakdown)
                </h2>
                <p className="text-xs text-[#8B949E]">
                  Open Receivables &amp; Payables grouped by overdue age as of {aging.asOfDate}
                </p>
              </div>
              <span className="text-xs font-mono text-[#6E7681]">Currency: {currency}</span>
            </div>

            {renderAgingSection('Receivables Aging (Who Owes You)', aging.receivables, 'text-emerald-400')}
            {renderAgingSection('Payables Aging (Who You Owe)', aging.payables, 'text-amber-400')}
          </div>
        )}
      </div>
    </div>
  );
};
