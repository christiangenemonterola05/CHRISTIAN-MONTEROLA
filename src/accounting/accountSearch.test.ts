import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAndRankAccounts, getRecentAccountIds } from './accountSearch';
import { createCleanAccounts } from './seedData';
import type { JournalEntry } from './types';

test('filterAndRankAccounts filters by code, name, and multi-word query with smart ranking', () => {
  const accounts = createCleanAccounts('u1');

  const byCode = filterAndRankAccounts(accounts, '5020');
  assert.equal(byCode.accounts[0]?.code, '5020');

  const byPrefix = filterAndRankAccounts(accounts, 'food');
  assert.equal(byPrefix.accounts[0]?.code, '5020');

  const byPartial = filterAndRankAccounts(accounts, 'groc');
  assert.equal(byPartial.accounts.length, 1);
  assert.equal(byPartial.accounts[0]?.name, 'Food & Groceries');

  const multiWord = filterAndRankAccounts(accounts, '503 util');
  assert.equal(multiWord.accounts[0]?.code, '5030');

  const empty = filterAndRankAccounts(accounts, 'zzzz-nonexistent');
  assert.equal(empty.accounts.length, 0);
});

test('filterAndRankAccounts recommends accounts from note/description synonyms and floats recent ones', () => {
  const accounts = createCleanAccounts('u1');
  const expenseAccounts = accounts.filter((a) => a.type === 'expense');

  const meralco = filterAndRankAccounts(expenseAccounts, '', {
    hintText: 'Meralco monthly bill',
  });
  assert.equal(meralco.accounts[0]?.code, '5030');
  assert.equal(meralco.recommendedIds.has(meralco.accounts[0]!.id), true);

  const recentOnly = filterAndRankAccounts(expenseAccounts, '', {
    recentAccountIds: ['acc-5040'],
  });
  assert.equal(recentOnly.accounts[0]?.id, 'acc-5040');
  assert.equal(recentOnly.recentIds.has('acc-5040'), true);
});

test('getRecentAccountIds returns most recently posted account IDs without duplicates', () => {
  const entries: JournalEntry[] = [
    {
      id: 'je-1',
      ownerId: 'u1',
      entryNumber: 'JE-1',
      date: '2026-12-01',
      period: '2026-12',
      memo: 'Old entry',
      reference: '',
      source: 'quick_expense',
      status: 'posted',
      reconciled: false,
      totalCents: 1000,
      lines: [
        { accountId: 'acc-5010', accountCode: '5010', accountName: 'Rent', debitCents: 1000, creditCents: 0, memo: '' },
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank', debitCents: 0, creditCents: 1000, memo: '' },
      ],
    },
    {
      id: 'je-2',
      ownerId: 'u1',
      entryNumber: 'JE-2',
      date: '2026-12-10',
      period: '2026-12',
      memo: 'New entry',
      reference: '',
      source: 'quick_expense',
      status: 'posted',
      reconciled: false,
      totalCents: 500,
      lines: [
        { accountId: 'acc-5020', accountCode: '5020', accountName: 'Food', debitCents: 500, creditCents: 0, memo: '' },
        { accountId: 'acc-1020', accountCode: '1020', accountName: 'Bank', debitCents: 0, creditCents: 500, memo: '' },
      ],
    },
    {
      id: 'je-void',
      ownerId: 'u1',
      entryNumber: 'JE-3',
      date: '2026-12-15',
      period: '2026-12',
      memo: 'Voided',
      reference: '',
      source: 'quick_expense',
      status: 'voided',
      reconciled: false,
      totalCents: 500,
      lines: [
        { accountId: 'acc-5030', accountCode: '5030', accountName: 'Utilities', debitCents: 500, creditCents: 0, memo: '' },
        { accountId: 'acc-1010', accountCode: '1010', accountName: 'Cash', debitCents: 0, creditCents: 500, memo: '' },
      ],
    },
  ];

  const recent = getRecentAccountIds(entries);
  assert.deepEqual(recent, ['acc-5020', 'acc-1020', 'acc-5010']);
});
