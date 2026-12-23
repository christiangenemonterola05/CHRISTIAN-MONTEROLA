import { buildCsvString, formatMoney, formatPeriodLabel } from '../accounting/engine';
import type {
  AgingReport,
  BalanceSheetReport,
  CashFlowReport,
  CurrencyCode,
  IncomeComparisonReport,
  IncomeStatementReport,
  TrialBalanceReport,
} from '../accounting/types';

export type StatementTab = 'pnl' | 'balance_sheet' | 'trial_balance' | 'cash_flow' | 'aging';

export interface HtmlReportSection {
  heading: string;
  headers: string[];
  rows: (string | number)[][];
}

export interface StatementHtmlReportSpec {
  filename: string;
  title: string;
  subtitle: string;
  recordName: string;
  sections: HtmlReportSection[];
}

export function buildStatementReportSpec(params: {
  tab: StatementTab;
  period: string;
  rangeLabel?: string;
  costCenterLabel?: string;
  currency: CurrencyCode;
  isPeriodClosed: boolean;
  pnl: IncomeStatementReport;
  balanceSheet: BalanceSheetReport;
  trialBalance: TrialBalanceReport;
  cashFlow: CashFlowReport;
  aging?: AgingReport;
  comparison?: IncomeComparisonReport | null;
}): StatementHtmlReportSpec {
  const {
    tab,
    period,
    rangeLabel,
    costCenterLabel,
    currency,
    isPeriodClosed,
    pnl,
    balanceSheet,
    trialBalance,
    cashFlow,
    aging,
    comparison,
  } = params;
  const periodLabel = rangeLabel || formatPeriodLabel(period);
  const ccNote = costCenterLabel ? ` · Cost Center: ${costCenterLabel}` : '';
  const subtitle = `Currency: ${currency} · Month Status: ${isPeriodClosed ? 'Closed & Locked' : 'Open'}${ccNote}`;

  if (tab === 'aging' && aging) {
    const bucketLabel = (b: string) =>
      b === 'current'
        ? 'Current'
        : b === 'days_1_30'
        ? '1–30 days'
        : b === 'days_31_60'
        ? '31–60 days'
        : b === 'days_61_90'
        ? '61–90 days'
        : '90+ days';
    return {
      filename: `GitBooks_AgingReport_${aging.asOfDate}.html`,
      title: `Aging Report (AR & AP) — As of ${aging.asOfDate}`,
      subtitle: `Currency: ${currency}`,
      recordName: 'Aging Report',
      sections: [
        {
          heading: 'Summary by Overdue Bucket',
          headers: ['Bucket', 'Receivables (Owed to You)', 'Payables (You Owe)'],
          rows: [
            ['Current', formatMoney(aging.receivables.currentCents, currency), formatMoney(aging.payables.currentCents, currency)],
            ['1–30 days', formatMoney(aging.receivables.days1To30Cents, currency), formatMoney(aging.payables.days1To30Cents, currency)],
            ['31–60 days', formatMoney(aging.receivables.days31To60Cents, currency), formatMoney(aging.payables.days31To60Cents, currency)],
            ['61–90 days', formatMoney(aging.receivables.days61To90Cents, currency), formatMoney(aging.payables.days61To90Cents, currency)],
            ['90+ days', formatMoney(aging.receivables.days90PlusCents, currency), formatMoney(aging.payables.days90PlusCents, currency)],
            ['Total Open', formatMoney(aging.receivables.totalCents, currency), formatMoney(aging.payables.totalCents, currency)],
          ],
        },
        {
          heading: 'Open Receivables (Who Owes You)',
          headers: ['Person / Client', 'Description', 'Due Date', 'Days Overdue', 'Bucket', 'Balance'],
          rows: aging.receivables.rows.map((r) => [
            r.partyName,
            r.description,
            r.dueDate || r.issueDate,
            r.daysOverdue,
            bucketLabel(r.bucket),
            formatMoney(r.remainingCents, currency),
          ]),
        },
        {
          heading: 'Open Payables (Who You Owe)',
          headers: ['Supplier / Lender', 'Description', 'Due Date', 'Days Overdue', 'Bucket', 'Balance'],
          rows: aging.payables.rows.map((r) => [
            r.partyName,
            r.description,
            r.dueDate || r.issueDate,
            r.daysOverdue,
            bucketLabel(r.bucket),
            formatMoney(r.remainingCents, currency),
          ]),
        },
      ],
    };
  }

  if (tab === 'pnl') {
    if (comparison) {
      const fmtPct = (p: number | null) => (p === null ? '—' : `${p > 0 ? '+' : ''}${p}%`);
      return {
        filename: `GitBooks_IncomeExpenses_Compare_${period}.html`,
        title: `Income & Expenses Comparison — ${periodLabel}`,
        subtitle: `${subtitle} · vs. ${comparison.previousLabel}`,
        recordName: 'Income & Expenses Comparison',
        sections: [
          {
            heading: 'Income',
            headers: ['Account', 'Current', 'Previous', 'Change', '%'],
            rows: [
              ...comparison.revenueLines.map((l) => [
                `${l.code} · ${l.name}`,
                formatMoney(l.currentCents, currency),
                formatMoney(l.previousCents, currency),
                formatMoney(l.deltaCents, currency, true),
                fmtPct(l.deltaPct),
              ]),
              [
                'Total Income',
                formatMoney(comparison.totalRevenueCurrentCents, currency),
                formatMoney(comparison.totalRevenuePreviousCents, currency),
                formatMoney(comparison.totalRevenueCurrentCents - comparison.totalRevenuePreviousCents, currency, true),
                '',
              ],
            ],
          },
          {
            heading: 'Expenses',
            headers: ['Account', 'Current', 'Previous', 'Change', '%'],
            rows: [
              ...comparison.expenseLines.map((l) => [
                `${l.code} · ${l.name}`,
                formatMoney(l.currentCents, currency),
                formatMoney(l.previousCents, currency),
                formatMoney(l.deltaCents, currency, true),
                fmtPct(l.deltaPct),
              ]),
              [
                'Total Expenses',
                formatMoney(comparison.totalExpenseCurrentCents, currency),
                formatMoney(comparison.totalExpensePreviousCents, currency),
                formatMoney(comparison.totalExpenseCurrentCents - comparison.totalExpensePreviousCents, currency, true),
                '',
              ],
            ],
          },
          {
            heading: 'Summary',
            headers: ['Item', 'Current', 'Previous', 'Change', '%'],
            rows: [
              [
                'Net Profit / Loss',
                formatMoney(comparison.netIncomeCurrentCents, currency, true),
                formatMoney(comparison.netIncomePreviousCents, currency, true),
                formatMoney(comparison.netIncomeDeltaCents, currency, true),
                fmtPct(comparison.netIncomeDeltaPct),
              ],
            ],
          },
        ],
      };
    }
    return {
      filename: `GitBooks_IncomeExpenses_${period}.html`,
      title: `Income & Expenses — ${periodLabel}`,
      subtitle,
      recordName: 'Income & Expenses',
      sections: [
        {
          heading: 'Income',
          headers: ['Account', 'Amount'],
          rows: [
            ...pnl.revenueLines.map((l) => [`${l.code} · ${l.name}`, formatMoney(l.amountCents, currency)]),
            ['Total Income', formatMoney(pnl.totalRevenueCents, currency)],
          ],
        },
        {
          heading: 'Expenses',
          headers: ['Account', 'Amount'],
          rows: [
            ...pnl.expenseLines.map((l) => [`${l.code} · ${l.name}`, formatMoney(l.amountCents, currency)]),
            ['Total Expenses', formatMoney(pnl.totalExpenseCents, currency)],
          ],
        },
        {
          heading: 'Summary',
          headers: ['Item', 'Amount'],
          rows: [['Net Profit / Loss', formatMoney(pnl.netIncomeCents, currency, true)]],
        },
      ],
    };
  }

  if (tab === 'balance_sheet') {
    return {
      filename: `GitBooks_BalanceSheet_${period}.html`,
      title: `Balance Sheet — ${periodLabel}`,
      subtitle: `${subtitle} · ${balanceSheet.isBalanced ? 'Balanced' : 'Out of Balance'}`,
      recordName: 'Balance Sheet',
      sections: [
        {
          heading: 'Assets (What You Own)',
          headers: ['Account', 'Balance'],
          rows: [
            ...balanceSheet.assetLines.map((l) => [`${l.code} · ${l.name}`, formatMoney(l.amountCents, currency)]),
            ['Total Assets', formatMoney(balanceSheet.totalAssetsCents, currency)],
          ],
        },
        {
          heading: 'Liabilities (What You Owe)',
          headers: ['Account', 'Balance'],
          rows: [
            ...balanceSheet.liabilityLines.map((l) => [`${l.code} · ${l.name}`, formatMoney(l.amountCents, currency)]),
            ['Total Liabilities', formatMoney(balanceSheet.totalLiabilitiesCents, currency)],
          ],
        },
        {
          heading: 'Equity (Net Worth)',
          headers: ['Account', 'Balance'],
          rows: [
            ...balanceSheet.equityLines.map((l) => [`${l.code} · ${l.name}`, formatMoney(l.amountCents, currency)]),
            ['Open Month Net Profit / Loss', formatMoney(balanceSheet.currentNetIncomeCents, currency)],
            [
              'Total Liabilities & Equity',
              formatMoney(balanceSheet.totalLiabilitiesCents + balanceSheet.totalEquityCents, currency),
            ],
          ],
        },
      ],
    };
  }

  if (tab === 'trial_balance') {
    return {
      filename: `GitBooks_TrialBalance_${period}.html`,
      title: `Trial Balance — ${periodLabel}`,
      subtitle: `${subtitle} · ${trialBalance.isBalanced ? 'Debits Match Credits' : 'Out of Balance'}`,
      recordName: 'Trial Balance',
      sections: [
        {
          heading: 'All Accounts Summary',
          headers: ['Code', 'Account Name', 'Type', 'Debit Balance', 'Credit Balance'],
          rows: [
            ...trialBalance.rows.map((r) => [
              r.code,
              r.name,
              r.type,
              r.debitBalanceCents > 0 ? formatMoney(r.debitBalanceCents, currency) : '—',
              r.creditBalanceCents > 0 ? formatMoney(r.creditBalanceCents, currency) : '—',
            ]),
            [
              '',
              'Trial Balance Totals',
              '',
              formatMoney(trialBalance.totalDebitsCents, currency),
              formatMoney(trialBalance.totalCreditsCents, currency),
            ],
          ],
        },
      ],
    };
  }

  return {
    filename: `GitBooks_CashFlow_${period}.html`,
    title: `Cash Flow — ${periodLabel}`,
    subtitle,
    recordName: 'Cash Flow',
    sections: [
      {
        heading: 'Cash Moving In and Out',
        headers: ['Category', 'Amount'],
        rows: [
          ['Day-to-Day Cash (Income & Expenses)', formatMoney(cashFlow.operatingCents, currency, true)],
          ['Buying / Selling Assets', formatMoney(cashFlow.investingCents, currency, true)],
          ['Starting Balance / Transfers', formatMoney(cashFlow.financingCents, currency, true)],
          ['Net Cash Change', formatMoney(cashFlow.netCashChangeCents, currency, true)],
          ['Starting Cash', formatMoney(cashFlow.beginningCashCents, currency)],
          ['Ending Cash', formatMoney(cashFlow.endingCashCents, currency)],
        ],
      },
    ],
  };
}

function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCsvReport(
  filename: string,
  headers: string[],
  rows: (string | number)[][],
): void {
  const csv = buildCsvString(headers, rows);
  triggerDownload(filename, csv, 'text/csv;charset=utf-8;');
}

export function downloadJsonReport(filename: string, payload: unknown): void {
  const json = JSON.stringify(payload, null, 2);
  triggerDownload(filename, json, 'application/json;charset=utf-8;');
}

export function buildStatementHtmlDocument(
  title: string,
  subtitle: string,
  sections: HtmlReportSection[],
): string {
  const escapeHtml = (val: string | number) =>
    String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const isRightAlignedHeader = (header: string, idx: number, total: number) =>
    idx === total - 1 || /amount|balance/i.test(header);

  const sectionMarkup = sections
    .map(
      (sec) => `
      <section style="margin-bottom:28px;">
        <h2 style="font-size:15px;font-weight:600;color:#0f172a;border-bottom:1px solid #cbd5e1;padding-bottom:6px;margin-bottom:10px;">${escapeHtml(sec.heading)}</h2>
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead>
            <tr>
              ${sec.headers
                .map(
                  (h, idx) =>
                    `<th style="text-align:${isRightAlignedHeader(h, idx, sec.headers.length) ? 'right' : 'left'};padding:8px 10px;border-bottom:2px solid #94a3b8;color:#334155;">${escapeHtml(h)}</th>`,
                )
                .join('')}
            </tr>
          </thead>
          <tbody>
            ${sec.rows
              .map(
                (r) => `
              <tr>
                ${r
                  .map(
                    (cell, idx) =>
                      `<td style="text-align:${isRightAlignedHeader(sec.headers[idx] ?? '', idx, sec.headers.length) ? 'right' : 'left'};padding:7px 10px;border-bottom:1px solid #e2e8f0;font-variant-numeric:tabular-nums;">${escapeHtml(cell)}</td>`,
                  )
                  .join('')}
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </section>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @media print {
      body { margin: 20px auto; }
      section { break-inside: avoid; }
    }
  </style>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;max-width:860px;margin:40px auto;padding:0 24px;color:#0f172a;">
  <header style="margin-bottom:28px;border-bottom:2px solid #0f172a;padding-bottom:12px;">
    <div style="font-size:12px;color:#475569;margin-bottom:4px;">GitBooks Financial Report</div>
    <h1 style="margin:0;font-size:22px;">${escapeHtml(title)}</h1>
    <p style="margin:4px 0 0;font-size:13px;color:#475569;">${escapeHtml(subtitle)}</p>
  </header>
  ${sectionMarkup}
</body>
</html>`;
}

export function downloadHtmlStatementReport(
  filename: string,
  title: string,
  subtitle: string,
  sections: HtmlReportSection[],
): void {
  const html = buildStatementHtmlDocument(title, subtitle, sections);
  triggerDownload(filename, html, 'text/html;charset=utf-8;');
}

export function printHtmlStatementReport(
  title: string,
  subtitle: string,
  sections: HtmlReportSection[],
): void {
  const html = buildStatementHtmlDocument(title, subtitle, sections);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1500);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      // Ignore print errors in headless environments
    } finally {
      cleanup();
    }
  };

  document.body.appendChild(iframe);
  const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
  } else {
    iframe.srcdoc = html;
  }
}
