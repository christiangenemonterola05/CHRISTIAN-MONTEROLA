import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClosingEntry,
  buildCsvString,
  buildFixedAssetSaleLines,
  buildInventorySaleLines,
  buildInventoryUseLines,
  buildPayableCreateLines,
  buildPayablePaymentLines,
  buildReceivableCreateLines,
  buildReceivablePaymentLines,
  buildReversalEntry,
  buildRollingPeriods,
  computeAgingReport,
  computeAuditChecksum,
  computeBalanceSheet,
  computeBudgetProgress,
  computeCashFlowStatement,
  computeClientReceivableBalances,
  computeFixedAssetSummary,
  computeIncomeComparison,
  computeIncomeStatement,
  computeInventorySummary,
  computeMonthlyDepreciationBatch,
  computePayableSummary,
  computeRealTimeCashOutflowCents,
  computeReceivableSummary,
  computeTrialBalance,
  computeVendorPayableBalances,
  extractPayableActivity,
  extractReceivableActivity,
  findPayablePaymentRollback,
  findReceivablePaymentRollback,
  findUnappliedVoidedPayableRollbacks,
  findUnappliedVoidedPaymentRollbacks,
  formatMoney,
  getCurrentPeriod,
  getDateForPeriodAndDay,
  getDefaultDateForPeriod,
  getPeriodBounds,
  getYtdBounds,
  isPayableOverdue,
  isReceivableOverdue,
  runAutoReconciliation,
  shiftPeriod,
  validateJournalEntryLines,
  verifyAuditChain,
} from './engine';
import { createCleanAccounts, createFreshWorkspace } from './seedData';
import {
  buildWorkspaceBackupPayload,
  findMissingCoreAccounts,
  parseWorkspaceBackupJson,
  summarizeUnsyncedLocalData,
  toSafeFirestoreId,
} from './syncHelpers';
import type {
  AuditLogEntry,
  Budget,
  FixedAsset,
  InventoryItem,
  JournalEntry,
  PayableItem,
  ReceivableItem,
  ReconciliationItem,
} from './types';

function makeTestFixture() {
  const accounts = createCleanAccounts('test-user');
  const entries: JournalEntry[] = [
    {
      id: 'je-1',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1001',
      date: '2026-11-01',
      period: '2026-11',
      memo: 'Starting cash deposit',
      reference: 'OPEN',
      source: 'manual',
      status: 'posted',
      reconciled: true,
      totalCents: 10000000, // ₱100,000.00
      lines: [
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 10000000, creditCents: 0, memo: '' },
        { accountId: 'acc-3010', accountCode: '3010', accountName: 'Starting Balance', debitCents: 0, creditCents: 10000000, memo: '' },
      ],
    },
    {
      id: 'je-2',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1002',
      date: '2026-11-15',
      period: '2026-11',
      memo: 'November salary',
      reference: 'PAY-11',
      source: 'quick_income',
      status: 'posted',
      reconciled: true,
      totalCents: 5500000, // ₱55,000.00
      lines: [
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 5500000, creditCents: 0, memo: '' },
        { accountId: 'acc-4010', accountCode: '4010', accountName: 'Salary & Wages', debitCents: 0, creditCents: 5500000, memo: '' },
      ],
    },
    {
      id: 'je-3',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1003',
      date: '2026-11-20',
      period: '2026-11',
      memo: 'Apartment rent',
      reference: 'RENT-11',
      source: 'quick_expense',
      status: 'posted',
      reconciled: true,
      totalCents: 1500000, // ₱15,000.00
      lines: [
        { accountId: 'acc-5010', accountCode: '5010', accountName: 'Rent & Housing', debitCents: 1500000, creditCents: 0, memo: '' },
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 0, creditCents: 1500000, memo: '' },
      ],
    },
    {
      id: 'je-4',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1004',
      date: '2026-12-03',
      period: '2026-12',
      memo: 'December salary',
      reference: 'PAY-12',
      source: 'quick_income',
      status: 'posted',
      reconciled: false,
      totalCents: 6000000, // ₱60,000.00
      lines: [
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 6000000, creditCents: 0, memo: '' },
        { accountId: 'acc-4010', accountCode: '4010', accountName: 'Salary & Wages', debitCents: 0, creditCents: 6000000, memo: '' },
      ],
    },
    {
      id: 'je-5',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1005',
      date: '2026-12-05',
      period: '2026-12',
      memo: 'Weekly groceries at SM Supermarket',
      reference: 'SM-1205',
      source: 'quick_expense',
      status: 'posted',
      reconciled: false,
      totalCents: 650000, // ₱6,500.00
      lines: [
        { accountId: 'acc-5020', accountCode: '5020', accountName: 'Food & Groceries', debitCents: 650000, creditCents: 0, memo: '' },
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 0, creditCents: 650000, memo: '' },
      ],
    },
    {
      id: 'je-6',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1006',
      date: '2026-12-07',
      period: '2026-12',
      memo: 'Meralco electric bill',
      reference: 'MERALCO',
      source: 'quick_expense',
      status: 'posted',
      reconciled: false,
      totalCents: 420000, // ₱4,200.00
      lines: [
        { accountId: 'acc-5030', accountCode: '5030', accountName: 'Bills & Utilities', debitCents: 420000, creditCents: 0, memo: '' },
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 0, creditCents: 420000, memo: '' },
      ],
    },
  ];

  const budgets: Budget[] = [
    {
      id: 'bud-food',
      ownerId: 'test-user',
      period: '2026-12',
      accountId: 'acc-5020',
      accountCode: '5020',
      accountName: 'Food & Groceries',
      limitCents: 500000, // ₱5,000.00 limit (₱6,500 spent -> exceeded)
      alertThresholdPct: 80,
    },
  ];

  const reconciliationItems: ReconciliationItem[] = [
    {
      id: 'rec-1',
      ownerId: 'test-user',
      period: '2026-12',
      bankAccountId: 'acc-1020',
      statementDate: '2026-12-03',
      description: 'PAYROLL DEPOSIT SALARY',
      amountCents: 6000000,
      direction: 'inflow',
      matchStatus: 'unmatched',
      matchedEntryId: '',
      confidence: 0,
    },
    {
      id: 'rec-2',
      ownerId: 'test-user',
      period: '2026-12',
      bankAccountId: 'acc-1020',
      statementDate: '2026-12-05',
      description: 'SM SUPERMARKET GROCERIES',
      amountCents: 650000,
      direction: 'outflow',
      matchStatus: 'unmatched',
      matchedEntryId: '',
      confidence: 0,
    },
    {
      id: 'rec-3',
      ownerId: 'test-user',
      period: '2026-12',
      bankAccountId: 'acc-1020',
      statementDate: '2026-12-08',
      description: 'INSTAPAY TRANSFER FEE',
      amountCents: 1500, // ₱15.00 unmatched bank fee
      direction: 'outflow',
      matchStatus: 'unmatched',
      matchedEntryId: '',
      confidence: 0,
    },
  ];

  return { accounts, entries, budgets, reconciliationItems };
}

test('fresh workspace starts clean with PHP currency and zero sample transactions', () => {
  const fresh = createFreshWorkspace();
  assert.equal(fresh.baseCurrency, 'PHP');
  assert.equal(fresh.accounts.length, 21);
  assert.equal(fresh.journalEntries.length, 0);
  assert.equal(fresh.budgets.length, 0);
  assert.equal(fresh.reconciliationItems.length, 0);
  assert.equal(fresh.closedPeriods.length, 0);
  assert.equal(fresh.auditLogs.length, 0);
  assert.equal(fresh.fixedAssets.length, 0);
  assert.equal(fresh.inventoryItems.length, 0);

  const tb = computeTrialBalance(fresh.accounts, fresh.journalEntries, { upToPeriod: '2026-12' });
  assert.equal(tb.isBalanced, true);
  assert.equal(tb.totalDebitsCents, 0);
  assert.equal(tb.totalCreditsCents, 0);

  const bs = computeBalanceSheet(fresh.accounts, fresh.journalEntries, '2026-12');
  assert.equal(bs.isBalanced, true);
  assert.equal(bs.totalAssetsCents, 0);
});

test('formatMoney formats Philippine Peso (PHP) cleanly with sign options', () => {
  assert.equal(formatMoney(0, 'PHP'), '₱0.00');
  assert.equal(formatMoney(125050, 'PHP'), '₱1,250.50');
  assert.equal(formatMoney(-50000, 'PHP'), '-₱500.00');
  assert.equal(formatMoney(50000, 'PHP', true), '+₱500.00');
});

test('validateJournalEntryLines rejects unbalanced or single-line entries and accepts balanced splits', () => {
  const { accounts } = makeTestFixture();

  const unbalanced = validateJournalEntryLines(
    [
      { accountId: 'acc-5020', accountCode: '5020', accountName: 'Food & Groceries', debitCents: 5000, creditCents: 0, memo: '' },
      { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 0, creditCents: 4500, memo: '' },
    ],
    accounts,
    'PHP',
  );
  assert.equal(unbalanced.valid, false);
  assert.match(unbalanced.error ?? '', /do not match.*₱5\.00/i);

  const singleLine = validateJournalEntryLines(
    [{ accountId: 'acc-5020', accountCode: '5020', accountName: 'Food & Groceries', debitCents: 5000, creditCents: 0, memo: '' }],
    accounts,
    'PHP',
  );
  assert.equal(singleLine.valid, false);

  const validSplit = validateJournalEntryLines(
    [
      { accountId: 'acc-5020', accountCode: '5020', accountName: 'Food & Groceries', debitCents: 3000, creditCents: 0, memo: '' },
      { accountId: 'acc-5030', accountCode: '5030', accountName: 'Bills & Utilities', debitCents: 2000, creditCents: 0, memo: '' },
      { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 0, creditCents: 5000, memo: '' },
    ],
    accounts,
    'PHP',
  );
  assert.equal(validSplit.valid, true);
  assert.equal(validSplit.totalDebitCents, 5000);
});

test('Income Statement, Cash Flow, Balance Sheet, and Budgets compute December figures accurately', () => {
  const { accounts, entries, budgets } = makeTestFixture();
  const pnl = computeIncomeStatement(accounts, entries, '2026-12');
  assert.equal(pnl.totalRevenueCents, 6000000);
  assert.equal(pnl.totalExpenseCents, 1070000);
  assert.equal(pnl.netIncomeCents, 4930000);

  const cf = computeCashFlowStatement(accounts, entries, '2026-12');
  assert.equal(cf.endingCashCents, cf.beginningCashCents + cf.netCashChangeCents);

  const bs = computeBalanceSheet(accounts, entries, '2026-12');
  assert.equal(bs.isBalanced, true);
  assert.equal(bs.totalAssetsCents, bs.totalLiabilitiesCents + bs.totalEquityCents);

  const progress = computeBudgetProgress(budgets, accounts, entries, '2026-12');
  const food = progress.find((b) => b.budget.accountCode === '5020');
  assert.ok(food);
  assert.equal(food.actualCents, 650000);
  assert.equal(food.status, 'exceeded');
});

test('automated reconciliation matches bank lines to posted entries and leaves bank fee unmatched', () => {
  const { entries, reconciliationItems } = makeTestFixture();
  const suggestions = runAutoReconciliation(reconciliationItems, entries);
  assert.equal(suggestions.length, 2);
  const matchedIds = new Set(suggestions.map((s) => s.itemId));
  assert.equal(matchedIds.has('rec-1'), true);
  assert.equal(matchedIds.has('rec-2'), true);
  assert.equal(matchedIds.has('rec-3'), false);
});

test('closing a period moves net income to Saved Earnings and keeps Balance Sheet balanced', () => {
  const { accounts, entries } = makeTestFixture();
  const { entry, netIncomeCents } = buildClosingEntry(
    accounts,
    entries,
    '2026-11',
    'acc-3020',
    'JE-2026-1199',
    'test-user',
  );
  assert.ok(entry);
  assert.equal(netIncomeCents, 4000000); // ₱55,000 - ₱15,000 = ₱40,000
  const validation = validateJournalEntryLines(entry.lines, accounts, 'PHP');
  assert.equal(validation.valid, true);

  const updatedEntries = [...entries, entry];
  const bsAfterClose = computeBalanceSheet(accounts, updatedEntries, '2026-11');
  assert.equal(bsAfterClose.isBalanced, true);
  assert.equal(bsAfterClose.currentNetIncomeCents, 0);
});

test('reversal entry cancels original posted entry impact on Trial Balance', () => {
  const { accounts, entries } = makeTestFixture();
  const target = entries.find((e) => e.id === 'je-6')!;
  const rev = buildReversalEntry(target, 'JE-2026-1299', '2026-12-09');
  const nextEntries = [...entries, rev];
  const pnl = computeIncomeStatement(accounts, nextEntries, '2026-12');
  const utilitiesLine = pnl.expenseLines.find((l) => l.code === '5030');
  assert.equal(utilitiesLine, undefined);
});

test('audit log checksum chain detects tampering and passes when intact', () => {
  const hash1 = computeAuditChecksum('0000000000000000', 1, 'ADD_ENTRY', 'JournalEntry', 'je-1', 'Added JE-1');
  const hash2 = computeAuditChecksum(hash1, 2, 'SET_BUDGET', 'Budget', 'bud-1', 'Set food budget');
  const logs: AuditLogEntry[] = [
    {
      id: 'log-1',
      ownerId: 'test-user',
      sequence: 1,
      action: 'ADD_ENTRY',
      entityType: 'JournalEntry',
      entityId: 'je-1',
      summary: 'Added JE-1',
      actorEmail: 'local-user@device',
      previousHash: '0000000000000000',
      checksum: hash1,
      createdAt: '2026-12-09T10:00:00.000Z',
    },
    {
      id: 'log-2',
      ownerId: 'test-user',
      sequence: 2,
      action: 'SET_BUDGET',
      entityType: 'Budget',
      entityId: 'bud-1',
      summary: 'Set food budget',
      actorEmail: 'local-user@device',
      previousHash: hash1,
      checksum: hash2,
      createdAt: '2026-12-09T10:05:00.000Z',
    },
  ];

  assert.equal(verifyAuditChain(logs).valid, true);

  const tampered = logs.map((l, idx) => (idx === 1 ? { ...l, summary: 'Tampered summary' } : l));
  const check = verifyAuditChain(tampered);
  assert.equal(check.valid, false);
  assert.equal(check.brokenAtSequence, 2);
});

test('CSV builder properly escapes quotes and commas', () => {
  const csv = buildCsvString(['Date', 'Memo', 'Amount'], [['2026-12-09', 'SM, "Food" Store', 450.0]]);
  assert.equal(csv, 'Date,Memo,Amount\n2026-12-09,"SM, ""Food"" Store",450');
});

test('monthly payables budgets track cash payments made without subtracting new card charges', () => {
  const accounts = createCleanAccounts('test-user');
  const entries: JournalEntry[] = [
    {
      id: 'je-cc-charge',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1001',
      date: '2026-12-04',
      period: '2026-12',
      memo: 'Groceries on Credit Card',
      reference: 'CC-1',
      source: 'quick_expense',
      status: 'posted',
      reconciled: false,
      totalCents: 200000, // ₱2,000 charged to card
      lines: [
        { accountId: 'acc-5020', accountCode: '5020', accountName: 'Food & Groceries', debitCents: 200000, creditCents: 0, memo: '' },
        { accountId: 'acc-2010', accountCode: '2010', accountName: 'Credit Card', debitCents: 0, creditCents: 200000, memo: '' },
      ],
    },
    {
      id: 'je-cc-pay',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1002',
      date: '2026-12-08',
      period: '2026-12',
      memo: 'Credit card payment',
      reference: 'PAY-CC',
      source: 'payable_payment',
      status: 'posted',
      reconciled: false,
      totalCents: 450000, // ₱4,500 paid from bank
      lines: [
        { accountId: 'acc-2010', accountCode: '2010', accountName: 'Credit Card', debitCents: 450000, creditCents: 0, memo: '' },
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 0, creditCents: 450000, memo: '' },
      ],
    },
    {
      id: 'je-cash-transfer',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1003',
      date: '2026-12-08',
      period: '2026-12',
      memo: 'Move cash to checking',
      reference: 'XFER',
      source: 'manual',
      status: 'posted',
      reconciled: false,
      totalCents: 100000,
      lines: [
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 100000, creditCents: 0, memo: '' },
        { accountId: 'acc-1010', accountCode: '1010', accountName: 'Cash on Hand', debitCents: 0, creditCents: 100000, memo: '' },
      ],
    },
  ];

  const budgets: Budget[] = [
    {
      id: 'bud-cc',
      ownerId: 'test-user',
      period: '2026-12',
      accountId: 'acc-2010',
      accountCode: '2010',
      accountName: 'Credit Card',
      limitCents: 1000000,
      alertThresholdPct: 80,
    },
    {
      id: 'bud-food',
      ownerId: 'test-user',
      period: '2026-12',
      accountId: 'acc-5020',
      accountCode: '5020',
      accountName: 'Food & Groceries',
      limitCents: 500000,
      alertThresholdPct: 80,
    },
  ];

  const standard = computeBudgetProgress(budgets, accounts, entries, '2026-12');
  const ccStd = standard.find((b) => b.budget.accountCode === '2010')!;
  const foodStd = standard.find((b) => b.budget.accountCode === '5020')!;
  assert.equal(ccStd.actualCents, 450000);
  assert.equal(ccStd.accountType, 'liability');
  assert.equal(foodStd.actualCents, 200000);

  const cashOnly = computeBudgetProgress(budgets, accounts, entries, '2026-12', { cashOutflowOnly: true });
  const ccCash = cashOnly.find((b) => b.budget.accountCode === '2010')!;
  const foodCash = cashOnly.find((b) => b.budget.accountCode === '5020')!;
  assert.equal(ccCash.actualCents, 450000);
  assert.equal(foodCash.actualCents, 0); // Paid by credit card, not cash yet

  // Cash outflow should be ₱4,500.00 (transfer between 1010 and 1020 excluded)
  assert.equal(computeRealTimeCashOutflowCents(accounts, entries, '2026-12'), 450000);
});

test('fixed asset and inventory summaries compute book value, value on hand, and low-stock count', () => {
  const assets: FixedAsset[] = [
    {
      id: 'fa-1',
      ownerId: 'test-user',
      name: 'Office Laptop',
      category: 'Equipment',
      purchaseDate: '2026-12-01',
      costCents: 3600000,
      usefulLifeMonths: 36,
      salvageValueCents: 0,
      accumulatedDepCents: 100000,
      status: 'active',
      notes: '',
    },
  ];
  const assetSummary = computeFixedAssetSummary(assets);
  assert.equal(assetSummary.activeCount, 1);
  assert.equal(assetSummary.totalCostCents, 3600000);
  assert.equal(assetSummary.totalBookValueCents, 3500000);
  assert.equal(assetSummary.monthlyDepEstimateCents, 100000);

  const items: InventoryItem[] = [
    {
      id: 'inv-1',
      ownerId: 'test-user',
      sku: 'CB-01',
      name: 'Coffee Beans',
      unit: 'bag',
      quantity: 2,
      reorderLevel: 3,
      unitCostCents: 45000,
      lastCountedDate: '2026-12-09',
    },
    {
      id: 'inv-2',
      ownerId: 'test-user',
      sku: 'CUP-01',
      name: 'Paper Cups',
      unit: 'pack',
      quantity: 10,
      reorderLevel: 4,
      unitCostCents: 12000,
      lastCountedDate: '2026-12-09',
    },
  ];
  const invSummary = computeInventorySummary(items);
  assert.equal(invSummary.itemCount, 2);
  assert.equal(invSummary.totalUnits, 12);
  assert.equal(invSummary.totalValueCents, 210000);
  assert.equal(invSummary.lowStockCount, 1);
});

test('syncHelpers accurately detects unsynced local data, missing core accounts, and safe IDs', () => {
  const clean = createFreshWorkspace();
  assert.equal(summarizeUnsyncedLocalData(clean).totalCount, 0);

  const modified = createFreshWorkspace();
  modified.accounts = modified.accounts.map((a) =>
    a.code === '5020' ? { ...a, name: 'Food & Dining' } : a,
  );
  modified.inventoryItems = [
    {
      id: 'inv-1',
      ownerId: 'local-workspace',
      sku: 'CB-1',
      name: 'Coffee Beans',
      unit: 'pcs',
      quantity: 4,
      reorderLevel: 2,
      unitCostCents: 45000,
      lastCountedDate: '2026-12-09',
    },
  ];
  const summary = summarizeUnsyncedLocalData(modified);
  assert.equal(summary.customAccountCount, 1);
  assert.equal(summary.inventoryCount, 1);
  assert.equal(summary.totalCount, 2);

  const legacyAccounts = createCleanAccounts('u1').filter(
    (a) => a.code !== '1300' && a.code !== '1500' && a.code !== '2200',
  );
  const missing = findMissingCoreAccounts(legacyAccounts, 'u1');
  assert.deepEqual(
    missing.map((m) => m.code).sort(),
    ['1300', '1500', '2200'],
  );

  assert.equal(toSafeFirestoreId('bud-2026-12:5020', 'bud'), 'bud-2026-12-5020');
});

test('selling and using inventory generates balanced entries and classifies inventory cash under operating', () => {
  const accounts = createCleanAccounts('test-user');
  const bank = accounts.find((a) => a.code === '1020')!;
  const inventoryAcc = accounts.find((a) => a.code === '1300')!;
  const otherInc = accounts.find((a) => a.code === '4020')!;
  const cogs = accounts.find((a) => a.code === '5070')!;
  const suppliesExp = accounts.find((a) => a.code === '5020')!;

  const saleLines = buildInventorySaleLines({
    itemName: 'Coffee Beans',
    unit: 'bag',
    quantitySold: 2,
    saleTotalCents: 150000, // ₱1,500 received
    costRemovedCents: 90000, // ₱900 cost
    depositAcc: bank,
    incomeAcc: otherInc,
    inventoryAcc,
    cogsAcc: cogs,
  });
  assert.equal(validateJournalEntryLines(saleLines, accounts, 'PHP').valid, true);

  const useLines = buildInventoryUseLines({
    itemName: 'Coffee Beans',
    unit: 'bag',
    quantityUsed: 1,
    costUsedCents: 45000,
    inventoryAcc,
    expenseAcc: suppliesExp,
    note: 'Used for tasting',
  });
  assert.equal(validateJournalEntryLines(useLines, accounts, 'PHP').valid, true);

  const entries: JournalEntry[] = [
    {
      id: 'je-sale',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1001',
      date: '2026-12-10',
      period: '2026-12',
      memo: 'Sold Coffee Beans',
      reference: 'CB-01',
      source: 'inventory_adjust',
      status: 'posted',
      reconciled: false,
      totalCents: 240000,
      lines: saleLines,
    },
    {
      id: 'je-use',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1002',
      date: '2026-12-10',
      period: '2026-12',
      memo: 'Used Coffee Beans',
      reference: 'CB-01',
      source: 'inventory_adjust',
      status: 'posted',
      reconciled: false,
      totalCents: 45000,
      lines: useLines,
    },
  ];

  const cf = computeCashFlowStatement(accounts, entries, '2026-12');
  assert.equal(cf.operatingCents, 150000);
  assert.equal(cf.investingCents, 0);

  const pnl = computeIncomeStatement(accounts, entries, '2026-12');
  assert.equal(pnl.totalRevenueCents, 150000);
  assert.equal(pnl.totalExpenseCents, 135000);
  assert.equal(pnl.netIncomeCents, 15000);
});

test('selling or disposing fixed assets balances cost, proceeds, gain/loss, and investing cash flow', () => {
  const accounts = createCleanAccounts('test-user');
  const bank = accounts.find((a) => a.code === '1020')!;
  const fixedAssetAcc = accounts.find((a) => a.code === '1500')!;
  const gainAcc = accounts.find((a) => a.code === '4020')!;
  const lossAcc = accounts.find((a) => a.code === '5060')!;

  // Sold below cost (₱30,000 cost, sold for ₱22,000 -> ₱8,000 loss)
  const lossLines = buildFixedAssetSaleLines({
    assetName: 'Laptop',
    costCents: 3000000,
    salePriceCents: 2200000,
    fixedAssetAcc,
    depositAcc: bank,
    gainAcc,
    lossAcc,
  });
  const lossCheck = validateJournalEntryLines(lossLines, accounts, 'PHP');
  assert.equal(lossCheck.valid, true);
  assert.equal(lossCheck.totalDebitCents, 3000000);

  // Sold above cost (₱30,000 cost, sold for ₱35,000 -> ₱5,000 profit)
  const gainLines = buildFixedAssetSaleLines({
    assetName: 'Camera',
    costCents: 3000000,
    salePriceCents: 3500000,
    fixedAssetAcc,
    depositAcc: bank,
    gainAcc,
    lossAcc,
  });
  const gainCheck = validateJournalEntryLines(gainLines, accounts, 'PHP');
  assert.equal(gainCheck.valid, true);
  assert.equal(gainCheck.totalDebitCents, 3500000);

  // Written off for ₱0
  const writeOffLines = buildFixedAssetSaleLines({
    assetName: 'Broken Chair',
    costCents: 500000,
    salePriceCents: 0,
    fixedAssetAcc,
    depositAcc: bank,
    gainAcc,
    lossAcc,
  });
  assert.equal(validateJournalEntryLines(writeOffLines, accounts, 'PHP').valid, true);

  const cf = computeCashFlowStatement(
    accounts,
    [
      {
        id: 'je-fa-sale',
        ownerId: 'test-user',
        entryNumber: 'JE-2026-1003',
        date: '2026-12-10',
        period: '2026-12',
        memo: 'Sold Laptop',
        reference: 'FA-1',
        source: 'asset_purchase',
        status: 'posted',
        reconciled: false,
        totalCents: 3000000,
        lines: lossLines,
      },
    ],
    '2026-12',
  );
  assert.equal(cf.investingCents, 2200000);
});

test('rolling period helpers handle Dec 2026 -> Jan 2027 rollover cleanly', () => {
  const dec2026 = new Date(2026, 11, 10);
  assert.equal(getCurrentPeriod(dec2026), '2026-12');
  assert.deepEqual(buildRollingPeriods(dec2026), ['2026-10', '2026-11', '2026-12', '2027-01']);
  assert.equal(getDefaultDateForPeriod('2026-12', dec2026), '2026-12-10');
  assert.equal(getDefaultDateForPeriod('2027-01', dec2026), '2027-01-01');

  const jan2027 = new Date(2027, 0, 15);
  assert.equal(getCurrentPeriod(jan2027), '2027-01');
  assert.deepEqual(buildRollingPeriods(jan2027), ['2026-11', '2026-12', '2027-01', '2027-02']);
  assert.equal(getDefaultDateForPeriod('2027-01', jan2027), '2027-01-15');

  assert.equal(shiftPeriod('2026-12', 1), '2027-01');
  assert.equal(shiftPeriod('2027-01', -1), '2026-12');
});

test('getDateForPeriodAndDay clamps due days cleanly across short months like February', () => {
  assert.equal(getDateForPeriodAndDay('2027-02', 31), '2027-02-28');
  assert.equal(getDateForPeriodAndDay('2028-02', 31), '2028-02-29'); // leap year
  assert.equal(getDateForPeriodAndDay('2026-12', 15), '2026-12-15');
  assert.equal(getDateForPeriodAndDay('2026-12', 0), '2026-12-01');
});

test('computeMonthlyDepreciationBatch and fixed asset sale with accumulated depreciation balance cleanly', () => {
  const accounts = createCleanAccounts('test-user');
  const bank = accounts.find((a) => a.code === '1020')!;
  const fixedAssetAcc = accounts.find((a) => a.code === '1500')!;
  const gainAcc = accounts.find((a) => a.code === '4020')!;
  const lossAcc = accounts.find((a) => a.code === '5060')!;

  const assets: FixedAsset[] = [
    {
      id: 'fa-printer',
      ownerId: 'test-user',
      name: 'Printer',
      category: 'Equipment',
      purchaseDate: '2026-12-01',
      costCents: 1200000, // ₱12,000
      usefulLifeMonths: 12,
      salvageValueCents: 0,
      accumulatedDepCents: 0,
      status: 'active',
      notes: '',
    },
    {
      id: 'fa-old',
      ownerId: 'test-user',
      name: 'Old Desk',
      category: 'Furniture',
      purchaseDate: '2024-01-01',
      costCents: 500000,
      usefulLifeMonths: 12,
      salvageValueCents: 0,
      accumulatedDepCents: 500000, // fully depreciated
      status: 'active',
      notes: '',
    },
  ];

  const batch = computeMonthlyDepreciationBatch(assets);
  assert.equal(batch.items.length, 1);
  assert.equal(batch.items[0].assetId, 'fa-printer');
  assert.equal(batch.items[0].chargeCents, 100000); // ₱1,000/mo
  assert.equal(batch.totalChargeCents, 100000);

  // Selling Printer after ₱1,000 accumulated depreciation (carrying value = ₱11,000) for ₱11,500 -> ₱500 profit
  const saleLines = buildFixedAssetSaleLines({
    assetName: 'Printer',
    costCents: 1200000,
    accumulatedDepCents: 100000,
    salePriceCents: 1150000,
    fixedAssetAcc,
    depositAcc: bank,
    gainAcc,
    lossAcc,
  });
  const check = validateJournalEntryLines(saleLines, accounts, 'PHP');
  assert.equal(check.valid, true);
  assert.equal(check.totalDebitCents, 1150000);
});

test('buildWorkspaceBackupPayload and parseWorkspaceBackupJson round-trip and reject invalid JSON', () => {
  const ws = createFreshWorkspace('user-a');
  ws.accounts = ws.accounts.filter((a) => a.code !== '5080'); // simulate older backup missing 5080
  ws.recurringBills = [
    {
      id: 'rb-1',
      ownerId: 'user-a',
      name: 'Internet Fiber',
      dueDay: 15,
      amountCents: 189900,
      targetAccountId: 'acc-5030',
      paymentAccountId: 'acc-1020',
      notes: '',
      isActive: true,
      lastLoggedPeriod: '',
    },
  ];

  const payload = buildWorkspaceBackupPayload(ws);
  assert.equal(payload.app, 'GitBooks');

  const restored = parseWorkspaceBackupJson(JSON.stringify(payload), 'user-b');
  assert.equal(restored.ok, true);
  if (restored.ok) {
    assert.equal(restored.workspace.accounts.some((a) => a.code === '5080'), true);
    assert.equal(restored.workspace.recurringBills?.[0]?.ownerId, 'user-b');
    assert.equal(restored.workspace.recurringBills?.[0]?.name, 'Internet Fiber');
  }

  const invalid = parseWorkspaceBackupJson('{"not":"valid"}', 'user-b');
  assert.equal(invalid.ok, false);
});

test('receivables summary, per-client balance grouping, overdue check, and balanced journal entries', () => {
  const accounts = createCleanAccounts('test-user');
  const receivableAcc = accounts.find((a) => a.code === '1200')!;
  const otherIncomeAcc = accounts.find((a) => a.code === '4020')!;
  const bankAcc = accounts.find((a) => a.code === '1020')!;

  const items: ReceivableItem[] = [
    {
      id: 'ar-1',
      ownerId: 'test-user',
      clientName: 'Maria Santos',
      description: 'Website Design',
      issueDate: '2026-12-01',
      dueDate: '2026-12-10', // overdue as of 2026-12-13
      amountCents: 500000,
      paidCents: 200000,
      status: 'partial',
      notes: '',
    },
    {
      id: 'ar-2',
      ownerId: 'test-user',
      clientName: 'maria santos',
      description: 'SEO Audit',
      issueDate: '2026-12-05',
      dueDate: '2026-12-20',
      amountCents: 300000,
      paidCents: 0,
      status: 'unpaid',
      notes: '',
    },
    {
      id: 'ar-3',
      ownerId: 'test-user',
      clientName: 'Juan Dela Cruz',
      description: 'Cash Advance',
      issueDate: '2026-12-02',
      dueDate: '',
      amountCents: 400000,
      paidCents: 400000,
      status: 'paid',
      notes: '',
    },
  ];

  assert.equal(isReceivableOverdue(items[0], '2026-12-13'), true);
  assert.equal(isReceivableOverdue(items[1], '2026-12-13'), false);
  assert.equal(isReceivableOverdue(items[2], '2026-12-13'), false);

  const summary = computeReceivableSummary(items, '2026-12-13');
  assert.equal(summary.totalBilledCents, 1200000);
  assert.equal(summary.totalPaidCents, 600000);
  assert.equal(summary.totalOutstandingCents, 600000);
  assert.equal(summary.openCount, 2);
  assert.equal(summary.overdueCount, 1);
  assert.equal(summary.clientCount, 1); // Only Maria Santos still owes money

  const byClient = computeClientReceivableBalances(items, '2026-12-13');
  assert.equal(byClient.length, 2);
  assert.equal(byClient[0].clientName, 'Maria Santos');
  assert.equal(byClient[0].remainingCents, 600000);
  assert.equal(byClient[0].openCount, 2);
  assert.equal(byClient[0].overdueCount, 1);
  assert.equal(byClient[0].earliestDueDate, '2026-12-10');
  assert.equal(byClient[1].clientName, 'Juan Dela Cruz');
  assert.equal(byClient[1].remainingCents, 0);

  const createLines = buildReceivableCreateLines({
    clientName: 'Maria Santos',
    description: 'Website Design',
    amountCents: 500000,
    receivableAcc,
    creditAcc: otherIncomeAcc,
  });
  assert.equal(validateJournalEntryLines(createLines, accounts, 'PHP').valid, true);

  const payLines = buildReceivablePaymentLines({
    clientName: 'Maria Santos',
    description: 'Website Design',
    paymentCents: 200000,
    depositAcc: bankAcc,
    receivableAcc,
  });
  assert.equal(validateJournalEntryLines(payLines, accounts, 'PHP').valid, true);

  const entries: JournalEntry[] = [
    {
      id: 'je-ar-1',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1001',
      date: '2026-12-01',
      period: '2026-12',
      memo: 'Receivable: Maria Santos',
      reference: 'AR-1',
      source: 'receivable',
      status: 'posted',
      reconciled: false,
      totalCents: 500000,
      lines: createLines,
    },
    {
      id: 'je-ar-pay-1',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1002',
      date: '2026-12-06',
      period: '2026-12',
      memo: 'Payment from Maria Santos',
      reference: 'PAY-1',
      source: 'receivable',
      status: 'posted',
      reconciled: false,
      totalCents: 200000,
      lines: payLines,
    },
  ];

  // Cash collected from receivables counts as Operating Cash Flow, and 1200 equals remaining ₱3,000
  const cf = computeCashFlowStatement(accounts, entries, '2026-12');
  assert.equal(cf.operatingCents, 200000);
  assert.equal(cf.investingCents, 0);
  const tb = computeTrialBalance(accounts, entries, { upToPeriod: '2026-12' });
  const row1200 = tb.rows.find((r) => r.code === '1200')!;
  assert.equal(row1200.netBalanceCents, 300000);

  // Backup and sync summary include receivables
  const ws = createFreshWorkspace('user-a');
  ws.receivables = items;
  assert.equal(summarizeUnsyncedLocalData(ws).receivableCount, 3);
  const backup = buildWorkspaceBackupPayload(ws);
  const parsed = parseWorkspaceBackupJson(JSON.stringify(backup), 'user-b');
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.workspace.receivables?.length, 3);
    assert.equal(parsed.workspace.receivables?.[0]?.ownerId, 'user-b');
  }
});

test('extractReceivableActivity tracks loans (cash out), invoices, and payments received cleanly', () => {
  const accounts = createCleanAccounts('test-user');
  const cashAcc = accounts.find((a) => a.code === '1010')!;
  const bankAcc = accounts.find((a) => a.code === '1020')!;
  const receivableAcc = accounts.find((a) => a.code === '1200')!;
  const incomeAcc = accounts.find((a) => a.code === '4020')!;

  const loanLines = buildReceivableCreateLines({
    clientName: 'Pedro Reyes',
    description: 'Cash borrowed',
    amountCents: 200000,
    receivableAcc,
    creditAcc: cashAcc,
  });
  const invoiceLines = buildReceivableCreateLines({
    clientName: 'Ana Lim',
    description: 'Design work',
    amountCents: 300000,
    receivableAcc,
    creditAcc: incomeAcc,
  });
  const payLines = buildReceivablePaymentLines({
    clientName: 'Pedro Reyes',
    description: 'Cash borrowed',
    paymentCents: 50000,
    depositAcc: bankAcc,
    receivableAcc,
  });

  const entries: JournalEntry[] = [
    {
      id: 'je-loan',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1001',
      date: '2026-12-10',
      period: '2026-12',
      memo: 'Receivable: Pedro Reyes — Cash borrowed',
      reference: 'AR-PEDRO REYES',
      source: 'receivable',
      status: 'posted',
      reconciled: false,
      totalCents: 200000,
      lines: loanLines,
    },
    {
      id: 'je-inv',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1002',
      date: '2026-12-11',
      period: '2026-12',
      memo: 'Receivable: Ana Lim — Design work',
      reference: 'AR-ANA LIM',
      source: 'receivable',
      status: 'posted',
      reconciled: false,
      totalCents: 300000,
      lines: invoiceLines,
    },
    {
      id: 'je-pay',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1003',
      date: '2026-12-14',
      period: '2026-12',
      memo: 'Payment from Pedro Reyes: Cash borrowed — 1st installment',
      reference: 'PAY-PEDRO REYES',
      source: 'receivable',
      status: 'posted',
      reconciled: false,
      totalCents: 50000,
      lines: payLines,
    },
    {
      id: 'je-void',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1004',
      date: '2026-12-14',
      period: '2026-12',
      memo: 'Payment from Pedro Reyes: Voided mistake',
      reference: 'PAY-PEDRO REYES',
      source: 'receivable',
      status: 'voided',
      reconciled: false,
      totalCents: 50000,
      lines: payLines,
    },
  ];

  // Lending cash does not count as income; only Ana Lim's invoice counts as revenue
  const pnl = computeIncomeStatement(accounts, entries, '2026-12');
  assert.equal(pnl.totalRevenueCents, 300000);

  const activity = extractReceivableActivity(entries, accounts);
  assert.equal(activity.length, 3);
  assert.equal(activity[0].kind, 'payment');
  assert.equal(activity[0].clientLabel, 'Pedro Reyes');
  assert.equal(activity[0].counterAccountLabel, '1020 · Bank Checking');
  assert.equal(activity[0].amountCents, 50000);

  assert.equal(activity[1].kind, 'charge');
  assert.equal(activity[1].clientLabel, 'Ana Lim');
  assert.equal(activity[1].counterAccountLabel, '4020 · Other Income');

  assert.equal(activity[2].kind, 'loan');
  assert.equal(activity[2].clientLabel, 'Pedro Reyes');
  assert.equal(activity[2].counterAccountLabel, '1010 · Cash on Hand');
});

test('findReceivablePaymentRollback restores partial and full balances for linked and legacy payment entries', () => {
  const accounts = createCleanAccounts('test-user');
  const bankAcc = accounts.find((a) => a.code === '1020')!;
  const receivableAcc = accounts.find((a) => a.code === '1200')!;

  const receivables: ReceivableItem[] = [
    {
      id: 'ar-maria-1',
      ownerId: 'test-user',
      clientName: 'Maria Santos',
      description: 'Cash loan',
      issueDate: '2026-12-10',
      dueDate: '',
      amountCents: 250000,
      paidCents: 100000,
      status: 'partial',
      notes: '',
    },
    {
      id: 'ar-pedro-2',
      ownerId: 'test-user',
      clientName: 'Pedro Reyes',
      description: 'Website invoice',
      issueDate: '2026-12-11',
      dueDate: '',
      amountCents: 150000,
      paidCents: 150000,
      status: 'paid',
      notes: '',
    },
  ];

  // 1. Linked ID (je-ar-pay-<receivableId>--<suffix>)
  const linkedEntry: JournalEntry = {
    id: 'je-ar-pay-ar-maria-1--m9abc123',
    ownerId: 'test-user',
    entryNumber: 'JE-2026-1005',
    date: '2026-12-14',
    period: '2026-12',
    memo: 'Payment from Maria Santos: Cash loan — GCash',
    reference: 'PAY-MARIA SANTOS',
    source: 'receivable',
    status: 'posted',
    reconciled: false,
    totalCents: 100000,
    lines: buildReceivablePaymentLines({
      clientName: 'Maria Santos',
      description: 'Cash loan',
      paymentCents: 100000,
      depositAcc: bankAcc,
      receivableAcc,
    }),
  };

  const rb1 = findReceivablePaymentRollback({
    entry: linkedEntry,
    receivables,
    accounts,
  });
  assert.ok(rb1);
  assert.equal(rb1.receivableId, 'ar-maria-1');
  assert.equal(rb1.rollbackCents, 100000);
  assert.equal(rb1.nextPaidCents, 0);
  assert.equal(rb1.nextStatus, 'unpaid');

  // 2. Legacy ID without embedded receivableId, matched via memo & credit line
  const legacyPartialEntry: JournalEntry = {
    id: 'je-ar-pay-legacy999',
    ownerId: 'test-user',
    entryNumber: 'JE-2026-1006',
    date: '2026-12-14',
    period: '2026-12',
    memo: 'Payment from Pedro Reyes: Website invoice — 2nd payment',
    reference: 'PAY-PEDRO REYES',
    source: 'receivable',
    status: 'posted',
    reconciled: false,
    totalCents: 50000,
    lines: buildReceivablePaymentLines({
      clientName: 'Pedro Reyes',
      description: 'Website invoice',
      paymentCents: 50000,
      depositAcc: bankAcc,
      receivableAcc,
    }),
  };

  const rb2 = findReceivablePaymentRollback({
    entry: legacyPartialEntry,
    receivables,
    accounts,
  });
  assert.ok(rb2);
  assert.equal(rb2.receivableId, 'ar-pedro-2');
  assert.equal(rb2.rollbackCents, 50000);
  assert.equal(rb2.nextPaidCents, 100000);
  assert.equal(rb2.nextStatus, 'partial');
});

test('findUnappliedVoidedPaymentRollbacks recovers balances from previously voided payments without double-counting', () => {
  const accounts = createCleanAccounts('test-user');
  const cashAcc = accounts.find((a) => a.code === '1010')!;
  const receivableAcc = accounts.find((a) => a.code === '1200')!;

  const receivables: ReceivableItem[] = [
    {
      id: 'ar-1',
      ownerId: 'test-user',
      clientName: 'Maria Santos',
      description: 'Cash loan',
      issueDate: '2026-12-10',
      dueDate: '',
      amountCents: 200000,
      paidCents: 50000,
      status: 'partial',
      notes: '',
    },
  ];

  const entries: JournalEntry[] = [
    {
      id: 'je-ar-1',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1001',
      date: '2026-12-10',
      period: '2026-12',
      memo: 'Receivable: Maria Santos — Cash loan',
      reference: 'AR-MARIA SANTOS',
      source: 'receivable',
      status: 'posted',
      reconciled: false,
      totalCents: 200000,
      lines: buildReceivableCreateLines({
        clientName: 'Maria Santos',
        description: 'Cash loan',
        amountCents: 200000,
        receivableAcc,
        creditAcc: cashAcc,
      }),
    },
    {
      id: 'je-ar-pay-oldvoid',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-1002',
      date: '2026-12-13',
      period: '2026-12',
      memo: 'Payment from Maria Santos: Cash loan',
      reference: 'PAY-MARIA SANTOS',
      source: 'receivable',
      status: 'voided',
      reconciled: false,
      totalCents: 50000,
      lines: buildReceivablePaymentLines({
        clientName: 'Maria Santos',
        description: 'Cash loan',
        paymentCents: 50000,
        depositAcc: cashAcc,
        receivableAcc,
      }),
    },
  ];

  const rollbacks = findUnappliedVoidedPaymentRollbacks({
    entries,
    receivables,
    accounts,
  });
  assert.equal(rollbacks.length, 1);
  assert.equal(rollbacks[0].receivableId, 'ar-1');
  assert.equal(rollbacks[0].rollbackCents, 50000);
  assert.equal(rollbacks[0].nextPaidCents, 0);
  assert.equal(rollbacks[0].nextStatus, 'unpaid');

  // Once applied, list matches books (diff == 0) so no further rollbacks are suggested
  const afterRestore: ReceivableItem[] = [
    { ...receivables[0], paidCents: 0, status: 'unpaid' },
  ];
  const emptyAfter = findUnappliedVoidedPaymentRollbacks({
    entries,
    receivables: afterRestore,
    accounts,
  });
  assert.equal(emptyAfter.length, 0);
});

test('cost center filtering scopes Income Statement, Cash Flow, and Budgets including unassigned', () => {
  const accounts = createCleanAccounts('test-user');
  const entries: JournalEntry[] = [
    {
      id: 'je-cc-1',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-2001',
      date: '2026-12-02',
      period: '2026-12',
      memo: 'Main branch sale',
      reference: 'M-1',
      source: 'quick_income',
      status: 'posted',
      reconciled: false,
      totalCents: 1000000,
      costCenterId: 'cc-main',
      lines: [
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 1000000, creditCents: 0, memo: '' },
        { accountId: 'acc-4020', accountCode: '4020', accountName: 'Other Income', debitCents: 0, creditCents: 1000000, memo: '' },
      ],
    },
    {
      id: 'je-cc-2',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-2002',
      date: '2026-12-03',
      period: '2026-12',
      memo: 'Branch B rent',
      reference: 'B-1',
      source: 'quick_expense',
      status: 'posted',
      reconciled: false,
      totalCents: 300000,
      costCenterId: 'cc-b',
      lines: [
        { accountId: 'acc-5010', accountCode: '5010', accountName: 'Rent & Housing', debitCents: 300000, creditCents: 0, memo: '' },
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 0, creditCents: 300000, memo: '' },
      ],
    },
    {
      id: 'je-cc-3',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-2003',
      date: '2026-12-04',
      period: '2026-12',
      memo: 'Unassigned groceries',
      reference: 'U-1',
      source: 'quick_expense',
      status: 'posted',
      reconciled: false,
      totalCents: 150000,
      lines: [
        { accountId: 'acc-5020', accountCode: '5020', accountName: 'Food & Groceries', debitCents: 150000, creditCents: 0, memo: '' },
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 0, creditCents: 150000, memo: '' },
      ],
    },
  ];

  const mainPnl = computeIncomeStatement(accounts, entries, '2026-12', { costCenterId: 'cc-main' });
  assert.equal(mainPnl.totalRevenueCents, 1000000);
  assert.equal(mainPnl.totalExpenseCents, 0);

  const branchBPnl = computeIncomeStatement(accounts, entries, '2026-12', { costCenterId: 'cc-b' });
  assert.equal(branchBPnl.totalRevenueCents, 0);
  assert.equal(branchBPnl.totalExpenseCents, 300000);

  const unassignedPnl = computeIncomeStatement(accounts, entries, '2026-12', {
    costCenterId: '__unassigned__',
  });
  assert.equal(unassignedPnl.totalExpenseCents, 150000);

  const mainCf = computeCashFlowStatement(accounts, entries, '2026-12', { costCenterId: 'cc-main' });
  assert.equal(mainCf.operatingCents, 1000000);

  const budgets: Budget[] = [
    {
      id: 'b-main',
      ownerId: 'test-user',
      period: '2026-12',
      accountId: 'acc-5010',
      accountCode: '5010',
      accountName: 'Rent & Housing',
      limitCents: 500000,
      alertThresholdPct: 80,
      costCenterId: 'cc-b',
    },
    {
      id: 'b-none',
      ownerId: 'test-user',
      period: '2026-12',
      accountId: 'acc-5020',
      accountCode: '5020',
      accountName: 'Food & Groceries',
      limitCents: 400000,
      alertThresholdPct: 80,
    },
  ];

  const onlyBranchB = computeBudgetProgress(budgets, accounts, entries, '2026-12', {
    costCenterId: 'cc-b',
  });
  assert.equal(onlyBranchB.length, 1);
  assert.equal(onlyBranchB[0].actualCents, 300000);

  const onlyUnassigned = computeBudgetProgress(budgets, accounts, entries, '2026-12', {
    costCenterId: '__unassigned__',
  });
  assert.equal(onlyUnassigned.length, 1);
  assert.equal(onlyUnassigned[0].actualCents, 150000);
});

test('payables summary, vendor grouping, void rollback, and recovery match books cleanly', () => {
  const accounts = createCleanAccounts('test-user');
  const bankAcc = accounts.find((a) => a.code === '1020')!;
  const expAcc = accounts.find((a) => a.code === '5030')!;
  const apAcc = accounts.find((a) => a.code === '2100')!;
  const loanAcc = accounts.find((a) => a.code === '2200')!;

  const payables: PayableItem[] = [
    {
      id: 'ap-1',
      ownerId: 'test-user',
      vendorName: 'Meralco Supply',
      description: 'December electric bill',
      issueDate: '2026-12-01',
      dueDate: '2026-12-10',
      amountCents: 500000,
      paidCents: 200000,
      status: 'partial',
      notes: '',
      liabilityAccountCode: '2100',
    },
    {
      id: 'ap-2',
      ownerId: 'test-user',
      vendorName: 'meralco supply',
      description: 'Warehouse meter',
      issueDate: '2026-12-05',
      dueDate: '2026-12-28',
      amountCents: 150000,
      paidCents: 0,
      status: 'unpaid',
      notes: '',
      liabilityAccountCode: '2100',
    },
    {
      id: 'ap-3',
      ownerId: 'test-user',
      vendorName: 'BDO Loan',
      description: 'Short-term cash loan',
      issueDate: '2026-12-02',
      dueDate: '2027-01-15',
      amountCents: 1000000,
      paidCents: 1000000,
      status: 'paid',
      notes: '',
      liabilityAccountCode: '2200',
    },
  ];

  assert.equal(isPayableOverdue(payables[0], '2026-12-15'), true);
  assert.equal(isPayableOverdue(payables[1], '2026-12-15'), false);
  assert.equal(isPayableOverdue(payables[2], '2026-12-15'), false);

  const summary = computePayableSummary(payables, '2026-12-15');
  assert.equal(summary.totalBilledCents, 1650000);
  assert.equal(summary.totalPaidCents, 1200000);
  assert.equal(summary.totalOutstandingCents, 450000);
  assert.equal(summary.openCount, 2);
  assert.equal(summary.overdueCount, 1);
  assert.equal(summary.vendorCount, 1);

  const byVendor = computeVendorPayableBalances(payables, '2026-12-15');
  assert.equal(byVendor.length, 2);
  assert.equal(byVendor[0].remainingCents, 450000);
  assert.equal(byVendor[0].earliestDueDate, '2026-12-10');

  const billLines = buildPayableCreateLines({
    vendorName: 'Meralco Supply',
    description: 'December electric bill',
    amountCents: 500000,
    debitAcc: expAcc,
    payableAcc: apAcc,
  });
  assert.equal(validateJournalEntryLines(billLines, accounts, 'PHP').valid, true);

  const loanLines = buildPayableCreateLines({
    vendorName: 'BDO Loan',
    description: 'Working capital loan',
    amountCents: 1000000,
    debitAcc: bankAcc,
    payableAcc: loanAcc,
  });
  assert.equal(validateJournalEntryLines(loanLines, accounts, 'PHP').valid, true);

  const payLines = buildPayablePaymentLines({
    vendorName: 'Meralco Supply',
    description: 'December electric bill',
    paymentCents: 200000,
    payableAcc: apAcc,
    paymentAcc: bankAcc,
  });
  assert.equal(validateJournalEntryLines(payLines, accounts, 'PHP').valid, true);

  const entries: JournalEntry[] = [
    {
      id: 'je-ap-bill',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-3001',
      date: '2026-12-01',
      period: '2026-12',
      memo: 'Payable: Meralco Supply — December electric bill',
      reference: 'AP-MERALCO',
      source: 'payable',
      status: 'posted',
      reconciled: false,
      totalCents: 500000,
      lines: billLines,
    },
    {
      id: 'je-ap-loan',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-3002',
      date: '2026-12-02',
      period: '2026-12',
      memo: 'Payable: BDO Loan — Working capital loan',
      reference: 'AP-BDO',
      source: 'payable',
      status: 'posted',
      reconciled: false,
      totalCents: 1000000,
      lines: loanLines,
    },
    {
      id: 'je-ap-pay-ap-1--abc123',
      ownerId: 'test-user',
      entryNumber: 'JE-2026-3003',
      date: '2026-12-08',
      period: '2026-12',
      memo: 'Paid payable to Meralco Supply: December electric bill',
      reference: 'APPAY-MERALCO',
      source: 'payable_payment',
      status: 'voided',
      reconciled: false,
      totalCents: 200000,
      lines: payLines,
    },
  ];

  const activity = extractPayableActivity(entries, accounts);
  assert.equal(activity.length, 2);
  assert.equal(activity[0].kind, 'loan');
  assert.equal(activity[1].kind, 'bill');

  const rb = findPayablePaymentRollback({
    entry: entries[2],
    payables,
    accounts,
  });
  assert.ok(rb);
  assert.equal(rb.payableId, 'ap-1');
  assert.equal(rb.rollbackCents, 200000);
  assert.equal(rb.nextPaidCents, 0);
  assert.equal(rb.nextStatus, 'unpaid');

  const recoveryPayables: PayableItem[] = [
    { ...payables[0], amountCents: 500000, paidCents: 200000, status: 'partial' },
  ];
  const recoveryEntries: JournalEntry[] = [entries[0], entries[2]];
  const unapplied = findUnappliedVoidedPayableRollbacks({
    entries: recoveryEntries,
    payables: recoveryPayables,
    accounts,
  });
  assert.equal(unapplied.length, 1);
  assert.equal(unapplied[0].payableId, 'ap-1');
  assert.equal(unapplied[0].rollbackCents, 200000);
});

test('aging report classifies current, 1-30, 31-60, 61-90, and 90+ overdue buckets accurately', () => {
  const receivables: ReceivableItem[] = [
    { id: 'r0', ownerId: 'u', clientName: 'C0', description: 'Future', issueDate: '2026-12-01', dueDate: '2026-12-25', amountCents: 10000, paidCents: 0, status: 'unpaid', notes: '' },
    { id: 'r1', ownerId: 'u', clientName: 'C1', description: '15d late', issueDate: '2026-11-01', dueDate: '2026-12-01', amountCents: 20000, paidCents: 0, status: 'unpaid', notes: '' },
    { id: 'r2', ownerId: 'u', clientName: 'C2', description: '45d late', issueDate: '2026-10-01', dueDate: '2026-11-01', amountCents: 30000, paidCents: 0, status: 'unpaid', notes: '' },
    { id: 'r3', ownerId: 'u', clientName: 'C3', description: '75d late', issueDate: '2026-09-01', dueDate: '2026-10-02', amountCents: 40000, paidCents: 0, status: 'unpaid', notes: '' },
    { id: 'r4', ownerId: 'u', clientName: 'C4', description: '100d late', issueDate: '2026-08-01', dueDate: '2026-09-07', amountCents: 50000, paidCents: 10000, status: 'partial', notes: '' },
    { id: 'r5', ownerId: 'u', clientName: 'C5', description: 'Paid', issueDate: '2026-08-01', dueDate: '2026-08-15', amountCents: 99999, paidCents: 99999, status: 'paid', notes: '' },
  ];
  const payables: PayableItem[] = [
    { id: 'p1', ownerId: 'u', vendorName: 'V1', description: '10d late', issueDate: '2026-11-20', dueDate: '2026-12-06', amountCents: 25000, paidCents: 5000, status: 'partial', notes: '' },
  ];

  const report = computeAgingReport(receivables, payables, '2026-12-16');
  assert.equal(report.receivables.currentCents, 10000);
  assert.equal(report.receivables.days1To30Cents, 20000);
  assert.equal(report.receivables.days31To60Cents, 30000);
  assert.equal(report.receivables.days61To90Cents, 40000);
  assert.equal(report.receivables.days90PlusCents, 40000);
  assert.equal(report.receivables.totalCents, 140000);
  assert.equal(report.receivables.rows[0].id, 'r4');

  assert.equal(report.payables.days1To30Cents, 20000);
  assert.equal(report.payables.totalCents, 20000);
});

test('date-range bounds and income comparison compute YTD, deltas, and percentages', () => {
  assert.deepEqual(getPeriodBounds('2026-12'), { startDate: '2026-12-01', endDate: '2026-12-31' });
  assert.deepEqual(getPeriodBounds('2028-02'), { startDate: '2028-02-01', endDate: '2028-02-29' });
  assert.deepEqual(getYtdBounds('2026-12'), { startDate: '2026-01-01', endDate: '2026-12-31' });

  const accounts = createCleanAccounts('test-user');
  const entries: JournalEntry[] = [
    {
      id: 'je-nov',
      ownerId: 'test-user',
      entryNumber: 'JE-1',
      date: '2026-11-10',
      period: '2026-11',
      memo: 'Nov salary',
      reference: '',
      source: 'quick_income',
      status: 'posted',
      reconciled: false,
      totalCents: 4000000,
      lines: [
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 4000000, creditCents: 0, memo: '' },
        { accountId: 'acc-4010', accountCode: '4010', accountName: 'Salary & Wages', debitCents: 0, creditCents: 4000000, memo: '' },
      ],
    },
    {
      id: 'je-dec',
      ownerId: 'test-user',
      entryNumber: 'JE-2',
      date: '2026-12-10',
      period: '2026-12',
      memo: 'Dec salary',
      reference: '',
      source: 'quick_income',
      status: 'posted',
      reconciled: false,
      totalCents: 5000000,
      lines: [
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 5000000, creditCents: 0, memo: '' },
        { accountId: 'acc-4010', accountCode: '4010', accountName: 'Salary & Wages', debitCents: 0, creditCents: 5000000, memo: '' },
      ],
    },
    {
      id: 'je-dec-exp',
      ownerId: 'test-user',
      entryNumber: 'JE-3',
      date: '2026-12-12',
      period: '2026-12',
      memo: 'Dec rent',
      reference: '',
      source: 'quick_expense',
      status: 'posted',
      reconciled: false,
      totalCents: 1000000,
      lines: [
        { accountId: 'acc-5010', accountCode: '5010', accountName: 'Rent & Housing', debitCents: 1000000, creditCents: 0, memo: '' },
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank Checking', debitCents: 0, creditCents: 1000000, memo: '' },
      ],
    },
  ];

  const dec = computeIncomeStatement(accounts, entries, '2026-12');
  const nov = computeIncomeStatement(accounts, entries, '2026-11');
  const cmp = computeIncomeComparison(dec, nov);

  assert.equal(cmp.revenueLines[0].deltaCents, 1000000);
  assert.equal(cmp.revenueLines[0].deltaPct, 25);
  assert.equal(cmp.expenseLines[0].previousCents, 0);
  assert.equal(cmp.expenseLines[0].deltaPct, null);
  assert.equal(cmp.netIncomeDeltaCents, 0);
  assert.equal(cmp.netIncomeDeltaPct, 0);

  const ytd = computeIncomeStatement(accounts, entries, '2026-12', getYtdBounds('2026-12'));
  assert.equal(ytd.totalRevenueCents, 9000000);
  assert.equal(ytd.totalExpenseCents, 1000000);
});

test('syncHelpers backup and unsynced summary include costCenters, payables, contacts, and entryTemplates', () => {
  const ws = createFreshWorkspace('user-a');
  ws.costCenters = [{ id: 'cc-1', ownerId: 'user-a', code: 'MAIN', name: 'Main Branch', kind: 'branch', isActive: true, notes: '' }];
  ws.payables = [{ id: 'ap-1', ownerId: 'user-a', vendorName: 'Acme', description: 'Supplies', issueDate: '2026-12-01', dueDate: '2026-12-15', amountCents: 100000, paidCents: 0, status: 'unpaid', notes: '' }];
  ws.contacts = [{ id: 'ct-1', ownerId: 'user-a', name: 'Acme', kind: 'supplier', phone: '0917', email: '', address: '', paymentTerms: 'Net 15', notes: '' }];
  ws.entryTemplates = [{ id: 'tpl-1', ownerId: 'user-a', name: 'Monthly Rent', mode: 'quick_expense', memo: 'Rent', amountCents: 1500000, categoryAccountId: 'acc-5010', paymentAccountId: 'acc-1020', costCenterId: '', reference: '' }];

  const summary = summarizeUnsyncedLocalData(ws);
  assert.equal(summary.costCenterCount, 1);
  assert.equal(summary.payableCount, 1);
  assert.equal(summary.contactCount, 1);
  assert.equal(summary.entryTemplateCount, 1);
  assert.equal(summary.totalCount, 4);

  const payload = buildWorkspaceBackupPayload(ws);
  const restored = parseWorkspaceBackupJson(JSON.stringify(payload), 'user-b');
  assert.equal(restored.ok, true);
  if (restored.ok) {
    assert.equal(restored.workspace.costCenters?.[0]?.ownerId, 'user-b');
    assert.equal(restored.workspace.payables?.[0]?.ownerId, 'user-b');
    assert.equal(restored.workspace.contacts?.[0]?.ownerId, 'user-b');
    assert.equal(restored.workspace.entryTemplates?.[0]?.ownerId, 'user-b');
  }
});



