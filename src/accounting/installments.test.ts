import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInstallmentNoteTag,
  computeAllInstallmentProgress,
  computeInstallmentPlanProgress,
  extractInstallmentPlanIdFromNotes,
  summarizeInstallmentPlans,
} from './installments';
import type { InstallmentPlan, ReceivableItem } from './types';

function makePlan(overrides: Partial<InstallmentPlan> & { id: string }): InstallmentPlan {
  return {
    ownerId: 'u1',
    clientName: 'Dan',
    itemName: 'iPhone 17 Pro Max',
    startMonth: '2026-04',
    totalMonths: 36,
    monthlyAmountCents: 261056,
    monthsPaidBeforeStart: 5, // Apr–Aug already paid before starting Sep 2026
    dueDay: 30,
    lastPostedPeriod: '',
    notes: '',
    isActive: true,
    ...overrides,
  };
}

function makeReceivable(overrides: Partial<ReceivableItem> & { id: string }): ReceivableItem {
  return {
    ownerId: 'u1',
    clientName: 'Dan',
    description: 'iPhone 17 Pro Max (6/36)',
    issueDate: '2026-09-30',
    dueDate: '2026-09-30',
    amountCents: 261056,
    paidCents: 0,
    status: 'unpaid',
    notes: '',
    ...overrides,
  };
}

test('installment note tag builds and parses safely even with payment suffixes', () => {
  const tag = buildInstallmentNoteTag('inst-iphone-1');
  assert.equal(tag, '[inst:inst-iphone-1]');
  assert.equal(
    extractInstallmentPlanIdFromNotes(`${tag} · Paid ₱2,610.56 on 2026-09-30`),
    'inst-iphone-1',
  );
  assert.equal(extractInstallmentPlanIdFromNotes('Regular receivable note'), null);
});

test('computeInstallmentPlanProgress tracks remaining balance, schedule, and live payments', () => {
  const plan = makePlan({ id: 'inst-iphone' });
  const before = computeInstallmentPlanProgress(plan, [], '2026-09');

  assert.equal(before.endMonth, '2029-03');
  assert.equal(before.scheduleLabel, 'Apr 2026 – Mar 2029');
  assert.equal(before.totalCents, 261056 * 36);
  assert.equal(before.paidBeforeCents, 261056 * 5);
  assert.equal(before.remainingPayoffCents, 261056 * 31);
  assert.equal(before.monthsRemaining, 31);
  assert.equal(before.nextInstallmentNumber, 6);
  assert.equal(before.alreadyPostedForPeriod, false);
  assert.equal(before.status, 'active');

  // Posting Sep 2026 due creates a linked receivable — remaining payoff drops only when PAID!
  const sepDue = makeReceivable({
    id: 'ar-sep-iphone',
    notes: `${buildInstallmentNoteTag('inst-iphone')} · Monthly due`,
    paidCents: 100000, // partial payment ₱1,000.00
    status: 'partial',
  });
  const afterPartial = computeInstallmentPlanProgress(plan, [sepDue], '2026-09');
  assert.equal(afterPartial.alreadyPostedForPeriod, true);
  assert.equal(afterPartial.billedInAppCents, 261056);
  assert.equal(afterPartial.paidInAppCents, 100000);
  assert.equal(afterPartial.remainingPayoffCents, 261056 * 31 - 100000);
  assert.equal(afterPartial.monthsPosted, 1);
  assert.equal(afterPartial.nextInstallmentNumber, 7);

  // Full payment lowers remaining balance by the full ₱2,610.56 (30 months left)
  const sepPaid: ReceivableItem = { ...sepDue, paidCents: 261056, status: 'paid' };
  const afterPaid = computeInstallmentPlanProgress(plan, [sepPaid], '2026-09');
  assert.equal(afterPaid.remainingPayoffCents, 261056 * 30);
  assert.equal(afterPaid.monthsRemaining, 30);
});

test('marks installment completed once full balance is paid and summarizes active totals', () => {
  const donePlan = makePlan({
    id: 'inst-lazada',
    itemName: 'Lazada Computer Stuff',
    startMonth: '2026-07',
    totalMonths: 3,
    monthlyAmountCents: 332006,
    monthsPaidBeforeStart: 2,
  });
  const finalDue = makeReceivable({
    id: 'ar-lazada-3',
    description: 'Lazada Computer Stuff (3/3)',
    amountCents: 332006,
    paidCents: 332006,
    status: 'paid',
    notes: buildInstallmentNoteTag('inst-lazada'),
  });
  const acPlan = makePlan({
    id: 'inst-ac',
    itemName: 'AC',
    startMonth: '2026-09',
    totalMonths: 24,
    monthlyAmountCents: 90000,
    monthsPaidBeforeStart: 0,
  });

  const all = computeAllInstallmentProgress([donePlan, acPlan], [finalDue], '2026-09');
  assert.equal(all[0].plan.id, 'inst-ac');
  assert.equal(all[0].status, 'active');
  assert.equal(all[1].plan.id, 'inst-lazada');
  assert.equal(all[1].status, 'completed');
  assert.equal(all[1].remainingPayoffCents, 0);

  const summary = summarizeInstallmentPlans(all);
  assert.equal(summary.planCount, 2);
  assert.equal(summary.activeCount, 1);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.totalMonthlyDueCents, 90000);
  assert.equal(summary.totalRemainingPayoffCents, 90000 * 24);
  assert.equal(summary.unpostedCountForPeriod, 1);
});
