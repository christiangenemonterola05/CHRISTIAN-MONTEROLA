import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOverdueReminderMessage,
  computeCashFlowForecast,
  detectUnusualSpending,
  findPossibleDuplicateEntries,
  parseBankCsvSmart,
  parseQuickEntryText,
  suggestCategoryForBankLine,
  suggestFromHistory,
  toCanonicalCsv,
} from './smartFeatures';
import type {
  Account,
  CostCenter,
  JournalEntry,
  PayableItem,
  ReceivableItem,
  RecurringBill,
} from './types';

const accounts: Account[] = [
  { id: 'cash', ownerId: 'u', code: '1010', name: 'Cash on Hand', type: 'asset', normalBalance: 'debit', subtype: 'cash', isCash: true, isActive: true },
  { id: 'gcash', ownerId: 'u', code: '1020', name: 'GCash', type: 'asset', normalBalance: 'debit', subtype: 'bank', isCash: true, isActive: true },
  { id: 'bdo', ownerId: 'u', code: '1030', name: 'BDO Bank', type: 'asset', normalBalance: 'debit', subtype: 'bank', isCash: true, isActive: true },
  { id: 'ap', ownerId: 'u', code: '2100', name: 'Bills Payable', type: 'liability', normalBalance: 'credit', subtype: 'payable', isCash: false, isActive: true },
  { id: 'salary', ownerId: 'u', code: '4010', name: 'Salary Income', type: 'revenue', normalBalance: 'credit', subtype: 'income', isCash: false, isActive: true },
  { id: 'food', ownerId: 'u', code: '5010', name: 'Food & Dining', type: 'expense', normalBalance: 'debit', subtype: 'expense', isCash: false, isActive: true },
  { id: 'utils', ownerId: 'u', code: '5030', name: 'Bills & Utilities', type: 'expense', normalBalance: 'debit', subtype: 'expense', isCash: false, isActive: true },
  { id: 'trans', ownerId: 'u', code: '5040', name: 'Transport', type: 'expense', normalBalance: 'debit', subtype: 'expense', isCash: false, isActive: true },
];

const costCenters: CostCenter[] = [
  { id: 'cc-main', ownerId: 'u', code: 'MAIN', name: 'Main Branch', kind: 'branch', isActive: true, notes: '' },
];

function makeExpense(id: string, date: string, memo: string, cents: number, expId = 'utils', payId = 'gcash', cc?: string): JournalEntry {
  const exp = accounts.find((a) => a.id === expId)!;
  const pay = accounts.find((a) => a.id === payId)!;
  return {
    id,
    ownerId: 'u',
    entryNumber: `JE-${id}`,
    date,
    period: date.slice(0, 7),
    memo,
    reference: '',
    source: 'quick_expense',
    status: 'posted',
    reconciled: false,
    totalCents: cents,
    ...(cc ? { costCenterId: cc } : {}),
    lines: [
      { accountId: exp.id, accountCode: exp.code, accountName: exp.name, debitCents: cents, creditCents: 0, memo },
      { accountId: pay.id, accountCode: pay.code, accountName: pay.name, debitCents: 0, creditCents: cents, memo: 'Paid' },
    ],
  };
}

test('suggestFromHistory learns merchant -> account and cost center mappings', () => {
  const entries = [
    makeExpense('1', '2026-10-05', 'PLDT Fiber Internet', 189900, 'utils', 'gcash', 'cc-main'),
    makeExpense('2', '2026-11-05', 'PLDT Fiber Internet', 189900, 'utils', 'gcash', 'cc-main'),
  ];
  const suggestion = suggestFromHistory('PLDT internet bill', 'quick_expense', entries, accounts, costCenters);
  assert.ok(suggestion);
  assert.equal(suggestion.categoryAccountId, 'utils');
  assert.equal(suggestion.paymentAccountId, 'gcash');
  assert.equal(suggestion.costCenterId, 'cc-main');
  assert.ok(suggestion.confidence >= 50);
});

test('findPossibleDuplicateEntries detects same date/amount and near-day duplicate notes', () => {
  const entries = [
    makeExpense('1', '2026-12-10', 'Meralco Electric Bill', 245000),
    { ...makeExpense('2', '2026-12-10', 'Voided Electric Bill', 245000), status: 'voided' as const },
  ];

  const dupSameDay = findPossibleDuplicateEntries({
    date: '2026-12-10',
    totalCents: 245000,
    memo: 'Meralco Electric Bill',
    entries,
  });
  assert.equal(dupSameDay.length, 1);
  assert.equal(dupSameDay[0].entry.id, '1');

  const dupNearDay = findPossibleDuplicateEntries({
    date: '2026-12-11',
    totalCents: 245000,
    memo: 'Meralco electric',
    entries,
  });
  assert.equal(dupNearDay.length, 1);
  assert.equal(dupNearDay[0].entry.id, '1');
});

test('detectUnusualSpending flags spikes >= 1.5x trailing average', () => {
  const entries = [
    makeExpense('1', '2026-09-10', 'Electricity', 200000, 'utils'),
    makeExpense('2', '2026-10-10', 'Electricity', 220000, 'utils'),
    makeExpense('3', '2026-11-10', 'Electricity', 210000, 'utils'),
    makeExpense('4', '2026-12-10', 'Electricity', 420000, 'utils'),
    makeExpense('5', '2026-11-01', 'Lunch', 30000, 'food'),
    makeExpense('6', '2026-12-01', 'Lunch', 48000, 'food'), // < 500 delta, ignored
  ];
  const alerts = detectUnusualSpending({ accounts, entries, period: '2026-12' });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].accountId, 'utils');
  assert.equal(alerts[0].averageCents, 210000);
  assert.equal(alerts[0].ratio, 2);
});

test('computeCashFlowForecast computes 30/60/90 day cash projections and warns on shortfall', () => {
  const opening: JournalEntry = {
    id: 'open',
    ownerId: 'u',
    entryNumber: 'JE-OPEN',
    date: '2026-12-01',
    period: '2026-12',
    memo: 'Opening Cash',
    reference: '',
    source: 'manual',
    status: 'posted',
    reconciled: false,
    totalCents: 1000000, // 10,000
    lines: [
      { accountId: 'bdo', accountCode: '1030', accountName: 'BDO Bank', debitCents: 1000000, creditCents: 0, memo: '' },
      { accountId: 'salary', accountCode: '4010', accountName: 'Salary Income', debitCents: 0, creditCents: 1000000, memo: '' },
    ],
  };
  const receivables: ReceivableItem[] = [
    { id: 'r1', ownerId: 'u', clientName: 'Maria', description: 'Logo', issueDate: '2026-12-01', dueDate: '2026-12-25', amountCents: 500000, paidCents: 0, status: 'unpaid', notes: '' },
    { id: 'r2', ownerId: 'u', clientName: 'Pedro', description: 'Loan', issueDate: '2026-12-01', dueDate: '', amountCents: 200000, paidCents: 0, status: 'unpaid', notes: '' },
  ];
  const payables: PayableItem[] = [
    { id: 'p1', ownerId: 'u', vendorName: 'Supplier X', description: 'Stock', issueDate: '2026-12-01', dueDate: '2027-01-20', amountCents: 1800000, paidCents: 0, status: 'unpaid', notes: '' },
  ];
  const recurringBills: RecurringBill[] = [
    { id: 'b1', ownerId: 'u', name: 'Internet', dueDay: 15, amountCents: 200000, targetAccountId: 'utils', paymentAccountId: 'bdo', notes: '', isActive: true, lastLoggedPeriod: '2026-12' },
  ];

  const report = computeCashFlowForecast({
    accounts,
    entries: [opening],
    receivables,
    payables,
    recurringBills,
    asOfDate: '2026-12-15',
  });

  assert.equal(report.currentCashCents, 1000000);
  assert.equal(report.undatedReceivablesCents, 200000);
  // 30d ends 2027-01-14: +5000 AR, no Dec recurring (already logged), Jan 15 outside 30d
  assert.equal(report.buckets[0].inflowReceivablesCents, 500000);
  assert.equal(report.buckets[0].projectedCashCents, 1500000);
  // 60d ends 2027-02-13: +5000 AR - 18000 AP - 2000 recurring (Jan 15) = -5000
  assert.equal(report.buckets[1].projectedCashCents, -500000);
  assert.ok(report.shortfallWarning?.includes('60 days'));
});

test('buildOverdueReminderMessage formats a polite ready-to-send reminder', () => {
  const msg = buildOverdueReminderMessage({
    clientName: 'Maria Santos',
    description: 'Website invoice #104',
    balanceCents: 350000,
    dueDate: '2026-12-01',
    currency: 'PHP',
    todayDate: '2026-12-15',
  });
  assert.match(msg, /Maria Santos/);
  assert.match(msg, /3,500\.00/);
  assert.match(msg, /14 days overdue/);
});

test('parseBankCsvSmart handles headered split Debit/Credit bank CSV and normalizes dates', () => {
  const csv = [
    'Txn Date,Particulars,Debit,Credit,Balance',
    '12/10/2026,"MERALCO, PASIG CITY","2,450.00",,"12,550.00"',
    '12/11/2026,"PAYROLL DEPOSIT",,"25,000.00","37,550.00"',
  ].join('\n');

  const parsed = parseBankCsvSmart(csv);
  assert.equal(parsed.mapping.hasHeader, true);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].date, '2026-12-10');
  assert.equal(parsed.items[0].direction, 'outflow');
  assert.equal(parsed.items[0].amountCents, 245000);
  assert.equal(parsed.items[1].direction, 'inflow');
  assert.equal(parsed.items[1].amountCents, 2500000);

  const canonical = toCanonicalCsv(parsed.items);
  assert.equal(
    canonical,
    '2026-12-10,MERALCO PASIG CITY,-2450.00\n2026-12-11,PAYROLL DEPOSIT,25000.00',
  );

  const cat = suggestCategoryForBankLine('MERALCO ELECTRIC BILL', 'outflow', [
    makeExpense('1', '2026-11-10', 'Meralco Electric Bill', 210000, 'utils'),
  ], accounts);
  assert.equal(cat?.accountId, 'utils');
});

test('parseQuickEntryText parses expense and income natural-language sentences', () => {
  const exp = parseQuickEntryText({
    text: 'paid 1,899 PLDT internet from GCash for MAIN',
    accounts,
    costCenters,
    entries: [makeExpense('1', '2026-11-05', 'PLDT internet', 189900, 'utils', 'gcash', 'cc-main')],
    defaultDate: '2026-12-15',
  });
  assert.ok(exp);
  assert.equal(exp.mode, 'quick_expense');
  assert.equal(exp.amountCents, 189900);
  assert.equal(exp.categoryAccountId, 'utils');
  assert.equal(exp.paymentAccountId, 'gcash');
  assert.equal(exp.costCenterId, 'cc-main');

  const inc = parseQuickEntryText({
    text: 'received 25k salary to BDO Bank yesterday',
    accounts,
    defaultDate: '2026-12-15',
  });
  assert.ok(inc);
  assert.equal(inc.mode, 'quick_income');
  assert.equal(inc.amountCents, 2500000);
  assert.equal(inc.date, '2026-12-14');
  assert.equal(inc.paymentAccountId, 'bdo');
  assert.equal(inc.categoryAccountId, 'salary');
  assert.equal(inc.memo, 'Salary');
});
