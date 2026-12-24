import { shiftPeriod } from './engine';
import { formatMonthLabel, getReceivableMonthKey } from './receivableMonthly';
import type { InstallmentPlan, ReceivableItem } from './types';

export interface InstallmentPlanProgress {
  plan: InstallmentPlan;
  endMonth: string; // YYYY-MM
  scheduleLabel: string; // e.g. 'Apr 2026 – Mar 2029'
  totalCents: number;
  paidBeforeCents: number;
  billedInAppCents: number;
  paidInAppCents: number;
  totalPaidCents: number;
  remainingPayoffCents: number;
  monthsPosted: number;
  monthsRemaining: number;
  nextInstallmentNumber: number; // 1-based next due index
  progressPct: number; // 0..100
  alreadyPostedForPeriod: boolean;
  linkedReceivableCount: number;
  status: 'completed' | 'active' | 'paused';
}

export interface InstallmentSummary {
  planCount: number;
  activeCount: number;
  completedCount: number;
  totalMonthlyDueCents: number;
  totalRemainingPayoffCents: number;
  unpostedCountForPeriod: number;
}

const INST_TAG_REGEX = /^\[inst:([a-zA-Z0-9_-]+)\]/;

export function buildInstallmentNoteTag(planId: string): string {
  return `[inst:${planId.trim()}]`;
}

export function extractInstallmentPlanIdFromNotes(notes: string | undefined): string | null {
  if (!notes) return null;
  const match = INST_TAG_REGEX.exec(notes.trim());
  return match?.[1] ?? null;
}

export function computeInstallmentPlanProgress(
  plan: InstallmentPlan,
  receivables: ReceivableItem[],
  activePeriod: string,
): InstallmentPlanProgress {
  const totalMonths = Math.max(1, Math.min(120, Math.round(plan.totalMonths || 1)));
  const monthlyAmountCents = Math.max(0, Math.round(plan.monthlyAmountCents || 0));
  const monthsPaidBeforeStart = Math.max(
    0,
    Math.min(totalMonths, Math.round(plan.monthsPaidBeforeStart || 0)),
  );

  const totalCents = monthlyAmountCents * totalMonths;
  const paidBeforeCents = monthlyAmountCents * monthsPaidBeforeStart;

  const linked = receivables.filter((r) => extractInstallmentPlanIdFromNotes(r.notes) === plan.id);
  const billedInAppCents = linked.reduce((sum, r) => sum + Math.max(0, Math.round(r.amountCents ?? 0)), 0);
  const paidInAppCents = linked.reduce((sum, r) => {
    const amt = Math.max(0, Math.round(r.amountCents ?? 0));
    const paid = Math.min(amt, Math.max(0, Math.round(r.paidCents ?? 0)));
    return sum + paid;
  }, 0);

  const totalPaidCents = Math.min(totalCents, paidBeforeCents + paidInAppCents);
  const remainingPayoffCents = Math.max(0, totalCents - totalPaidCents);
  const monthsPosted = linked.length;
  const monthsRemaining =
    monthlyAmountCents > 0 ? Math.ceil(remainingPayoffCents / monthlyAmountCents) : 0;

  const nextInstallmentNumber = Math.min(totalMonths, monthsPaidBeforeStart + monthsPosted + 1);
  const progressPct = totalCents > 0 ? Math.min(100, Math.round((totalPaidCents / totalCents) * 100)) : 0;

  const endMonth = /^\d{4}-\d{2}$/.test(plan.startMonth)
    ? shiftPeriod(plan.startMonth, totalMonths - 1)
    : plan.startMonth;
  const scheduleLabel =
    totalMonths === 1
      ? formatMonthLabel(plan.startMonth)
      : `${formatMonthLabel(plan.startMonth)} – ${formatMonthLabel(endMonth)}`;

  const alreadyPostedForPeriod =
    linked.some((r) => getReceivableMonthKey(r) === activePeriod) ||
    plan.lastPostedPeriod === activePeriod;

  const status: InstallmentPlanProgress['status'] =
    remainingPayoffCents <= 0 ? 'completed' : plan.isActive ? 'active' : 'paused';

  return {
    plan,
    endMonth,
    scheduleLabel,
    totalCents,
    paidBeforeCents,
    billedInAppCents,
    paidInAppCents,
    totalPaidCents,
    remainingPayoffCents,
    monthsPosted,
    monthsRemaining,
    nextInstallmentNumber,
    progressPct,
    alreadyPostedForPeriod,
    linkedReceivableCount: linked.length,
    status,
  };
}

export function computeAllInstallmentProgress(
  plans: InstallmentPlan[],
  receivables: ReceivableItem[],
  activePeriod: string,
  clientKey?: string | null,
): InstallmentPlanProgress[] {
  const normalizedClient = clientKey ? clientKey.trim().toLowerCase() : null;
  const filtered = normalizedClient
    ? plans.filter((p) => p.clientName.trim().toLowerCase() === normalizedClient)
    : plans;

  return filtered
    .map((plan) => computeInstallmentPlanProgress(plan, receivables, activePeriod))
    .sort((a, b) => {
      const rank = { active: 0, paused: 1, completed: 2 };
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      if (b.remainingPayoffCents !== a.remainingPayoffCents) {
        return b.remainingPayoffCents - a.remainingPayoffCents;
      }
      return a.plan.itemName.localeCompare(b.plan.itemName);
    });
}

export function summarizeInstallmentPlans(rows: InstallmentPlanProgress[]): InstallmentSummary {
  let activeCount = 0;
  let completedCount = 0;
  let totalMonthlyDueCents = 0;
  let totalRemainingPayoffCents = 0;
  let unpostedCountForPeriod = 0;

  for (const row of rows) {
    if (row.status === 'completed') {
      completedCount += 1;
    } else if (row.status === 'active') {
      activeCount += 1;
      totalMonthlyDueCents += Math.max(0, Math.round(row.plan.monthlyAmountCents || 0));
      if (!row.alreadyPostedForPeriod && row.remainingPayoffCents > 0) {
        unpostedCountForPeriod += 1;
      }
    }
    totalRemainingPayoffCents += row.remainingPayoffCents;
  }

  return {
    planCount: rows.length,
    activeCount,
    completedCount,
    totalMonthlyDueCents,
    totalRemainingPayoffCents,
    unpostedCountForPeriod,
  };
}
