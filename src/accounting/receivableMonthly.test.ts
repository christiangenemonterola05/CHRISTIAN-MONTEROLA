import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFifoPaymentAllocation,
  computeMonthlyReceivableDeficits,
  formatMonthLabel,
  getReceivableMonthKey,
} from './receivableMonthly';
import type { ReceivableItem } from './types';

function makeItem(overrides: Partial<ReceivableItem> & { id: string }): ReceivableItem {
  return {
    ownerId: 'u1',
    clientName: 'Dan',
    description: 'Item',
    issueDate: '2026-09-01',
    dueDate: '2026-09-30',
    amountCents: 10000,
    paidCents: 0,
    status: 'unpaid',
    notes: '',
    ...overrides,
  };
}

test('formatMonthLabel and getReceivableMonthKey handle valid and invalid dates', () => {
  assert.equal(formatMonthLabel('2026-08'), 'Aug 2026');
  assert.equal(formatMonthLabel('2026-09'), 'Sep 2026');
  assert.equal(formatMonthLabel('undated'), 'Undated');
  assert.equal(getReceivableMonthKey({ issueDate: '2026-09-15' }), '2026-09');
  assert.equal(getReceivableMonthKey({ issueDate: '' }), 'undated');
});

test('computeMonthlyReceivableDeficits separates monthly deficits accurately (Aug & Sep example)', () => {
  const items: ReceivableItem[] = [
    makeItem({
      id: 'aug-def',
      description: 'Aug 2026 Deficit',
      issueDate: '2026-08-31',
      dueDate: '2026-08-31',
      amountCents: 223000,
      paidCents: 0,
    }),
    makeItem({
      id: 'sep-bills',
      description: 'Sep Shared Bills',
      issueDate: '2026-09-01',
      dueDate: '2026-09-30',
      amountCents: 812540,
      paidCents: 0,
    }),
    makeItem({
      id: 'sep-daily',
      description: 'Sep Daily Expenses',
      issueDate: '2026-09-01',
      dueDate: '2026-09-30',
      amountCents: 2529223,
      paidCents: 0,
    }),
    makeItem({
      id: 'sep-inst',
      description: 'Sep Installments',
      issueDate: '2026-09-01',
      dueDate: '2026-09-30',
      amountCents: 4559210,
      paidCents: 0,
    }),
  ];

  const rows = computeMonthlyReceivableDeficits(items, { asOfDate: '2026-09-15' });
  assert.equal(rows.length, 2);

  // Most recent month first
  assert.equal(rows[0].monthKey, '2026-09');
  assert.equal(rows[0].monthLabel, 'Sep 2026');
  assert.equal(rows[0].billedCents, 7900973);
  assert.equal(rows[0].paidCents, 0);
  assert.equal(rows[0].deficitCents, 7900973);
  assert.equal(rows[0].itemCount, 3);
  assert.equal(rows[0].status, 'unpaid');

  assert.equal(rows[1].monthKey, '2026-08');
  assert.equal(rows[1].monthLabel, 'Aug 2026');
  assert.equal(rows[1].billedCents, 223000);
  assert.equal(rows[1].deficitCents, 223000);
  assert.equal(rows[1].status, 'overdue');
});

test('computeFifoPaymentAllocation splits half payment oldest month first (40,619.90)', () => {
  const items: ReceivableItem[] = [
    makeItem({
      id: 'sep-all',
      description: 'Sep 2026 Statement',
      issueDate: '2026-09-01',
      dueDate: '2026-09-30',
      amountCents: 7900973,
      paidCents: 0,
    }),
    makeItem({
      id: 'aug-def',
      description: 'Aug 2026 Deficit',
      issueDate: '2026-08-31',
      dueDate: '2026-08-31',
      amountCents: 223000,
      paidCents: 0,
    }),
  ];

  const plan = computeFifoPaymentAllocation(items, 'dan', 4061990);
  assert.equal(plan.totalOpenCents, 8123973);
  assert.equal(plan.appliedCents, 4061990);
  assert.equal(plan.unappliedCents, 0);
  assert.equal(plan.allocations.length, 2);

  assert.equal(plan.allocations[0].receivableId, 'aug-def');
  assert.equal(plan.allocations[0].appliedCents, 223000);
  assert.equal(plan.allocations[0].afterRemainingCents, 0);
  assert.equal(plan.allocations[0].nextStatus, 'paid');

  assert.equal(plan.allocations[1].receivableId, 'sep-all');
  assert.equal(plan.allocations[1].appliedCents, 3838990);
  assert.equal(plan.allocations[1].afterRemainingCents, 4061983);
  assert.equal(plan.allocations[1].nextStatus, 'partial');

  // Verify updated monthly breakdown keeps Aug paid (0) and Sep deficit (40,619.83)
  const afterItems = items.map((item) => {
    const alloc = plan.allocations.find((a) => a.receivableId === item.id);
    return alloc ? { ...item, paidCents: alloc.nextPaidCents, status: alloc.nextStatus } : item;
  });
  const afterMonths = computeMonthlyReceivableDeficits(afterItems, { asOfDate: '2026-09-15' });
  assert.equal(afterMonths[0].monthKey, '2026-09');
  assert.equal(afterMonths[0].deficitCents, 4061983);
  assert.equal(afterMonths[0].status, 'partial');

  assert.equal(afterMonths[1].monthKey, '2026-08');
  assert.equal(afterMonths[1].deficitCents, 0);
  assert.equal(afterMonths[1].status, 'paid');

  const deficitOnly = computeMonthlyReceivableDeficits(afterItems, {
    asOfDate: '2026-09-15',
    onlyWithDeficit: true,
  });
  assert.equal(deficitOnly.length, 1);
  assert.equal(deficitOnly[0].monthKey, '2026-09');
});

test('computeFifoPaymentAllocation reports unapplied overpayment without dropping cents', () => {
  const items: ReceivableItem[] = [
    makeItem({
      id: 'a',
      clientName: 'Alex',
      issueDate: '2026-08-01',
      amountCents: 10000,
      paidCents: 4000,
    }),
  ];

  const plan = computeFifoPaymentAllocation(items, 'ALEX', 8000);
  assert.equal(plan.totalOpenCents, 6000);
  assert.equal(plan.appliedCents, 6000);
  assert.equal(plan.unappliedCents, 2000);
  assert.equal(plan.allocations[0].nextPaidCents, 10000);
  assert.equal(plan.allocations[0].nextStatus, 'paid');
});

test('computeMonthlyReceivableDeficits isolates different clients and sorts undated last', () => {
  const items: ReceivableItem[] = [
    makeItem({ id: '1', clientName: 'Dan', issueDate: '' }),
    makeItem({ id: '2', clientName: 'Dan', issueDate: '2026-08-15' }),
    makeItem({ id: '3', clientName: 'Mia', issueDate: '2026-08-20', amountCents: 25000 }),
  ];

  const all = computeMonthlyReceivableDeficits(items, { asOfDate: '2026-08-25' });
  assert.equal(all.length, 3);
  assert.equal(all[0].clientName, 'Mia');
  assert.equal(all[0].monthKey, '2026-08');
  assert.equal(all[1].clientName, 'Dan');
  assert.equal(all[1].monthKey, '2026-08');
  assert.equal(all[2].clientName, 'Dan');
  assert.equal(all[2].monthKey, 'undated');

  const danOnly = computeMonthlyReceivableDeficits(items, { clientKey: 'dan' });
  assert.equal(danOnly.length, 2);
  assert.ok(danOnly.every((r) => r.clientKey === 'dan'));
});
