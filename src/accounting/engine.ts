import type {
  Account,
  AccountType,
  AgingBucketKey,
  AgingReport,
  AgingRow,
  AgingSummary,
  AuditLogEntry,
  BalanceSheetReport,
  Budget,
  BudgetProgress,
  CashFlowReport,
  ClientReceivableBalance,
  CurrencyCode,
  FixedAsset,
  IncomeComparisonLine,
  IncomeComparisonReport,
  IncomeStatementReport,
  InventoryItem,
  JournalEntry,
  JournalLine,
  MonthlyTrendPoint,
  NormalBalance,
  PayableActivityRow,
  PayableItem,
  PayableStatus,
  PayableSummary,
  ReceivableActivityRow,
  ReceivableItem,
  ReceivableStatus,
  ReceivableSummary,
  ReconciliationItem,
  ReconciliationSuggestion,
  StatementLine,
  TrialBalanceReport,
  TrialBalanceRow,
  VendorPayableBalance,
} from './types';

const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  PHP: '₱',
  USD: '$',
  EUR: '€',
  GBP: '£',
  CAD: 'C$',
  AUD: 'A$',
};

export function getCurrencySymbol(currency: CurrencyCode = 'PHP'): string {
  return CURRENCY_SYMBOLS[currency] ?? '₱';
}

export function getNormalBalanceForType(type: AccountType): NormalBalance {
  return type === 'asset' || type === 'expense' ? 'debit' : 'credit';
}

export function formatMoney(cents: number, currency: CurrencyCode = 'PHP', showSign = false): string {
  const symbol = CURRENCY_SYMBOLS[currency] ?? '₱';
  const abs = Math.abs(Math.round(cents));
  const amount = (abs / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (cents < 0) {
    return `-${symbol}${amount}`;
  }
  if (showSign && cents > 0) {
    return `+${symbol}${amount}`;
  }
  return `${symbol}${amount}`;
}

export function parseMoneyToCents(raw: string | number): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 0;
    return Math.round(raw * 100);
  }
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  if (!cleaned) return 0;
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export interface JournalValidationResult {
  valid: boolean;
  error: string | null;
  totalDebitCents: number;
  totalCreditCents: number;
}

export function validateJournalEntryLines(
  lines: JournalLine[],
  accounts: Account[],
  currency: CurrencyCode = 'PHP',
): JournalValidationResult {
  if (!Array.isArray(lines) || lines.length < 2) {
    return {
      valid: false,
      error: 'Each entry needs at least 2 lines (one debit and one credit).',
      totalDebitCents: 0,
      totalCreditCents: 0,
    };
  }
  if (lines.length > 20) {
    return {
      valid: false,
      error: 'A single entry cannot have more than 20 lines.',
      totalDebitCents: 0,
      totalCreditCents: 0,
    };
  }

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  let totalDebitCents = 0;
  let totalCreditCents = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!accountMap.has(line.accountId)) {
      return {
        valid: false,
        error: `Line ${i + 1} uses an account that does not exist.`,
        totalDebitCents,
        totalCreditCents,
      };
    }
    if (!Number.isInteger(line.debitCents) || !Number.isInteger(line.creditCents)) {
      return {
        valid: false,
        error: `Line ${i + 1} amounts must be valid numbers.`,
        totalDebitCents,
        totalCreditCents,
      };
    }
    if (line.debitCents < 0 || line.creditCents < 0) {
      return {
        valid: false,
        error: `Line ${i + 1} cannot have negative amounts.`,
        totalDebitCents,
        totalCreditCents,
      };
    }
    if (line.debitCents > 0 && line.creditCents > 0) {
      return {
        valid: false,
        error: `Line ${i + 1} cannot have both debit and credit on the same line.`,
        totalDebitCents,
        totalCreditCents,
      };
    }
    if (line.debitCents === 0 && line.creditCents === 0) {
      return {
        valid: false,
        error: `Line ${i + 1} must be greater than zero.`,
        totalDebitCents,
        totalCreditCents,
      };
    }
    totalDebitCents += line.debitCents;
    totalCreditCents += line.creditCents;
  }

  if (totalDebitCents <= 0) {
    return {
      valid: false,
      error: 'Total amount must be greater than zero.',
      totalDebitCents,
      totalCreditCents,
    };
  }

  if (totalDebitCents !== totalCreditCents) {
    const diff = Math.abs(totalDebitCents - totalCreditCents);
    return {
      valid: false,
      error: `Debits and credits do not match (difference: ${formatMoney(diff, currency)}).`,
      totalDebitCents,
      totalCreditCents,
    };
  }

  return {
    valid: true,
    error: null,
    totalDebitCents,
    totalCreditCents,
  };
}

export function computeTrialBalance(
  accounts: Account[],
  entries: JournalEntry[],
  options?: {
    upToPeriod?: string;
    onlyPeriod?: string;
    startDate?: string;
    endDate?: string;
    upToDate?: string;
    excludeClosing?: boolean;
    costCenterId?: string;
  },
): TrialBalanceReport {
  const debitSums = new Map<string, number>();
  const creditSums = new Map<string, number>();
  const filterCC = options?.costCenterId?.trim() || '';

  for (const entry of entries) {
    if (entry.status !== 'posted') continue;
    if (options?.excludeClosing && entry.source === 'closing') continue;
    if (options?.upToPeriod && entry.period > options.upToPeriod) continue;
    if (options?.onlyPeriod && entry.period !== options.onlyPeriod) continue;
    if (options?.upToDate && entry.date > options.upToDate) continue;
    if (options?.startDate && entry.date < options.startDate) continue;
    if (options?.endDate && entry.date > options.endDate) continue;

    for (const line of entry.lines) {
      if (filterCC) {
        const lineCC = line.costCenterId || entry.costCenterId || '';
        if (filterCC === '__unassigned__') {
          if (lineCC) continue;
        } else if (lineCC !== filterCC) {
          continue;
        }
      }
      debitSums.set(line.accountId, (debitSums.get(line.accountId) ?? 0) + line.debitCents);
      creditSums.set(line.accountId, (creditSums.get(line.accountId) ?? 0) + line.creditCents);
    }
  }

  const sortedAccounts = [...accounts].sort((a, b) => a.code.localeCompare(b.code));
  const rows: TrialBalanceRow[] = [];
  let totalDebitsCents = 0;
  let totalCreditsCents = 0;

  for (const acc of sortedAccounts) {
    const debitTotalCents = debitSums.get(acc.id) ?? 0;
    const creditTotalCents = creditSums.get(acc.id) ?? 0;
    const rawDiff = debitTotalCents - creditTotalCents;

    const debitBalanceCents = rawDiff > 0 ? rawDiff : 0;
    const creditBalanceCents = rawDiff < 0 ? Math.abs(rawDiff) : 0;
    const netBalanceCents =
      acc.normalBalance === 'debit'
        ? debitTotalCents - creditTotalCents
        : creditTotalCents - debitTotalCents;

    totalDebitsCents += debitBalanceCents;
    totalCreditsCents += creditBalanceCents;

    rows.push({
      accountId: acc.id,
      code: acc.code,
      name: acc.name,
      type: acc.type,
      normalBalance: acc.normalBalance,
      debitTotalCents,
      creditTotalCents,
      debitBalanceCents,
      creditBalanceCents,
      netBalanceCents,
    });
  }

  const differenceCents = totalDebitsCents - totalCreditsCents;
  return {
    rows,
    totalDebitsCents,
    totalCreditsCents,
    isBalanced: differenceCents === 0,
    differenceCents,
  };
}

export function computeIncomeStatement(
  accounts: Account[],
  entries: JournalEntry[],
  period: string,
  options?: { costCenterId?: string; startDate?: string; endDate?: string; label?: string },
): IncomeStatementReport {
  const tb = computeTrialBalance(accounts, entries, {
    onlyPeriod: options?.startDate || options?.endDate ? undefined : period,
    startDate: options?.startDate,
    endDate: options?.endDate,
    excludeClosing: true,
    costCenterId: options?.costCenterId,
  });

  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const revenueLines: StatementLine[] = [];
  const expenseLines: StatementLine[] = [];
  let totalRevenueCents = 0;
  let totalExpenseCents = 0;

  for (const row of tb.rows) {
    const acc = accMap.get(row.accountId);
    if (!acc) continue;
    if (acc.type === 'revenue' && row.netBalanceCents !== 0) {
      revenueLines.push({
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        subtype: acc.subtype,
        amountCents: row.netBalanceCents,
      });
      totalRevenueCents += row.netBalanceCents;
    } else if (acc.type === 'expense' && row.netBalanceCents !== 0) {
      expenseLines.push({
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        subtype: acc.subtype,
        amountCents: row.netBalanceCents,
      });
      totalExpenseCents += row.netBalanceCents;
    }
  }

  const netIncomeCents = totalRevenueCents - totalExpenseCents;
  const savingsRatePct =
    totalRevenueCents > 0 ? Math.round((netIncomeCents / totalRevenueCents) * 1000) / 10 : 0;

  return {
    period: options?.label ?? period,
    revenueLines,
    expenseLines,
    totalRevenueCents,
    totalExpenseCents,
    netIncomeCents,
    savingsRatePct,
  };
}

export function computeBalanceSheet(
  accounts: Account[],
  entries: JournalEntry[],
  upToPeriod: string,
  options?: { upToDate?: string },
): BalanceSheetReport {
  // Cumulative trial balance including all posted entries up to period/date (including closing entries if closed)
  const tb = computeTrialBalance(accounts, entries, {
    upToPeriod: options?.upToDate ? undefined : upToPeriod,
    upToDate: options?.upToDate,
  });
  const accMap = new Map(accounts.map((a) => [a.id, a]));

  const assetLines: StatementLine[] = [];
  const liabilityLines: StatementLine[] = [];
  const equityLines: StatementLine[] = [];

  let totalAssetsCents = 0;
  let totalLiabilitiesCents = 0;
  let baseEquityCents = 0;
  let unclosedNetIncomeCents = 0;

  for (const row of tb.rows) {
    const acc = accMap.get(row.accountId);
    if (!acc) continue;
    if (acc.type === 'asset' && row.netBalanceCents !== 0) {
      assetLines.push({
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        subtype: acc.subtype,
        amountCents: row.netBalanceCents,
      });
      totalAssetsCents += row.netBalanceCents;
    } else if (acc.type === 'liability' && row.netBalanceCents !== 0) {
      liabilityLines.push({
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        subtype: acc.subtype,
        amountCents: row.netBalanceCents,
      });
      totalLiabilitiesCents += row.netBalanceCents;
    } else if (acc.type === 'equity' && row.netBalanceCents !== 0) {
      equityLines.push({
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        subtype: acc.subtype,
        amountCents: row.netBalanceCents,
      });
      baseEquityCents += row.netBalanceCents;
    } else if (acc.type === 'revenue') {
      unclosedNetIncomeCents += row.netBalanceCents;
    } else if (acc.type === 'expense') {
      unclosedNetIncomeCents -= row.netBalanceCents;
    }
  }

  const totalEquityCents = baseEquityCents + unclosedNetIncomeCents;
  const varianceCents = totalAssetsCents - (totalLiabilitiesCents + totalEquityCents);

  return {
    period: upToPeriod,
    assetLines,
    liabilityLines,
    equityLines,
    currentNetIncomeCents: unclosedNetIncomeCents,
    totalAssetsCents,
    totalLiabilitiesCents,
    totalEquityCents,
    isBalanced: varianceCents === 0,
    varianceCents,
  };
}

export function computeCashFlowStatement(
  accounts: Account[],
  entries: JournalEntry[],
  period: string,
  options?: { startDate?: string; endDate?: string; label?: string; costCenterId?: string },
): CashFlowReport {
  const cashAccountIds = new Set(accounts.filter((a) => a.isCash).map((a) => a.id));
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const filterCC = options?.costCenterId?.trim() || '';
  const hasRange = Boolean(options?.startDate && options?.endDate);

  let beginningCashCents = 0;
  let operatingCents = 0;
  let investingCents = 0;
  let financingCents = 0;

  for (const entry of entries) {
    if (entry.status !== 'posted' || entry.source === 'closing') continue;

    let entryCashDelta = 0;
    const counterTypes = new Set<AccountType>();
    let hasFixedOrLongTermAsset = false;
    let matchesCC = !filterCC;

    for (const line of entry.lines) {
      const lineCC = line.costCenterId || entry.costCenterId || '';
      if (filterCC) {
        if (filterCC === '__unassigned__' && !lineCC) matchesCC = true;
        else if (lineCC === filterCC) matchesCC = true;
      }
      if (cashAccountIds.has(line.accountId)) {
        entryCashDelta += line.debitCents - line.creditCents;
      } else {
        const acc = accMap.get(line.accountId);
        if (acc) {
          counterTypes.add(acc.type);
          if (acc.type === 'asset' && acc.code !== '1200' && acc.code !== '1300') {
            hasFixedOrLongTermAsset = true;
          }
        }
      }
    }

    if (entryCashDelta === 0 || !matchesCC) continue;

    const isBefore = hasRange ? entry.date < options!.startDate! : entry.period < period;
    const isIn = hasRange
      ? entry.date >= options!.startDate! && entry.date <= options!.endDate!
      : entry.period === period;

    if (isBefore) {
      beginningCashCents += entryCashDelta;
    } else if (isIn) {
      if (counterTypes.has('equity')) {
        financingCents += entryCashDelta;
      } else if (hasFixedOrLongTermAsset) {
        investingCents += entryCashDelta;
      } else {
        operatingCents += entryCashDelta;
      }
    }
  }

  const netCashChangeCents = operatingCents + investingCents + financingCents;
  const endingCashCents = beginningCashCents + netCashChangeCents;

  return {
    period: options?.label ?? period,
    operatingCents,
    investingCents,
    financingCents,
    netCashChangeCents,
    beginningCashCents,
    endingCashCents,
  };
}

export function computeRealTimeCashOutflowCents(
  accounts: Account[],
  entries: JournalEntry[],
  period: string,
): number {
  const cashAccountIds = new Set(accounts.filter((a) => a.isCash).map((a) => a.id));
  let totalOutflow = 0;

  for (const entry of entries) {
    if (entry.status !== 'posted' || entry.source === 'closing' || entry.period !== period) {
      continue;
    }
    const allLinesAreCash =
      entry.lines.length > 0 && entry.lines.every((l) => cashAccountIds.has(l.accountId));
    if (allLinesAreCash) {
      // Cash-to-cash transfer (e.g., Cash on Hand -> Bank Checking) is not an outflow
      continue;
    }

    for (const line of entry.lines) {
      if (!cashAccountIds.has(line.accountId)) continue;
      if (entry.source === 'reversal') {
        totalOutflow -= line.debitCents;
      } else {
        totalOutflow += line.creditCents;
      }
    }
  }

  return Math.max(0, totalOutflow);
}

export function computeBudgetProgress(
  budgets: Budget[],
  accounts: Account[],
  entries: JournalEntry[],
  period: string,
  options?: { cashOutflowOnly?: boolean; costCenterId?: string },
): BudgetProgress[] {
  const cashAccountIds = new Set(accounts.filter((a) => a.isCash).map((a) => a.id));
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const filterCC = options?.costCenterId?.trim() || '';

  const netDebitByAccount = new Map<string, number>();
  const cashBackedByAccount = new Map<string, number>();
  const liabilityPaymentsByAccount = new Map<string, number>();

  for (const entry of entries) {
    if (entry.status !== 'posted' || entry.source === 'closing' || entry.period !== period) {
      continue;
    }
    const touchesCashOutflow = entry.lines.some(
      (l) =>
        cashAccountIds.has(l.accountId) &&
        (entry.source === 'reversal' ? l.debitCents > 0 : l.creditCents > 0),
    );

    for (const line of entry.lines) {
      if (filterCC) {
        const lineCC = line.costCenterId || entry.costCenterId || '';
        if (filterCC === '__unassigned__') {
          if (lineCC) continue;
        } else if (lineCC !== filterCC) {
          continue;
        }
      }
      const delta = line.debitCents - line.creditCents;
      netDebitByAccount.set(line.accountId, (netDebitByAccount.get(line.accountId) ?? 0) + delta);

      if (touchesCashOutflow) {
        cashBackedByAccount.set(
          line.accountId,
          (cashBackedByAccount.get(line.accountId) ?? 0) + delta,
        );
      }

      const acc = accMap.get(line.accountId);
      if (acc?.type === 'liability') {
        const paymentDelta =
          entry.source === 'reversal' ? -line.creditCents : line.debitCents;
        liabilityPaymentsByAccount.set(
          line.accountId,
          (liabilityPaymentsByAccount.get(line.accountId) ?? 0) + paymentDelta,
        );
      }
    }
  }

  return budgets
    .filter((b) => {
      if (b.period !== period) return false;
      if (filterCC) {
        if (filterCC === '__unassigned__') return !b.costCenterId;
        return b.costCenterId === filterCC;
      }
      return true;
    })
    .map((budget) => {
      const acc = accMap.get(budget.accountId);
      const accountType: AccountType = acc?.type ?? 'expense';
      const syncedBudget: Budget = acc
        ? { ...budget, accountCode: acc.code, accountName: acc.name }
        : budget;

      let actualCents = 0;
      let cashPaidCents = 0;

      if (accountType === 'liability') {
        const paid = Math.max(0, liabilityPaymentsByAccount.get(budget.accountId) ?? 0);
        actualCents = paid;
        cashPaidCents = paid;
      } else {
        const totalExpense = Math.max(0, netDebitByAccount.get(budget.accountId) ?? 0);
        const cashExpense = Math.max(0, cashBackedByAccount.get(budget.accountId) ?? 0);
        cashPaidCents = cashExpense;
        actualCents = options?.cashOutflowOnly ? cashExpense : totalExpense;
      }

      const remainingCents = budget.limitCents - actualCents;
      const utilizationPct =
        budget.limitCents > 0 ? Math.round((actualCents / budget.limitCents) * 1000) / 10 : 0;

      let status: BudgetProgress['status'] = 'nominal';
      if (actualCents > budget.limitCents) {
        status = 'exceeded';
      } else if (utilizationPct >= budget.alertThresholdPct) {
        status = 'warning';
      }

      return {
        budget: syncedBudget,
        accountType,
        actualCents,
        cashPaidCents,
        remainingCents,
        utilizationPct,
        status,
      };
    })
    .sort((a, b) => b.utilizationPct - a.utilizationPct);
}

export interface FixedAssetSummary {
  totalCount: number;
  activeCount: number;
  totalCostCents: number;
  totalAccumulatedDepCents: number;
  totalBookValueCents: number;
  monthlyDepEstimateCents: number;
}

export function computeFixedAssetSummary(assets: FixedAsset[]): FixedAssetSummary {
  let activeCount = 0;
  let totalCostCents = 0;
  let totalAccumulatedDepCents = 0;
  let monthlyDepEstimateCents = 0;

  for (const asset of assets) {
    if (asset.status !== 'active') continue;
    activeCount++;
    totalCostCents += asset.costCents;
    totalAccumulatedDepCents += asset.accumulatedDepCents;
    const depreciable = Math.max(0, asset.costCents - asset.salvageValueCents);
    if (asset.usefulLifeMonths > 0) {
      monthlyDepEstimateCents += Math.round(depreciable / asset.usefulLifeMonths);
    }
  }

  return {
    totalCount: assets.length,
    activeCount,
    totalCostCents,
    totalAccumulatedDepCents,
    totalBookValueCents: Math.max(0, totalCostCents - totalAccumulatedDepCents),
    monthlyDepEstimateCents,
  };
}

export interface InventorySummary {
  itemCount: number;
  totalUnits: number;
  totalValueCents: number;
  lowStockCount: number;
}

export function computeInventorySummary(items: InventoryItem[]): InventorySummary {
  let totalUnits = 0;
  let totalValueCents = 0;
  let lowStockCount = 0;

  for (const item of items) {
    totalUnits += item.quantity;
    totalValueCents += Math.round(item.quantity * item.unitCostCents);
    if (item.quantity <= item.reorderLevel) {
      lowStockCount++;
    }
  }

  return {
    itemCount: items.length,
    totalUnits: Math.round(totalUnits * 100) / 100,
    totalValueCents,
    lowStockCount,
  };
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatPeriodLabel(period: string): string {
  const [y, m] = period.split('-');
  const monthIdx = Number.parseInt(m, 10) - 1;
  return `${MONTH_NAMES[monthIdx] ?? m} ${y}`;
}

export function getCurrentPeriod(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function shiftPeriod(period: string, deltaMonths: number): string {
  const [yStr, mStr] = period.split('-');
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
    return period;
  }
  const d = new Date(y, m - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function buildRollingPeriods(now: Date = new Date()): string[] {
  const current = getCurrentPeriod(now);
  return [
    shiftPeriod(current, -2),
    shiftPeriod(current, -1),
    current,
    shiftPeriod(current, 1),
  ];
}

export function getDefaultDateForPeriod(period: string, now: Date = new Date()): string {
  if (period === getCurrentPeriod(now)) {
    const day = String(now.getDate()).padStart(2, '0');
    return `${period}-${day}`;
  }
  return `${period}-01`;
}

export function getDateForPeriodAndDay(period: string, dueDay: number): string {
  const [yStr, mStr] = period.split('-');
  const year = Number.parseInt(yStr, 10);
  const month = Number.parseInt(mStr, 10);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return `${period}-01`;
  }
  const maxDay = new Date(year, month, 0).getDate();
  const clamped = Math.min(maxDay, Math.max(1, Math.round(dueDay || 1)));
  return `${period}-${String(clamped).padStart(2, '0')}`;
}

export function computeMonthlyTrends(
  accounts: Account[],
  entries: JournalEntry[],
  periods: string[],
): MonthlyTrendPoint[] {
  return periods.map((period) => {
    const pnl = computeIncomeStatement(accounts, entries, period);
    return {
      period,
      label: formatPeriodLabel(period),
      revenueCents: pnl.totalRevenueCents,
      expenseCents: pnl.totalExpenseCents,
      netCents: pnl.netIncomeCents,
    };
  });
}

function daysBetween(dateA: string, dateB: string): number {
  const tA = Date.parse(`${dateA}T00:00:00Z`);
  const tB = Date.parse(`${dateB}T00:00:00Z`);
  if (Number.isNaN(tA) || Number.isNaN(tB)) return 999;
  return Math.abs(Math.round((tA - tB) / (1000 * 60 * 60 * 24)));
}

function tokenSimilarity(a: string, b: string): number {
  const stop = new Set(['the', 'and', 'for', 'with', 'from', 'payment', 'ach', 'card']);
  const tokensA = new Set(
    a
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2 && !stop.has(t)),
  );
  const tokensB = new Set(
    b
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2 && !stop.has(t)),
  );
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

export function runAutoReconciliation(
  items: ReconciliationItem[],
  entries: JournalEntry[],
): ReconciliationSuggestion[] {
  const suggestions: ReconciliationSuggestion[] = [];
  const usedEntryIds = new Set(
    items.filter((i) => i.matchStatus === 'matched' && i.matchedEntryId).map((i) => i.matchedEntryId),
  );

  for (const item of items) {
    if (item.matchStatus !== 'unmatched') continue;

    let bestEntry: JournalEntry | null = null;
    let bestScore = 0;
    let bestReason = '';

    for (const entry of entries) {
      if (entry.status !== 'posted' || entry.source === 'closing') continue;
      if (usedEntryIds.has(entry.id)) continue;

      // Find cash movement on the target bankAccountId
      const cashLine = entry.lines.find((l) => l.accountId === item.bankAccountId);
      if (!cashLine) continue;

      const entryCashAmount =
        item.direction === 'inflow' ? cashLine.debitCents : cashLine.creditCents;
      if (entryCashAmount !== item.amountCents) continue;

      const diffDays = daysBetween(item.statementDate, entry.date);
      if (diffDays > 7) continue;

      const textScore = tokenSimilarity(item.description, `${entry.memo} ${entry.reference}`);
      const dateScore = Math.max(0, 1 - diffDays / 7);
      const confidence = Math.min(100, Math.round(65 + dateScore * 20 + textScore * 15));

      if (confidence > bestScore) {
        bestScore = confidence;
        bestEntry = entry;
        bestReason =
          diffDays === 0
            ? `Exact amount & same-day match (${entry.entryNumber})`
            : `Exact amount within ${diffDays}d (${entry.entryNumber})`;
      }
    }

    if (bestEntry && bestScore >= 70) {
      usedEntryIds.add(bestEntry.id);
      suggestions.push({
        itemId: item.id,
        matchedEntryId: bestEntry.id,
        confidence: bestScore,
        reason: bestReason,
      });
    }
  }

  return suggestions;
}

export function buildClosingEntry(
  accounts: Account[],
  entries: JournalEntry[],
  period: string,
  retainedEarningsAccountId: string,
  entryNumber: string,
  ownerId: string,
): { entry: JournalEntry | null; netIncomeCents: number } {
  const pnl = computeIncomeStatement(accounts, entries, period);
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const retainedAcc = accMap.get(retainedEarningsAccountId);
  if (!retainedAcc) {
    throw new Error('Retained Earnings equity account not found.');
  }

  const lines: JournalLine[] = [];
  for (const rev of pnl.revenueLines) {
    if (rev.amountCents > 0) {
      lines.push({
        accountId: rev.accountId,
        accountCode: rev.code,
        accountName: rev.name,
        debitCents: rev.amountCents,
        creditCents: 0,
        memo: `Close revenue for ${period}`,
      });
    } else if (rev.amountCents < 0) {
      lines.push({
        accountId: rev.accountId,
        accountCode: rev.code,
        accountName: rev.name,
        debitCents: 0,
        creditCents: Math.abs(rev.amountCents),
        memo: `Close revenue for ${period}`,
      });
    }
  }

  for (const exp of pnl.expenseLines) {
    if (exp.amountCents > 0) {
      lines.push({
        accountId: exp.accountId,
        accountCode: exp.code,
        accountName: exp.name,
        debitCents: 0,
        creditCents: exp.amountCents,
        memo: `Close expense for ${period}`,
      });
    } else if (exp.amountCents < 0) {
      lines.push({
        accountId: exp.accountId,
        accountCode: exp.code,
        accountName: exp.name,
        debitCents: Math.abs(exp.amountCents),
        creditCents: 0,
        memo: `Close expense for ${period}`,
      });
    }
  }

  if (lines.length === 0) {
    return { entry: null, netIncomeCents: 0 };
  }

  if (pnl.netIncomeCents > 0) {
    lines.push({
      accountId: retainedAcc.id,
      accountCode: retainedAcc.code,
      accountName: retainedAcc.name,
      debitCents: 0,
      creditCents: pnl.netIncomeCents,
      memo: `Net income transferred to Retained Earnings (${period})`,
    });
  } else if (pnl.netIncomeCents < 0) {
    lines.push({
      accountId: retainedAcc.id,
      accountCode: retainedAcc.code,
      accountName: retainedAcc.name,
      debitCents: Math.abs(pnl.netIncomeCents),
      creditCents: 0,
      memo: `Net loss transferred to Retained Earnings (${period})`,
    });
  }

  const totalCents = lines.reduce((sum, l) => sum + l.debitCents, 0);
  const [y, m] = period.split('-');
  const lastDay = new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate();
  const closingDate = `${period}-${String(lastDay).padStart(2, '0')}`;

  return {
    netIncomeCents: pnl.netIncomeCents,
    entry: {
      id: `je-close-${period}`,
      ownerId,
      entryNumber,
      date: closingDate,
      period,
      memo: `Period-End Closing Entry (${period})`,
      reference: `CLOSE-${period}`,
      source: 'closing',
      status: 'posted',
      reconciled: true,
      totalCents,
      lines,
    },
  };
}

export function buildReversalEntry(
  original: JournalEntry,
  newEntryNumber: string,
  reversalDate: string,
): JournalEntry {
  const reversalLines: JournalLine[] = original.lines.map((l) => ({
    accountId: l.accountId,
    accountCode: l.accountCode,
    accountName: l.accountName,
    debitCents: l.creditCents,
    creditCents: l.debitCents,
    memo: `Reversal of ${original.entryNumber}`,
  }));

  return {
    id: `je-rev-${Date.now()}`,
    ownerId: original.ownerId,
    entryNumber: newEntryNumber,
    date: reversalDate,
    period: reversalDate.slice(0, 7),
    memo: `Reversal of ${original.entryNumber}: ${original.memo}`,
    reference: `REV-${original.entryNumber}`,
    source: 'reversal',
    status: 'posted',
    reconciled: false,
    totalCents: original.totalCents,
    lines: reversalLines,
  };
}

export function computeAuditChecksum(
  previousHash: string,
  sequence: number,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
): string {
  const payload = `${previousHash}|${sequence}|${action}|${entityType}|${entityId}|${summary}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

export function verifyAuditChain(logs: AuditLogEntry[]): { valid: boolean; brokenAtSequence: number | null } {
  const ordered = [...logs].sort((a, b) => a.sequence - b.sequence);
  let expectedPrev = '0000000000000000';
  for (const log of ordered) {
    if (log.previousHash !== expectedPrev) {
      return { valid: false, brokenAtSequence: log.sequence };
    }
    const recomputed = computeAuditChecksum(
      log.previousHash,
      log.sequence,
      log.action,
      log.entityType,
      log.entityId,
      log.summary,
    );
    if (recomputed !== log.checksum) {
      return { valid: false, brokenAtSequence: log.sequence };
    }
    expectedPrev = log.checksum;
  }
  return { valid: true, brokenAtSequence: null };
}

export function buildCsvString(headers: string[], rows: (string | number)[][]): string {
  const escapeCell = (val: string | number) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  return [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
}

export function buildInventoryUseLines(params: {
  itemName: string;
  unit: string;
  quantityUsed: number;
  costUsedCents: number;
  inventoryAcc: Account;
  expenseAcc: Account;
  note?: string;
}): JournalLine[] {
  const { itemName, unit, quantityUsed, costUsedCents, inventoryAcc, expenseAcc, note } = params;
  if (costUsedCents <= 0) return [];
  const label = (note?.trim() || `Used ${quantityUsed} ${unit} of ${itemName}`).slice(0, 120);
  return [
    {
      accountId: expenseAcc.id,
      accountCode: expenseAcc.code,
      accountName: expenseAcc.name,
      debitCents: costUsedCents,
      creditCents: 0,
      memo: label,
    },
    {
      accountId: inventoryAcc.id,
      accountCode: inventoryAcc.code,
      accountName: inventoryAcc.name,
      debitCents: 0,
      creditCents: costUsedCents,
      memo: `Removed ${quantityUsed} ${unit} from stock`.slice(0, 120),
    },
  ];
}

export function buildInventorySaleLines(params: {
  itemName: string;
  unit: string;
  quantitySold: number;
  saleTotalCents: number;
  costRemovedCents: number;
  depositAcc: Account;
  incomeAcc: Account;
  inventoryAcc: Account;
  cogsAcc: Account;
}): JournalLine[] {
  const {
    itemName,
    unit,
    quantitySold,
    saleTotalCents,
    costRemovedCents,
    depositAcc,
    incomeAcc,
    inventoryAcc,
    cogsAcc,
  } = params;

  const lines: JournalLine[] = [];
  if (saleTotalCents > 0) {
    lines.push(
      {
        accountId: depositAcc.id,
        accountCode: depositAcc.code,
        accountName: depositAcc.name,
        debitCents: saleTotalCents,
        creditCents: 0,
        memo: `Received for ${quantitySold} ${unit} ${itemName}`.slice(0, 120),
      },
      {
        accountId: incomeAcc.id,
        accountCode: incomeAcc.code,
        accountName: incomeAcc.name,
        debitCents: 0,
        creditCents: saleTotalCents,
        memo: `Sold ${quantitySold} ${unit} ${itemName}`.slice(0, 120),
      },
    );
  }
  if (costRemovedCents > 0) {
    lines.push(
      {
        accountId: cogsAcc.id,
        accountCode: cogsAcc.code,
        accountName: cogsAcc.name,
        debitCents: costRemovedCents,
        creditCents: 0,
        memo: `Cost of ${quantitySold} ${unit} ${itemName}`.slice(0, 120),
      },
      {
        accountId: inventoryAcc.id,
        accountCode: inventoryAcc.code,
        accountName: inventoryAcc.name,
        debitCents: 0,
        creditCents: costRemovedCents,
        memo: `Stock sold (${quantitySold} ${unit})`.slice(0, 120),
      },
    );
  }
  return lines;
}

export interface DepreciationChargeItem {
  assetId: string;
  assetName: string;
  chargeCents: number;
  nextAccumulatedDepCents: number;
}

export function computeMonthlyDepreciationBatch(
  assets: FixedAsset[],
  onlyAssetIds?: string[],
): { items: DepreciationChargeItem[]; totalChargeCents: number } {
  const idFilter = onlyAssetIds ? new Set(onlyAssetIds) : null;
  const items: DepreciationChargeItem[] = [];
  let totalChargeCents = 0;

  for (const asset of assets) {
    if (asset.status !== 'active') continue;
    if (idFilter && !idFilter.has(asset.id)) continue;
    if (asset.usefulLifeMonths <= 0) continue;

    const depreciableTotal = Math.max(0, asset.costCents - asset.salvageValueCents);
    const remaining = Math.max(0, depreciableTotal - asset.accumulatedDepCents);
    if (remaining <= 0) continue;

    const monthlyRaw = Math.round(depreciableTotal / asset.usefulLifeMonths);
    const chargeCents = Math.min(remaining, Math.max(1, monthlyRaw));
    items.push({
      assetId: asset.id,
      assetName: asset.name,
      chargeCents,
      nextAccumulatedDepCents: asset.accumulatedDepCents + chargeCents,
    });
    totalChargeCents += chargeCents;
  }

  return { items, totalChargeCents };
}

export function buildFixedAssetSaleLines(params: {
  assetName: string;
  costCents: number;
  accumulatedDepCents?: number;
  salePriceCents: number;
  fixedAssetAcc: Account;
  depositAcc?: Account;
  gainAcc?: Account;
  lossAcc?: Account;
}): JournalLine[] {
  const {
    assetName,
    costCents,
    accumulatedDepCents = 0,
    salePriceCents,
    fixedAssetAcc,
    depositAcc,
    gainAcc,
    lossAcc,
  } = params;
  const carryingValueCents = Math.max(0, costCents - Math.max(0, accumulatedDepCents));
  const lines: JournalLine[] = [];

  if (salePriceCents > 0 && depositAcc) {
    lines.push({
      accountId: depositAcc.id,
      accountCode: depositAcc.code,
      accountName: depositAcc.name,
      debitCents: salePriceCents,
      creditCents: 0,
      memo: `Proceeds from selling ${assetName}`.slice(0, 120),
    });
  }

  if (carryingValueCents > 0) {
    lines.push({
      accountId: fixedAssetAcc.id,
      accountCode: fixedAssetAcc.code,
      accountName: fixedAssetAcc.name,
      debitCents: 0,
      creditCents: carryingValueCents,
      memo: `Remove sold/disposed asset: ${assetName}`.slice(0, 120),
    });
  }

  if (salePriceCents > carryingValueCents && gainAcc) {
    lines.push({
      accountId: gainAcc.id,
      accountCode: gainAcc.code,
      accountName: gainAcc.name,
      debitCents: 0,
      creditCents: salePriceCents - carryingValueCents,
      memo: `Profit from selling ${assetName}`.slice(0, 120),
    });
  } else if (salePriceCents < carryingValueCents && lossAcc) {
    lines.push({
      accountId: lossAcc.id,
      accountCode: lossAcc.code,
      accountName: lossAcc.name,
      debitCents: carryingValueCents - salePriceCents,
      creditCents: 0,
      memo:
        salePriceCents === 0
          ? `Write-off / disposal of ${assetName}`.slice(0, 120)
          : `Loss from selling ${assetName}`.slice(0, 120),
    });
  }

  return lines;
}

function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isReceivableOverdue(item: ReceivableItem, asOfDate: string = getTodayIsoDate()): boolean {
  const remaining = Math.max(0, item.amountCents - item.paidCents);
  if (remaining <= 0 || item.status === 'paid') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(item.dueDate)) return false;
  return item.dueDate < asOfDate;
}

export function computeReceivableSummary(
  items: ReceivableItem[],
  asOfDate: string = getTodayIsoDate(),
): ReceivableSummary {
  let totalBilledCents = 0;
  let totalPaidCents = 0;
  let totalOutstandingCents = 0;
  let openCount = 0;
  let overdueCount = 0;
  const openClients = new Set<string>();

  for (const item of items) {
    const amount = Math.max(0, Math.round(item.amountCents));
    const paid = Math.min(amount, Math.max(0, Math.round(item.paidCents)));
    const remaining = Math.max(0, amount - paid);
    totalBilledCents += amount;
    totalPaidCents += paid;
    totalOutstandingCents += remaining;
    if (remaining > 0) {
      openCount++;
      const key = item.clientName.trim().toLowerCase();
      if (key) openClients.add(key);
      if (isReceivableOverdue(item, asOfDate)) {
        overdueCount++;
      }
    }
  }

  return {
    totalBilledCents,
    totalPaidCents,
    totalOutstandingCents,
    openCount,
    overdueCount,
    clientCount: openClients.size,
  };
}

export function computeClientReceivableBalances(
  items: ReceivableItem[],
  asOfDate: string = getTodayIsoDate(),
): ClientReceivableBalance[] {
  const grouped = new Map<string, ClientReceivableBalance>();

  for (const item of items) {
    const displayName = item.clientName.trim() || 'Unnamed Client';
    const key = displayName.toLowerCase();
    const amount = Math.max(0, Math.round(item.amountCents));
    const paid = Math.min(amount, Math.max(0, Math.round(item.paidCents)));
    const remaining = Math.max(0, amount - paid);
    const isOpen = remaining > 0;
    const isOverdue = isReceivableOverdue(item, asOfDate);

    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        clientKey: key,
        clientName: displayName,
        totalBilledCents: amount,
        totalPaidCents: paid,
        remainingCents: remaining,
        itemCount: 1,
        openCount: isOpen ? 1 : 0,
        overdueCount: isOverdue ? 1 : 0,
        earliestDueDate: isOpen && /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate) ? item.dueDate : '',
      });
    } else {
      existing.totalBilledCents += amount;
      existing.totalPaidCents += paid;
      existing.remainingCents += remaining;
      existing.itemCount += 1;
      if (isOpen) {
        existing.openCount += 1;
        if (
          /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate) &&
          (!existing.earliestDueDate || item.dueDate < existing.earliestDueDate)
        ) {
          existing.earliestDueDate = item.dueDate;
        }
      }
      if (isOverdue) {
        existing.overdueCount += 1;
      }
    }
  }

  return Array.from(grouped.values()).sort((a, b) => {
    if (b.remainingCents !== a.remainingCents) {
      return b.remainingCents - a.remainingCents;
    }
    return a.clientName.localeCompare(b.clientName);
  });
}

export function buildReceivableCreateLines(params: {
  clientName: string;
  description: string;
  amountCents: number;
  receivableAcc: Account;
  creditAcc: Account;
}): JournalLine[] {
  const { clientName, description, amountCents, receivableAcc, creditAcc } = params;
  if (amountCents <= 0) return [];
  const label = `${clientName.trim()}: ${description.trim()}`.slice(0, 120);
  return [
    {
      accountId: receivableAcc.id,
      accountCode: receivableAcc.code,
      accountName: receivableAcc.name,
      debitCents: amountCents,
      creditCents: 0,
      memo: `Owed by ${label}`.slice(0, 120),
    },
    {
      accountId: creditAcc.id,
      accountCode: creditAcc.code,
      accountName: creditAcc.name,
      debitCents: 0,
      creditCents: amountCents,
      memo: label,
    },
  ];
}

export function buildReceivablePaymentLines(params: {
  clientName: string;
  description: string;
  paymentCents: number;
  depositAcc: Account;
  receivableAcc: Account;
}): JournalLine[] {
  const { clientName, description, paymentCents, depositAcc, receivableAcc } = params;
  if (paymentCents <= 0) return [];
  const label = `${clientName.trim()}: ${description.trim()}`.slice(0, 120);
  return [
    {
      accountId: depositAcc.id,
      accountCode: depositAcc.code,
      accountName: depositAcc.name,
      debitCents: paymentCents,
      creditCents: 0,
      memo: `Collected from ${label}`.slice(0, 120),
    },
    {
      accountId: receivableAcc.id,
      accountCode: receivableAcc.code,
      accountName: receivableAcc.name,
      debitCents: 0,
      creditCents: paymentCents,
      memo: `Reduced balance owed by ${clientName.trim()}`.slice(0, 120),
    },
  ];
}

function extractClientLabelFromEntry(entry: JournalEntry): string {
  const payMatch = /^Payment from ([^:]+):/i.exec(entry.memo);
  if (payMatch?.[1]) return payMatch[1].trim();
  const addMatch = /^Receivable:\s*([^—]+)—/i.exec(entry.memo);
  if (addMatch?.[1]) return addMatch[1].trim();
  if (entry.reference.startsWith('PAY-') || entry.reference.startsWith('AR-')) {
    return entry.reference.replace(/^(PAY-|AR-)/, '').trim();
  }
  return '';
}

export function extractReceivableActivity(
  entries: JournalEntry[],
  accounts: Account[],
): ReceivableActivityRow[] {
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const receivableIds = new Set(
    accounts.filter((a) => a.code === '1200').map((a) => a.id),
  );
  if (receivableIds.size === 0) return [];

  const rows: ReceivableActivityRow[] = [];
  for (const entry of entries) {
    if (entry.status !== 'posted') continue;
    const arLine = entry.lines.find((l) => receivableIds.has(l.accountId));
    if (!arLine) continue;

    const otherLines = entry.lines.filter((l) => !receivableIds.has(l.accountId));
    const primaryOther = otherLines[0];
    const otherAcc = primaryOther ? accMap.get(primaryOther.accountId) : undefined;
    const counterAccountLabel = otherAcc
      ? `${otherAcc.code} · ${otherAcc.name}`
      : primaryOther
      ? `${primaryOther.accountCode} · ${primaryOther.accountName}`
      : 'Other Account';

    const clientLabel = extractClientLabelFromEntry(entry);

    if (arLine.creditCents > 0) {
      rows.push({
        entryId: entry.id,
        entryNumber: entry.entryNumber,
        date: entry.date,
        kind: 'payment',
        clientLabel,
        memo: entry.memo,
        counterAccountLabel,
        amountCents: arLine.creditCents,
      });
    } else if (arLine.debitCents > 0) {
      const isLoan = Boolean(otherAcc?.isCash);
      rows.push({
        entryId: entry.id,
        entryNumber: entry.entryNumber,
        date: entry.date,
        kind: isLoan ? 'loan' : 'charge',
        clientLabel,
        memo: entry.memo,
        counterAccountLabel,
        amountCents: arLine.debitCents,
      });
    }
  }

  return rows.sort((a, b) => {
    if (b.date !== a.date) return b.date.localeCompare(a.date);
    return b.entryNumber.localeCompare(a.entryNumber);
  });
}

export interface ReceivablePaymentRollback {
  receivableId: string;
  clientName: string;
  description: string;
  rollbackCents: number;
  nextPaidCents: number;
  nextStatus: ReceivableStatus;
}

export function parseReceivableIdFromPaymentEntryId(entryId: string): string | null {
  if (!entryId.startsWith('je-ar-pay-')) return null;
  const rest = entryId.slice('je-ar-pay-'.length);
  const sepIdx = rest.indexOf('--');
  if (sepIdx <= 0) return null;
  const id = rest.slice(0, sepIdx).trim();
  return id || null;
}

export function findReceivablePaymentRollback(params: {
  entry: JournalEntry;
  receivables: ReceivableItem[];
  accounts: Account[];
}): ReceivablePaymentRollback | null {
  const { entry, receivables, accounts } = params;
  if (!receivables.length) return null;

  const isPaymentEntry =
    entry.source === 'receivable' ||
    entry.id.startsWith('je-ar-pay-') ||
    /^Payment from /i.test(entry.memo);
  if (!isPaymentEntry) return null;

  const receivableAccountIds = new Set(
    accounts.filter((a) => a.code === '1200').map((a) => a.id),
  );
  const creditLine = entry.lines.find(
    (l) =>
      l.creditCents > 0 &&
      (receivableAccountIds.has(l.accountId) || l.accountCode === '1200'),
  );
  const paymentCents = creditLine?.creditCents ?? 0;
  if (paymentCents <= 0) return null;

  // 1. Exact ID link embedded in newer je-ar-pay-<receivableId>--<suffix> IDs
  const linkedId = parseReceivableIdFromPaymentEntryId(entry.id);
  let target: ReceivableItem | undefined = linkedId
    ? receivables.find((r) => r.id === linkedId)
    : undefined;

  // 2. Fallback matching for legacy payment entries (memo + line memo + client)
  if (!target) {
    const entryMemoLower = entry.memo.trim().toLowerCase();
    const lineMemosLower = entry.lines.map((l) => l.memo.trim().toLowerCase());
    const exactMemoMatches = receivables.filter((r) => {
      if ((r.paidCents ?? 0) <= 0) return false;
      const client = r.clientName.trim().toLowerCase();
      const desc = r.description.trim().toLowerCase();
      if (!client || !desc) return false;
      const expectedPrefix = `payment from ${client}: ${desc}`;
      const expectedLinePrefix = `collected from ${client}: ${desc}`;
      return (
        entryMemoLower.startsWith(expectedPrefix) ||
        lineMemosLower.some((m) => m.startsWith(expectedLinePrefix))
      );
    });

    if (exactMemoMatches.length > 0) {
      target =
        exactMemoMatches.find((r) => (r.paidCents ?? 0) >= paymentCents) ??
        exactMemoMatches[0];
    } else {
      const clientLabel = extractClientLabelFromEntry(entry).trim().toLowerCase();
      if (clientLabel) {
        const clientCandidates = receivables.filter(
          (r) =>
            (r.paidCents ?? 0) >= paymentCents &&
            r.clientName.trim().toLowerCase() === clientLabel,
        );
        if (clientCandidates.length === 1) {
          target = clientCandidates[0];
        }
      }
    }
  }

  if (!target) return null;
  const currentPaid = Math.max(0, target.paidCents ?? 0);
  const rollbackCents = Math.min(currentPaid, paymentCents);
  if (rollbackCents <= 0) return null;

  const nextPaidCents = Math.max(0, currentPaid - rollbackCents);
  const nextStatus: ReceivableStatus =
    nextPaidCents >= target.amountCents
      ? 'paid'
      : nextPaidCents > 0
      ? 'partial'
      : 'unpaid';

  return {
    receivableId: target.id,
    clientName: target.clientName,
    description: target.description,
    rollbackCents,
    nextPaidCents,
    nextStatus,
  };
}

export function findUnappliedVoidedPaymentRollbacks(params: {
  entries: JournalEntry[];
  receivables: ReceivableItem[];
  accounts: Account[];
}): ReceivablePaymentRollback[] {
  const { entries, receivables, accounts } = params;
  if (!receivables.length) return [];

  const receivableAccountIds = new Set(
    accounts.filter((a) => a.code === '1200').map((a) => a.id),
  );
  let ledgerReceivableCents = 0;
  for (const entry of entries) {
    if (entry.status !== 'posted') continue;
    for (const line of entry.lines) {
      if (receivableAccountIds.has(line.accountId) || line.accountCode === '1200') {
        ledgerReceivableCents += line.debitCents - line.creditCents;
      }
    }
  }

  const listOutstandingCents = receivables.reduce(
    (sum, item) => sum + Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0)),
    0,
  );
  const diffCents = listOutstandingCents - ledgerReceivableCents;
  if (diffCents >= 0) return [];

  let remainingGap = -diffCents;
  const working = receivables.map((r) => ({ ...r }));
  const accumulated = new Map<string, ReceivablePaymentRollback>();

  const voidedEntries = entries
    .filter((e) => e.status === 'voided')
    .sort((a, b) => b.date.localeCompare(a.date) || b.entryNumber.localeCompare(a.entryNumber));

  for (const entry of voidedEntries) {
    if (remainingGap <= 0) break;
    const rollback = findReceivablePaymentRollback({
      entry,
      receivables: working,
      accounts,
    });
    if (!rollback || rollback.rollbackCents > remainingGap) continue;

    const target = working.find((r) => r.id === rollback.receivableId);
    if (!target) continue;
    target.paidCents = rollback.nextPaidCents;
    target.status = rollback.nextStatus;
    remainingGap -= rollback.rollbackCents;

    const existing = accumulated.get(rollback.receivableId);
    accumulated.set(rollback.receivableId, {
      receivableId: rollback.receivableId,
      clientName: rollback.clientName,
      description: rollback.description,
      rollbackCents: (existing?.rollbackCents ?? 0) + rollback.rollbackCents,
      nextPaidCents: rollback.nextPaidCents,
      nextStatus: rollback.nextStatus,
    });
  }

  return Array.from(accumulated.values());
}

// ============================================================
// Feature 2: Payables (Who You Owe) Helpers
// ============================================================

export function isPayableOverdue(item: PayableItem, asOfDate: string = getTodayIsoDate()): boolean {
  const remaining = Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0));
  if (remaining <= 0 || item.status === 'paid') return false;
  if (!item.dueDate) return false;
  return item.dueDate < asOfDate;
}

export function computePayableSummary(
  items: PayableItem[],
  asOfDate: string = getTodayIsoDate(),
): PayableSummary {
  let totalBilledCents = 0;
  let totalPaidCents = 0;
  let totalOutstandingCents = 0;
  let openCount = 0;
  let overdueCount = 0;
  const openVendors = new Set<string>();

  for (const item of items) {
    const amount = Math.max(0, item.amountCents ?? 0);
    const paid = Math.max(0, Math.min(amount, item.paidCents ?? 0));
    const remaining = Math.max(0, amount - paid);

    totalBilledCents += amount;
    totalPaidCents += paid;
    totalOutstandingCents += remaining;

    if (remaining > 0 && item.status !== 'paid') {
      openCount += 1;
      const key = item.vendorName.trim().toLowerCase();
      if (key) openVendors.add(key);
      if (isPayableOverdue(item, asOfDate)) {
        overdueCount += 1;
      }
    }
  }

  return {
    totalBilledCents,
    totalPaidCents,
    totalOutstandingCents,
    openCount,
    overdueCount,
    vendorCount: openVendors.size,
  };
}

export function computeVendorPayableBalances(
  items: PayableItem[],
  asOfDate: string = getTodayIsoDate(),
): VendorPayableBalance[] {
  const grouped = new Map<string, VendorPayableBalance>();

  for (const item of items) {
    const display = item.vendorName.trim() || 'Unnamed Vendor';
    const key = display.toLowerCase();
    const amount = Math.max(0, item.amountCents ?? 0);
    const paid = Math.max(0, Math.min(amount, item.paidCents ?? 0));
    const remaining = Math.max(0, amount - paid);
    const isOpen = remaining > 0 && item.status !== 'paid';
    const isOverdue = isPayableOverdue(item, asOfDate);

    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        vendorKey: key,
        vendorName: display,
        totalBilledCents: amount,
        totalPaidCents: paid,
        remainingCents: remaining,
        itemCount: 1,
        openCount: isOpen ? 1 : 0,
        overdueCount: isOverdue ? 1 : 0,
        earliestDueDate: isOpen && item.dueDate ? item.dueDate : '',
      });
    } else {
      existing.totalBilledCents += amount;
      existing.totalPaidCents += paid;
      existing.remainingCents += remaining;
      existing.itemCount += 1;
      if (isOpen) existing.openCount += 1;
      if (isOverdue) existing.overdueCount += 1;
      if (isOpen && item.dueDate && (!existing.earliestDueDate || item.dueDate < existing.earliestDueDate)) {
        existing.earliestDueDate = item.dueDate;
      }
    }
  }

  return Array.from(grouped.values()).sort((a, b) => {
    if (b.remainingCents !== a.remainingCents) return b.remainingCents - a.remainingCents;
    return a.vendorName.localeCompare(b.vendorName);
  });
}

export function buildPayableCreateLines(params: {
  vendorName: string;
  description: string;
  amountCents: number;
  debitAcc: Account;
  payableAcc: Account;
}): JournalLine[] {
  const { vendorName, description, amountCents, debitAcc, payableAcc } = params;
  if (amountCents <= 0) return [];
  const label = `${vendorName.trim()}: ${description.trim()}`.slice(0, 120);
  return [
    {
      accountId: debitAcc.id,
      accountCode: debitAcc.code,
      accountName: debitAcc.name,
      debitCents: amountCents,
      creditCents: 0,
      memo: label,
    },
    {
      accountId: payableAcc.id,
      accountCode: payableAcc.code,
      accountName: payableAcc.name,
      debitCents: 0,
      creditCents: amountCents,
      memo: `Owed to ${label}`.slice(0, 120),
    },
  ];
}

export function buildPayablePaymentLines(params: {
  vendorName: string;
  description: string;
  paymentCents: number;
  payableAcc: Account;
  paymentAcc: Account;
}): JournalLine[] {
  const { vendorName, description, paymentCents, payableAcc, paymentAcc } = params;
  if (paymentCents <= 0) return [];
  const label = `${vendorName.trim()}: ${description.trim()}`.slice(0, 120);
  return [
    {
      accountId: payableAcc.id,
      accountCode: payableAcc.code,
      accountName: payableAcc.name,
      debitCents: paymentCents,
      creditCents: 0,
      memo: `Paid ${label}`.slice(0, 120),
    },
    {
      accountId: paymentAcc.id,
      accountCode: paymentAcc.code,
      accountName: paymentAcc.name,
      debitCents: 0,
      creditCents: paymentCents,
      memo: `Payment to ${vendorName.trim()}`.slice(0, 120),
    },
  ];
}

function extractVendorLabelFromEntry(entry: JournalEntry): string {
  const payMatch = /^Paid payable to ([^:]+):/i.exec(entry.memo);
  if (payMatch?.[1]) return payMatch[1].trim();
  const addMatch = /^Payable:\s*([^—]+)—/i.exec(entry.memo);
  if (addMatch?.[1]) return addMatch[1].trim();
  if (entry.reference.startsWith('APPAY-') || entry.reference.startsWith('AP-')) {
    return entry.reference.replace(/^(APPAY-|AP-)/, '').trim();
  }
  return '';
}

export function extractPayableActivity(
  entries: JournalEntry[],
  accounts: Account[],
): PayableActivityRow[] {
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const payableIds = new Set(
    accounts.filter((a) => a.code === '2100' || a.code === '2200').map((a) => a.id),
  );
  if (payableIds.size === 0) return [];

  const rows: PayableActivityRow[] = [];
  for (const entry of entries) {
    if (entry.status !== 'posted') continue;
    const apLine = entry.lines.find((l) => payableIds.has(l.accountId));
    if (!apLine) continue;

    const otherLines = entry.lines.filter((l) => !payableIds.has(l.accountId));
    const primaryOther = otherLines[0];
    const otherAcc = primaryOther ? accMap.get(primaryOther.accountId) : undefined;
    const counterAccountLabel = otherAcc
      ? `${otherAcc.code} · ${otherAcc.name}`
      : primaryOther
      ? `${primaryOther.accountCode} · ${primaryOther.accountName}`
      : 'Other Account';

    const vendorLabel = extractVendorLabelFromEntry(entry);

    if (apLine.debitCents > 0) {
      rows.push({
        entryId: entry.id,
        entryNumber: entry.entryNumber,
        date: entry.date,
        kind: 'payment',
        vendorLabel,
        memo: entry.memo,
        counterAccountLabel,
        amountCents: apLine.debitCents,
      });
    } else if (apLine.creditCents > 0) {
      const isLoan = Boolean(otherAcc?.isCash);
      rows.push({
        entryId: entry.id,
        entryNumber: entry.entryNumber,
        date: entry.date,
        kind: isLoan ? 'loan' : 'bill',
        vendorLabel,
        memo: entry.memo,
        counterAccountLabel,
        amountCents: apLine.creditCents,
      });
    }
  }

  return rows.sort((a, b) => {
    if (b.date !== a.date) return b.date.localeCompare(a.date);
    return b.entryNumber.localeCompare(a.entryNumber);
  });
}

export interface PayablePaymentRollback {
  payableId: string;
  vendorName: string;
  description: string;
  rollbackCents: number;
  nextPaidCents: number;
  nextStatus: PayableStatus;
}

export function parsePayableIdFromPaymentEntryId(entryId: string): string | null {
  if (!entryId.startsWith('je-ap-pay-')) return null;
  const rest = entryId.slice('je-ap-pay-'.length);
  const sepIdx = rest.indexOf('--');
  if (sepIdx <= 0) return null;
  const id = rest.slice(0, sepIdx).trim();
  return id || null;
}

export function findPayablePaymentRollback(params: {
  entry: JournalEntry;
  payables: PayableItem[];
  accounts: Account[];
}): PayablePaymentRollback | null {
  const { entry, payables, accounts } = params;
  if (!payables.length) return null;

  const isPaymentEntry =
    entry.source === 'payable' ||
    entry.source === 'payable_payment' ||
    entry.id.startsWith('je-ap-pay-') ||
    /^Paid payable to /i.test(entry.memo);
  if (!isPaymentEntry) return null;

  const payableIds = new Set(
    accounts.filter((a) => a.code === '2100' || a.code === '2200').map((a) => a.id),
  );
  const debitLine = entry.lines.find(
    (l) =>
      l.debitCents > 0 &&
      (payableIds.has(l.accountId) || l.accountCode === '2100' || l.accountCode === '2200'),
  );
  const paymentCents = debitLine?.debitCents ?? 0;
  if (paymentCents <= 0) return null;

  const linkedId = parsePayableIdFromPaymentEntryId(entry.id);
  let target: PayableItem | undefined = linkedId
    ? payables.find((p) => p.id === linkedId)
    : undefined;

  if (!target) {
    const entryMemoLower = entry.memo.trim().toLowerCase();
    const matches = payables.filter((p) => {
      if ((p.paidCents ?? 0) <= 0) return false;
      const vendor = p.vendorName.trim().toLowerCase();
      const desc = p.description.trim().toLowerCase();
      return vendor && desc && entryMemoLower.startsWith(`paid payable to ${vendor}: ${desc}`);
    });
    if (matches.length > 0) {
      target = matches.find((p) => (p.paidCents ?? 0) >= paymentCents) ?? matches[0];
    }
  }

  if (!target) return null;
  const currentPaid = Math.max(0, target.paidCents ?? 0);
  const rollbackCents = Math.min(currentPaid, paymentCents);
  if (rollbackCents <= 0) return null;

  const nextPaidCents = Math.max(0, currentPaid - rollbackCents);
  const nextStatus: PayableStatus =
    nextPaidCents >= target.amountCents
      ? 'paid'
      : nextPaidCents > 0
      ? 'partial'
      : 'unpaid';

  return {
    payableId: target.id,
    vendorName: target.vendorName,
    description: target.description,
    rollbackCents,
    nextPaidCents,
    nextStatus,
  };
}

export function findUnappliedVoidedPayableRollbacks(params: {
  entries: JournalEntry[];
  payables: PayableItem[];
  accounts: Account[];
}): PayablePaymentRollback[] {
  const { entries, payables, accounts } = params;
  if (!payables.length) return [];

  const payableIds = new Set(
    accounts.filter((a) => a.code === '2100' || a.code === '2200').map((a) => a.id),
  );
  let ledgerPayableCents = 0;
  for (const entry of entries) {
    if (entry.status !== 'posted') continue;
    for (const line of entry.lines) {
      if (payableIds.has(line.accountId) || line.accountCode === '2100' || line.accountCode === '2200') {
        ledgerPayableCents += line.creditCents - line.debitCents;
      }
    }
  }

  const listOutstandingCents = payables.reduce(
    (sum, item) => sum + Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0)),
    0,
  );
  const diffCents = listOutstandingCents - ledgerPayableCents;
  if (diffCents >= 0) return [];

  let remainingGap = -diffCents;
  const working = payables.map((p) => ({ ...p }));
  const accumulated = new Map<string, PayablePaymentRollback>();

  const voidedEntries = entries
    .filter((e) => e.status === 'voided')
    .sort((a, b) => b.date.localeCompare(a.date) || b.entryNumber.localeCompare(a.entryNumber));

  for (const entry of voidedEntries) {
    if (remainingGap <= 0) break;
    const rollback = findPayablePaymentRollback({
      entry,
      payables: working,
      accounts,
    });
    if (!rollback || rollback.rollbackCents > remainingGap) continue;

    const target = working.find((p) => p.id === rollback.payableId);
    if (!target) continue;
    target.paidCents = rollback.nextPaidCents;
    target.status = rollback.nextStatus;
    remainingGap -= rollback.rollbackCents;

    const existing = accumulated.get(rollback.payableId);
    accumulated.set(rollback.payableId, {
      payableId: rollback.payableId,
      vendorName: rollback.vendorName,
      description: rollback.description,
      rollbackCents: (existing?.rollbackCents ?? 0) + rollback.rollbackCents,
      nextPaidCents: rollback.nextPaidCents,
      nextStatus: rollback.nextStatus,
    });
  }

  return Array.from(accumulated.values());
}

// ============================================================
// Feature 4: Aging Report (Overdue Breakdown for AR & AP)
// ============================================================

function diffCalendarDays(laterIso: string, earlierIso: string): number {
  const [y1, m1, d1] = laterIso.split('-').map(Number);
  const [y2, m2, d2] = earlierIso.split('-').map(Number);
  const t1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const t2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.floor((t1 - t2) / 86_400_000);
}

function classifyAgingBucket(daysOverdue: number): AgingBucketKey {
  if (daysOverdue <= 0) return 'current';
  if (daysOverdue <= 30) return 'days_1_30';
  if (daysOverdue <= 60) return 'days_31_60';
  if (daysOverdue <= 90) return 'days_61_90';
  return 'days_90_plus';
}

function buildAgingSummary(
  items: Array<{ id: string; partyName: string; description: string; issueDate: string; dueDate: string; remainingCents: number }>,
  asOfDate: string,
): AgingSummary {
  let currentCents = 0;
  let days1To30Cents = 0;
  let days31To60Cents = 0;
  let days61To90Cents = 0;
  let days90PlusCents = 0;
  const rows: AgingRow[] = [];

  for (const item of items) {
    if (item.remainingCents <= 0) continue;
    const refDate = item.dueDate || '';
    const daysOverdue = refDate ? Math.max(0, diffCalendarDays(asOfDate, refDate)) : 0;
    const bucket = classifyAgingBucket(daysOverdue);

    if (bucket === 'current') currentCents += item.remainingCents;
    else if (bucket === 'days_1_30') days1To30Cents += item.remainingCents;
    else if (bucket === 'days_31_60') days31To60Cents += item.remainingCents;
    else if (bucket === 'days_61_90') days61To90Cents += item.remainingCents;
    else days90PlusCents += item.remainingCents;

    rows.push({
      id: item.id,
      partyName: item.partyName,
      description: item.description,
      issueDate: item.issueDate,
      dueDate: item.dueDate,
      remainingCents: item.remainingCents,
      daysOverdue,
      bucket,
    });
  }

  rows.sort((a, b) => b.daysOverdue - a.daysOverdue || b.remainingCents - a.remainingCents);

  return {
    currentCents,
    days1To30Cents,
    days31To60Cents,
    days61To90Cents,
    days90PlusCents,
    totalCents: currentCents + days1To30Cents + days31To60Cents + days61To90Cents + days90PlusCents,
    rows,
  };
}

export function computeAgingReport(
  receivables: ReceivableItem[],
  payables: PayableItem[],
  asOfDate: string = getTodayIsoDate(),
): AgingReport {
  const openAr = receivables
    .filter((r) => r.status !== 'paid')
    .map((r) => ({
      id: r.id,
      partyName: r.clientName,
      description: r.description,
      issueDate: r.issueDate,
      dueDate: r.dueDate,
      remainingCents: Math.max(0, (r.amountCents ?? 0) - (r.paidCents ?? 0)),
    }))
    .filter((r) => r.remainingCents > 0);

  const openAp = payables
    .filter((p) => p.status !== 'paid')
    .map((p) => ({
      id: p.id,
      partyName: p.vendorName,
      description: p.description,
      issueDate: p.issueDate,
      dueDate: p.dueDate,
      remainingCents: Math.max(0, (p.amountCents ?? 0) - (p.paidCents ?? 0)),
    }))
    .filter((p) => p.remainingCents > 0);

  return {
    asOfDate,
    receivables: buildAgingSummary(openAr, asOfDate),
    payables: buildAgingSummary(openAp, asOfDate),
  };
}

// ============================================================
// Feature 5: Date-Range Helpers & Income Comparison
// ============================================================

export function getPeriodBounds(period: string): { startDate: string; endDate: string } {
  const [yStr, mStr] = period.split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const month = Number(mStr) || 1;
  const lastDay = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, '0');
  return {
    startDate: `${year}-${mm}-01`,
    endDate: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function getYtdBounds(period: string): { startDate: string; endDate: string } {
  const year = period.slice(0, 4);
  const { endDate } = getPeriodBounds(period);
  return {
    startDate: `${year}-01-01`,
    endDate,
  };
}

function calcDeltaPct(currentCents: number, previousCents: number): number | null {
  if (previousCents === 0) return currentCents === 0 ? 0 : null;
  return Math.round(((currentCents - previousCents) / Math.abs(previousCents)) * 1000) / 10;
}

function mergeComparisonLines(
  currentLines: StatementLine[],
  previousLines: StatementLine[],
): IncomeComparisonLine[] {
  const map = new Map<string, IncomeComparisonLine>();
  for (const line of currentLines) {
    map.set(line.accountId, {
      accountId: line.accountId,
      code: line.code,
      name: line.name,
      currentCents: line.amountCents,
      previousCents: 0,
      deltaCents: line.amountCents,
      deltaPct: null,
    });
  }
  for (const line of previousLines) {
    const existing = map.get(line.accountId);
    if (existing) {
      existing.previousCents = line.amountCents;
      existing.deltaCents = existing.currentCents - line.amountCents;
      existing.deltaPct = calcDeltaPct(existing.currentCents, line.amountCents);
    } else {
      map.set(line.accountId, {
        accountId: line.accountId,
        code: line.code,
        name: line.name,
        currentCents: 0,
        previousCents: line.amountCents,
        deltaCents: -line.amountCents,
        deltaPct: calcDeltaPct(0, line.amountCents),
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
}

export function computeIncomeComparison(
  current: IncomeStatementReport,
  previous: IncomeStatementReport,
): IncomeComparisonReport {
  const netDelta = current.netIncomeCents - previous.netIncomeCents;
  return {
    currentLabel: current.period,
    previousLabel: previous.period,
    revenueLines: mergeComparisonLines(current.revenueLines, previous.revenueLines),
    expenseLines: mergeComparisonLines(current.expenseLines, previous.expenseLines),
    totalRevenueCurrentCents: current.totalRevenueCents,
    totalRevenuePreviousCents: previous.totalRevenueCents,
    totalExpenseCurrentCents: current.totalExpenseCents,
    totalExpensePreviousCents: previous.totalExpenseCents,
    netIncomeCurrentCents: current.netIncomeCents,
    netIncomePreviousCents: previous.netIncomeCents,
    netIncomeDeltaCents: netDelta,
    netIncomeDeltaPct: calcDeltaPct(current.netIncomeCents, previous.netIncomeCents),
  };
}




