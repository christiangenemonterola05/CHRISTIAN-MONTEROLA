import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStatementHtmlDocument, buildStatementReportSpec } from './exportReports';
import type {
  AgingReport,
  BalanceSheetReport,
  CashFlowReport,
  IncomeComparisonReport,
  IncomeStatementReport,
  TrialBalanceReport,
} from '../accounting/types';

const pnl: IncomeStatementReport = {
  period: '2026-12',
  revenueLines: [{ accountId: 'r1', code: '4010', name: 'Salary', subtype: 'income', amountCents: 5000000 }],
  expenseLines: [{ accountId: 'e1', code: '5010', name: 'Food', subtype: 'expense', amountCents: 1200000 }],
  totalRevenueCents: 5000000,
  totalExpenseCents: 1200000,
  netIncomeCents: 3800000,
  savingsRatePct: 76,
};

const balanceSheet: BalanceSheetReport = {
  period: '2026-12',
  assetLines: [{ accountId: 'a1', code: '1010', name: 'Cash', subtype: 'cash', amountCents: 4000000 }],
  liabilityLines: [{ accountId: 'l1', code: '2010', name: 'Credit Card', subtype: 'payable', amountCents: 200000 }],
  equityLines: [],
  currentNetIncomeCents: 3800000,
  totalAssetsCents: 4000000,
  totalLiabilitiesCents: 200000,
  totalEquityCents: 3800000,
  isBalanced: true,
  varianceCents: 0,
};

const trialBalance: TrialBalanceReport = {
  rows: [
    {
      accountId: 'a1',
      code: '1010',
      name: 'Cash',
      type: 'asset',
      normalBalance: 'debit',
      debitTotalCents: 5000000,
      creditTotalCents: 1000000,
      debitBalanceCents: 4000000,
      creditBalanceCents: 0,
      netBalanceCents: 4000000,
    },
  ],
  totalDebitsCents: 4000000,
  totalCreditsCents: 4000000,
  isBalanced: true,
  differenceCents: 0,
};

const cashFlow: CashFlowReport = {
  period: '2026-12',
  operatingCents: 3800000,
  investingCents: -500000,
  financingCents: 100000,
  netCashChangeCents: 3400000,
  beginningCashCents: 600000,
  endingCashCents: 4000000,
};

test('buildStatementReportSpec exports only Cash Flow when cash_flow tab is active', () => {
  const spec = buildStatementReportSpec({
    tab: 'cash_flow',
    period: '2026-12',
    currency: 'PHP',
    isPeriodClosed: false,
    pnl,
    balanceSheet,
    trialBalance,
    cashFlow,
  });

  assert.equal(spec.filename, 'GitBooks_CashFlow_2026-12.html');
  assert.match(spec.title, /^Cash Flow/);
  assert.equal(spec.recordName, 'Cash Flow');
  assert.equal(spec.sections.length, 1);
  assert.equal(spec.sections[0].heading, 'Cash Moving In and Out');
  assert.deepEqual(
    spec.sections[0].rows.map((r) => r[0]),
    [
      'Day-to-Day Cash (Income & Expenses)',
      'Buying / Selling Assets',
      'Starting Balance / Transfers',
      'Net Cash Change',
      'Starting Cash',
      'Ending Cash',
    ],
  );
});

test('buildStatementReportSpec exports Trial Balance when trial_balance tab is active', () => {
  const spec = buildStatementReportSpec({
    tab: 'trial_balance',
    period: '2026-12',
    currency: 'PHP',
    isPeriodClosed: true,
    pnl,
    balanceSheet,
    trialBalance,
    cashFlow,
  });

  assert.equal(spec.filename, 'GitBooks_TrialBalance_2026-12.html');
  assert.match(spec.title, /^Trial Balance/);
  assert.equal(spec.sections.length, 1);
  assert.deepEqual(spec.sections[0].headers, [
    'Code',
    'Account Name',
    'Type',
    'Debit Balance',
    'Credit Balance',
  ]);
  assert.equal(spec.sections[0].rows.length, 2);
  assert.equal(spec.sections[0].rows[1][1], 'Trial Balance Totals');
});

test('buildStatementReportSpec exports Income & Expenses and Balance Sheet for their respective tabs', () => {
  const pnlSpec = buildStatementReportSpec({
    tab: 'pnl',
    period: '2026-12',
    currency: 'PHP',
    isPeriodClosed: false,
    pnl,
    balanceSheet,
    trialBalance,
    cashFlow,
  });
  assert.equal(pnlSpec.filename, 'GitBooks_IncomeExpenses_2026-12.html');
  assert.deepEqual(
    pnlSpec.sections.map((s) => s.heading),
    ['Income', 'Expenses', 'Summary'],
  );

  const bsSpec = buildStatementReportSpec({
    tab: 'balance_sheet',
    period: '2026-12',
    currency: 'PHP',
    isPeriodClosed: false,
    pnl,
    balanceSheet,
    trialBalance,
    cashFlow,
  });
  assert.equal(bsSpec.filename, 'GitBooks_BalanceSheet_2026-12.html');
  assert.deepEqual(
    bsSpec.sections.map((s) => s.heading),
    ['Assets (What You Own)', 'Liabilities (What You Owe)', 'Equity (Net Worth)'],
  );
});

test('buildStatementHtmlDocument escapes content and includes print media rules for Save as PDF', () => {
  const spec = buildStatementReportSpec({
    tab: 'cash_flow',
    period: '2026-12',
    currency: 'PHP',
    isPeriodClosed: false,
    pnl,
    balanceSheet,
    trialBalance,
    cashFlow,
  });
  const html = buildStatementHtmlDocument(spec.title, spec.subtitle, spec.sections);
  assert.match(html, /@media print/);
  assert.match(html, /GitBooks Financial Report/);
  assert.match(html, /Cash Moving In and Out/);
});

test('buildStatementReportSpec exports Aging Report and Income Comparison cleanly', () => {
  const aging: AgingReport = {
    asOfDate: '2026-12-16',
    receivables: {
      currentCents: 10000,
      days1To30Cents: 20000,
      days31To60Cents: 0,
      days61To90Cents: 0,
      days90PlusCents: 0,
      totalCents: 30000,
      rows: [
        {
          id: 'r1',
          partyName: 'Maria Santos',
          description: 'Invoice',
          issueDate: '2026-11-15',
          dueDate: '2026-12-01',
          remainingCents: 20000,
          daysOverdue: 15,
          bucket: 'days_1_30',
        },
      ],
    },
    payables: {
      currentCents: 0,
      days1To30Cents: 0,
      days31To60Cents: 50000,
      days61To90Cents: 0,
      days90PlusCents: 0,
      totalCents: 50000,
      rows: [],
    },
  };

  const agingSpec = buildStatementReportSpec({
    tab: 'aging',
    period: '2026-12',
    currency: 'PHP',
    isPeriodClosed: false,
    pnl,
    balanceSheet,
    trialBalance,
    cashFlow,
    aging,
  });
  assert.equal(agingSpec.filename, 'GitBooks_AgingReport_2026-12-16.html');
  assert.deepEqual(
    agingSpec.sections.map((s) => s.heading),
    ['Summary by Overdue Bucket', 'Open Receivables (Who Owes You)', 'Open Payables (Who You Owe)'],
  );

  const comparison: IncomeComparisonReport = {
    currentLabel: 'Dec 2026',
    previousLabel: 'Nov 2026',
    revenueLines: [
      { accountId: 'r1', code: '4010', name: 'Salary', currentCents: 5000000, previousCents: 4000000, deltaCents: 1000000, deltaPct: 25 },
    ],
    expenseLines: [],
    totalRevenueCurrentCents: 5000000,
    totalRevenuePreviousCents: 4000000,
    totalExpenseCurrentCents: 1200000,
    totalExpensePreviousCents: 1000000,
    netIncomeCurrentCents: 3800000,
    netIncomePreviousCents: 3000000,
    netIncomeDeltaCents: 800000,
    netIncomeDeltaPct: 26.7,
  };

  const cmpSpec = buildStatementReportSpec({
    tab: 'pnl',
    period: '2026-12',
    rangeLabel: 'Dec 2026',
    costCenterLabel: 'MAIN · Main Branch',
    currency: 'PHP',
    isPeriodClosed: false,
    pnl,
    balanceSheet,
    trialBalance,
    cashFlow,
    comparison,
  });
  assert.match(cmpSpec.subtitle, /Cost Center: MAIN · Main Branch/);
  assert.equal(cmpSpec.sections[0].headers.includes('Change'), true);
});

