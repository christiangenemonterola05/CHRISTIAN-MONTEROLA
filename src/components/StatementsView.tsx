import React, { useState } from 'react';
import { CheckCircle2, Download, FileCode2, Lock } from 'lucide-react';
import { formatMoney, formatPeriodLabel } from '../accounting/engine';
import type {
  BalanceSheetReport,
  CashFlowReport,
  CurrencyCode,
  IncomeStatementReport,
  TrialBalanceReport,
} from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';
import {
  downloadCsvReport,
  downloadHtmlStatementReport,
  downloadJsonReport,
} from '../utils/exportReports';

interface StatementsViewProps {
  period: string;
  currency: CurrencyCode;
  isPeriodClosed: boolean;
  pnl: IncomeStatementReport;
  balanceSheet: BalanceSheetReport;
  trialBalance: TrialBalanceReport;
  cashFlow: CashFlowReport;
  onClosePeriod: (period: string) => Promise<StoreActionResult>;
  onRecordExport: (reportName: string, format: string, period: string) => Promise<void>;
}

type StatementTab = 'pnl' | 'balance_sheet' | 'trial_balance' | 'cash_flow';

export const StatementsView: React.FC<StatementsViewProps> = ({
  period,
  currency,
  isPeriodClosed,
  pnl,
  balanceSheet,
  trialBalance,
  cashFlow,
  onClosePeriod,
  onRecordExport,
}) => {
  const [activeTab, setActiveTab] = useState<StatementTab>('pnl');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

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

  const handleExportCsv = async () => {
    if (activeTab === 'pnl') {
      downloadCsvReport(
        `LedgerTerminal_IncomeStatement_${period}.csv`,
        ['Section', 'Code', 'Account', 'Amount'],
        [
          ...pnl.revenueLines.map((l) => ['Revenue', l.code, l.name, (l.amountCents / 100).toFixed(2)]),
          ['Revenue', '', 'Total Revenue', (pnl.totalRevenueCents / 100).toFixed(2)],
          ...pnl.expenseLines.map((l) => ['Expense', l.code, l.name, (l.amountCents / 100).toFixed(2)]),
          ['Expense', '', 'Total Expenses', (pnl.totalExpenseCents / 100).toFixed(2)],
          ['Summary', '', 'Net Income', (pnl.netIncomeCents / 100).toFixed(2)],
        ],
      );
      await onRecordExport('Income Statement', 'CSV', period);
    } else if (activeTab === 'balance_sheet') {
      downloadCsvReport(
        `LedgerTerminal_BalanceSheet_${period}.csv`,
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
        `LedgerTerminal_TrialBalance_${period}.csv`,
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
        `LedgerTerminal_CashFlow_${period}.csv`,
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
    downloadJsonReport(`LedgerTerminal_Statements_${period}.json`, {
      period,
      currency,
      isPeriodClosed,
      incomeStatement: pnl,
      balanceSheet,
      trialBalance,
      cashFlow,
    });
    await onRecordExport('Financial Statements Package', 'JSON', period);
  };

  const handleExportHtml = async () => {
    downloadHtmlStatementReport(
      `LedgerTerminal_Financial_Package_${period}.html`,
      `Financial Statements — ${formatPeriodLabel(period)}`,
      `Reporting Currency: ${currency} · Period Status: ${isPeriodClosed ? 'Closed & Locked' : 'Open'}`,
      [
        {
          heading: 'Income Statement (Profit & Loss)',
          headers: ['Account', 'Amount'],
          rows: [
            ...pnl.revenueLines.map((l) => [`${l.code} · ${l.name}`, formatMoney(l.amountCents, currency)]),
            ['Total Revenue', formatMoney(pnl.totalRevenueCents, currency)],
            ...pnl.expenseLines.map((l) => [`${l.code} · ${l.name}`, formatMoney(-l.amountCents, currency)]),
            ['Total Expenses', formatMoney(-pnl.totalExpenseCents, currency)],
            ['Net Income', formatMoney(pnl.netIncomeCents, currency, true)],
          ],
        },
        {
          heading: 'Balance Sheet',
          headers: ['Account', 'Balance'],
          rows: [
            ...balanceSheet.assetLines.map((l) => [`${l.code} · ${l.name}`, formatMoney(l.amountCents, currency)]),
            ['Total Assets', formatMoney(balanceSheet.totalAssetsCents, currency)],
            ...balanceSheet.liabilityLines.map((l) => [`${l.code} · ${l.name}`, formatMoney(l.amountCents, currency)]),
            ['Total Liabilities', formatMoney(balanceSheet.totalLiabilitiesCents, currency)],
            ...balanceSheet.equityLines.map((l) => [`${l.code} · ${l.name}`, formatMoney(l.amountCents, currency)]),
            ['Current Period Net Income', formatMoney(balanceSheet.currentNetIncomeCents, currency)],
            ['Total Liabilities & Equity', formatMoney(balanceSheet.totalLiabilitiesCents + balanceSheet.totalEquityCents, currency)],
          ],
        },
      ],
    );
    await onRecordExport('Financial Package', 'HTML', period);
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'pnl', label: 'Income & Expenses' },
              { id: 'balance_sheet', label: 'Balance Sheet' },
              { id: 'trial_balance', label: 'Trial Balance' },
              { id: 'cash_flow', label: 'Cash Flow' },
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
            onClick={handleExportJson}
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

      {/* Equation Verification Banner */}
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
                <p className="text-xs text-[#8B949E]">For {formatPeriodLabel(period)}</p>
              </div>
              <span className="text-xs font-mono text-[#6E7681]">Currency: {currency}</span>
            </div>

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
          </div>
        )}

        {activeTab === 'balance_sheet' && (
          <div className="space-y-6">
            <div className="flex items-baseline justify-between border-b border-[#1E2736] pb-3">
              <div>
                <h2 className="text-base font-semibold text-[#E6EDF3] font-display">Balance Sheet</h2>
                <p className="text-xs text-[#8B949E]">Totals up to end of {formatPeriodLabel(period)}</p>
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
                <p className="text-xs text-[#8B949E]">All accounts up to {formatPeriodLabel(period)}</p>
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
              <h2 className="text-base font-semibold text-[#E6EDF3] font-display">
                Cash Flow
              </h2>
              <p className="text-xs text-[#8B949E]">
                Cash moving in and out for {formatPeriodLabel(period)}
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
      </div>
    </div>
  );
};
