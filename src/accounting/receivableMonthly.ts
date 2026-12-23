import { isReceivableOverdue } from './engine';
import type { ReceivableItem, ReceivableStatus } from './types';

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export type MonthlyDeficitStatus = 'paid' | 'partial' | 'unpaid' | 'overdue';

export interface MonthlyReceivableDeficit {
  groupKey: string; // `${clientKey}::${monthKey}`
  clientKey: string;
  clientName: string;
  monthKey: string; // YYYY-MM or 'undated'
  monthLabel: string; // e.g. 'Sep 2026' or 'Undated'
  billedCents: number;
  paidCents: number;
  deficitCents: number;
  itemCount: number;
  openCount: number;
  overdueCount: number;
  earliestDueDate: string;
  status: MonthlyDeficitStatus;
}

export interface FifoPaymentAllocation {
  receivableId: string;
  clientName: string;
  description: string;
  issueDate: string;
  dueDate: string;
  monthKey: string;
  monthLabel: string;
  amountCents: number;
  alreadyPaidCents: number;
  beforeRemainingCents: number;
  appliedCents: number;
  afterRemainingCents: number;
  nextPaidCents: number;
  nextStatus: ReceivableStatus;
}

export interface FifoPaymentPlan {
  clientKey: string;
  clientName: string;
  totalPaymentCents: number;
  totalOpenCents: number;
  appliedCents: number;
  unappliedCents: number;
  openItemCount: number;
  allocations: FifoPaymentAllocation[];
}

export function getReceivableMonthKey(item: Pick<ReceivableItem, 'issueDate'>): string {
  const raw = (item.issueDate || '').trim();
  if (/^\d{4}-\d{2}/.test(raw)) {
    return raw.slice(0, 7);
  }
  return 'undated';
}

export function formatMonthLabel(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec((monthKey || '').trim());
  if (!match) return 'Undated';
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const short = MONTH_NAMES[monthIdx];
  if (!short) return monthKey;
  return `${short} ${year}`;
}

export function computeMonthlyReceivableDeficits(
  items: ReceivableItem[],
  options?: {
    clientKey?: string | null;
    asOfDate?: string;
    onlyWithDeficit?: boolean;
  },
): MonthlyReceivableDeficit[] {
  const filterClientKey = options?.clientKey ? options.clientKey.trim().toLowerCase() : null;
  const asOfDate = options?.asOfDate ?? new Date().toISOString().slice(0, 10);
  const onlyWithDeficit = Boolean(options?.onlyWithDeficit);

  const grouped = new Map<string, MonthlyReceivableDeficit>();

  for (const item of items) {
    const displayName = item.clientName.trim() || 'Unnamed Client';
    const clientKey = displayName.toLowerCase();
    if (filterClientKey && clientKey !== filterClientKey) continue;

    const monthKey = getReceivableMonthKey(item);
    const groupKey = `${clientKey}::${monthKey}`;

    const amount = Math.max(0, Math.round(item.amountCents ?? 0));
    const paid = Math.min(amount, Math.max(0, Math.round(item.paidCents ?? 0)));
    const remaining = Math.max(0, amount - paid);
    const isOpen = remaining > 0;
    const isOverdue = isReceivableOverdue(item, asOfDate);
    const validDue = /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate || '') ? item.dueDate : '';

    const existing = grouped.get(groupKey);
    if (!existing) {
      grouped.set(groupKey, {
        groupKey,
        clientKey,
        clientName: displayName,
        monthKey,
        monthLabel: formatMonthLabel(monthKey),
        billedCents: amount,
        paidCents: paid,
        deficitCents: remaining,
        itemCount: 1,
        openCount: isOpen ? 1 : 0,
        overdueCount: isOverdue ? 1 : 0,
        earliestDueDate: isOpen ? validDue : '',
        status: 'unpaid',
      });
    } else {
      existing.billedCents += amount;
      existing.paidCents += paid;
      existing.deficitCents += remaining;
      existing.itemCount += 1;
      if (isOpen) {
        existing.openCount += 1;
        if (validDue && (!existing.earliestDueDate || validDue < existing.earliestDueDate)) {
          existing.earliestDueDate = validDue;
        }
      }
      if (isOverdue) {
        existing.overdueCount += 1;
      }
    }
  }

  const rows: MonthlyReceivableDeficit[] = [];
  for (const row of grouped.values()) {
    row.status =
      row.deficitCents <= 0
        ? 'paid'
        : row.overdueCount > 0
        ? 'overdue'
        : row.paidCents > 0
        ? 'partial'
        : 'unpaid';

    if (onlyWithDeficit && row.deficitCents <= 0) continue;
    rows.push(row);
  }

  return rows.sort((a, b) => {
    // Most recent month first; 'undated' always last
    if (a.monthKey !== b.monthKey) {
      if (a.monthKey === 'undated') return 1;
      if (b.monthKey === 'undated') return -1;
      return b.monthKey.localeCompare(a.monthKey);
    }
    if (b.deficitCents !== a.deficitCents) {
      return b.deficitCents - a.deficitCents;
    }
    return a.clientName.localeCompare(b.clientName);
  });
}

function compareOldestFirst(a: ReceivableItem, b: ReceivableItem): number {
  const dateA = (a.issueDate || '').trim() || '9999-99-99';
  const dateB = (b.issueDate || '').trim() || '9999-99-99';
  if (dateA !== dateB) return dateA.localeCompare(dateB);

  const dueA = (a.dueDate || '').trim() || '9999-99-99';
  const dueB = (b.dueDate || '').trim() || '9999-99-99';
  if (dueA !== dueB) return dueA.localeCompare(dueB);

  return a.id.localeCompare(b.id);
}

export function computeFifoPaymentAllocation(
  items: ReceivableItem[],
  clientKey: string,
  totalPaymentCents: number,
): FifoPaymentPlan {
  const normalizedKey = clientKey.trim().toLowerCase();
  const safePayment = Math.max(0, Math.round(totalPaymentCents));

  const openItems = items
    .filter((item) => {
      if (item.clientName.trim().toLowerCase() !== normalizedKey) return false;
      const amount = Math.max(0, Math.round(item.amountCents ?? 0));
      const paid = Math.min(amount, Math.max(0, Math.round(item.paidCents ?? 0)));
      return amount - paid > 0;
    })
    .sort(compareOldestFirst);

  const clientName = openItems[0]?.clientName.trim() || clientKey.trim();
  const totalOpenCents = openItems.reduce((sum, item) => {
    const amount = Math.max(0, Math.round(item.amountCents ?? 0));
    const paid = Math.min(amount, Math.max(0, Math.round(item.paidCents ?? 0)));
    return sum + (amount - paid);
  }, 0);

  let remainingToApply = safePayment;
  const allocations: FifoPaymentAllocation[] = [];

  for (const item of openItems) {
    if (remainingToApply <= 0) break;

    const amountCents = Math.max(0, Math.round(item.amountCents ?? 0));
    const alreadyPaidCents = Math.min(amountCents, Math.max(0, Math.round(item.paidCents ?? 0)));
    const beforeRemainingCents = amountCents - alreadyPaidCents;
    const appliedCents = Math.min(remainingToApply, beforeRemainingCents);
    if (appliedCents <= 0) continue;

    const nextPaidCents = alreadyPaidCents + appliedCents;
    const afterRemainingCents = Math.max(0, amountCents - nextPaidCents);
    const nextStatus: ReceivableStatus = afterRemainingCents <= 0 ? 'paid' : 'partial';
    const monthKey = getReceivableMonthKey(item);

    allocations.push({
      receivableId: item.id,
      clientName: item.clientName.trim() || clientName,
      description: item.description,
      issueDate: item.issueDate,
      dueDate: item.dueDate,
      monthKey,
      monthLabel: formatMonthLabel(monthKey),
      amountCents,
      alreadyPaidCents,
      beforeRemainingCents,
      appliedCents,
      afterRemainingCents,
      nextPaidCents,
      nextStatus,
    });

    remainingToApply -= appliedCents;
  }

  return {
    clientKey: normalizedKey,
    clientName,
    totalPaymentCents: safePayment,
    totalOpenCents,
    appliedCents: safePayment - remainingToApply,
    unappliedCents: remainingToApply,
    openItemCount: openItems.length,
    allocations,
  };
}
