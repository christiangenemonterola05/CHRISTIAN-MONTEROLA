import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClosingEntry,
  buildCsvString,
  buildFixedAssetSaleLines,
  buildInventorySaleLines,
  buildInventoryUseLines,
  buildReversalEntry,
  buildRollingPeriods,
  computeAuditChecksum,
  computeBalanceSheet,
  computeBudgetProgress,
  computeCashFlowStatement,
  computeFixedAssetSummary,
  computeIncomeStatement,
  computeInventorySummary,
  computeMonthlyDepreciationBatch,
  computeRealTimeCashOutflowCents,
  computeTrialBalance,
  formatMoney,
  getCurrentPeriod,
  getDateForPeriodAndDay,
  getDefaultDateForPeriod,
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
