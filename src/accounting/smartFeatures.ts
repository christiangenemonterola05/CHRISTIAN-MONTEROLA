import { computeTrialBalance, formatMoney } from './engine';
import { filterAndRankAccounts } from './accountSearch';
import type {
  Account,
  CostCenter,
  CurrencyCode,
  EntryTemplateMode,
  JournalEntry,
  PayableItem,
  ReceivableItem,
  RecurringBill,
} from './types';

// ---------------------------------------------------------------------------
// Shared text normalization helpers
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'from', 'with', 'into', 'paid', 'pay', 'payment',
  'bill', 'bills', 'monthly', 'received', 'receive', 'spent', 'spend',
  'bought', 'buy', 'purchase', 'transfer', 'via', 'using', 'cash', 'bank',
  'card', 'online', 'today', 'yesterday', 'this', 'that', 'item', 'entry',
  'ref', 'inv', 'invoice', 'rec', 'receipt', 'php', 'usd', 'eur', 'gbp',
]);

export function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractKeywords(raw: string): string[] {
  const norm = normalizeText(raw);
  if (!norm) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of norm.split(' ')) {
    if (token.length < 2) continue;
    if (/^\d+$/.test(token)) continue;
    if (STOP_WORDS.has(token)) continue;
    if (!seen.has(token)) {
      seen.add(token);
      out.push(token);
    }
  }
  return out;
}

function tokenOverlapScore(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let hits = 0;
  for (const tok of a) {
    if (setB.has(tok)) hits += 1;
    else {
      for (const candidate of setB) {
        if (candidate.length >= 4 && tok.length >= 4 && (candidate.startsWith(tok) || tok.startsWith(candidate))) {
          hits += 0.7;
          break;
        }
      }
    }
  }
  return hits / Math.max(a.length, Math.min(b.length, 4));
}

function parseIsoDateUtc(iso: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

function addDaysIso(iso: string, days: number): string {
  const dt = parseIsoDateUtc(iso);
  if (!dt) return iso;
  dt.setUTCDate(dt.getUTCDate() + days);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const a = parseIsoDateUtc(fromIso);
  const b = parseIsoDateUtc(toIso);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

function getDaysOverdue(dueDate: string, todayDate: string): number {
  if (!dueDate || !todayDate || dueDate >= todayDate) return 0;
  return Math.max(0, diffDaysIso(dueDate, todayDate));
}

function getPriorPeriod(period: string): string {
  const [yStr, mStr] = period.split('-');
  let y = Number(yStr);
  let m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return period;
  m -= 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Feature #1: Learning Auto-Categorization
// ---------------------------------------------------------------------------

export interface LearnedPattern {
  normalizedMemo: string;
  sampleMemo: string;
  keywords: string[];
  mode: EntryTemplateMode;
  categoryAccountId: string;
  paymentAccountId: string;
  costCenterId?: string;
  count: number;
  lastDate: string;
}

export interface HistorySuggestion {
  categoryAccountId: string;
  paymentAccountId: string;
  costCenterId?: string;
  confidence: number; // 0..100
  matchCount: number;
  sourceMemo: string;
  reason: string;
}

function classifyEntryForLearning(
  entry: JournalEntry,
  accountMap: Map<string, Account>,
): { mode: EntryTemplateMode; categoryAccountId: string; paymentAccountId: string } | null {
  if (entry.status !== 'posted') return null;
  if (entry.source === 'reversal' || entry.source === 'closing') return null;
  if (!entry.lines || entry.lines.length !== 2) return null;

  const drLine = entry.lines.find((l) => l.debitCents > 0);
  const crLine = entry.lines.find((l) => l.creditCents > 0);
  if (!drLine || !crLine) return null;

  const drAcc = accountMap.get(drLine.accountId);
  const crAcc = accountMap.get(crLine.accountId);
  if (!drAcc || !crAcc || !drAcc.isActive || !crAcc.isActive) return null;

  if (drAcc.type === 'expense' && (crAcc.isCash || crAcc.type === 'liability')) {
    return { mode: 'quick_expense', categoryAccountId: drAcc.id, paymentAccountId: crAcc.id };
  }
  if (crAcc.type === 'revenue' && drAcc.isCash) {
    return { mode: 'quick_income', categoryAccountId: crAcc.id, paymentAccountId: drAcc.id };
  }
  if (drAcc.type === 'liability' && crAcc.isCash) {
    return { mode: 'payable_payment', categoryAccountId: drAcc.id, paymentAccountId: crAcc.id };
  }
  return null;
}

export function learnAccountPatterns(
  entries: JournalEntry[],
  accounts: Account[],
  costCenters: CostCenter[] = [],
): LearnedPattern[] {
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const activeCcIds = new Set(costCenters.filter((c) => c.isActive).map((c) => c.id));
  const grouped = new Map<string, LearnedPattern>();

  for (const entry of entries) {
    const classified = classifyEntryForLearning(entry, accountMap);
    if (!classified) continue;
    const norm = normalizeText(entry.memo);
    if (!norm) continue;
    const validCc = entry.costCenterId && activeCcIds.has(entry.costCenterId) ? entry.costCenterId : undefined;
    const key = `${classified.mode}|${norm}|${classified.categoryAccountId}|${classified.paymentAccountId}|${validCc ?? ''}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.count += 1;
      if (entry.date > existing.lastDate) {
        existing.lastDate = entry.date;
        existing.sampleMemo = entry.memo.trim();
      }
    } else {
      grouped.set(key, {
        normalizedMemo: norm,
        sampleMemo: entry.memo.trim(),
        keywords: extractKeywords(entry.memo),
        mode: classified.mode,
        categoryAccountId: classified.categoryAccountId,
        paymentAccountId: classified.paymentAccountId,
        ...(validCc ? { costCenterId: validCc } : {}),
        count: 1,
        lastDate: entry.date,
      });
    }
  }

  return Array.from(grouped.values()).sort(
    (a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate),
  );
}

export function suggestFromHistory(
  memo: string,
  mode: EntryTemplateMode,
  entries: JournalEntry[],
  accounts: Account[],
  costCenters: CostCenter[] = [],
): HistorySuggestion | null {
  const norm = normalizeText(memo);
  if (norm.length < 2) return null;
  const queryTokens = extractKeywords(memo);
  const patterns = learnAccountPatterns(entries, accounts, costCenters).filter((p) => p.mode === mode);
  if (patterns.length === 0) return null;

  let best: { pattern: LearnedPattern; score: number; reason: string } | null = null;

  for (const p of patterns) {
    let score = 0;
    let reason = '';

    if (p.normalizedMemo === norm) {
      score = 100 + Math.min(20, p.count * 4);
      reason = `Matches previous entry "${p.sampleMemo}"`;
    } else if (p.normalizedMemo.includes(norm) || norm.includes(p.normalizedMemo)) {
      const lenRatio =
        Math.min(p.normalizedMemo.length, norm.length) /
        Math.max(p.normalizedMemo.length, norm.length);
      score = 65 + lenRatio * 25 + Math.min(12, p.count * 3);
      reason = `Similar to "${p.sampleMemo}"`;
    } else if (queryTokens.length > 0 && p.keywords.length > 0) {
      const overlap = tokenOverlapScore(queryTokens, p.keywords);
      if (overlap >= 0.4) {
        score = 35 + overlap * 45 + Math.min(10, p.count * 2);
        reason = `Learned from "${p.sampleMemo}"`;
      }
    }

    if (score > 0 && (!best || score > best.score || (score === best.score && p.lastDate > best.pattern.lastDate))) {
      best = { pattern: p, score, reason };
    }
  }

  if (!best || best.score < 45) return null;

  return {
    categoryAccountId: best.pattern.categoryAccountId,
    paymentAccountId: best.pattern.paymentAccountId,
    ...(best.pattern.costCenterId ? { costCenterId: best.pattern.costCenterId } : {}),
    confidence: Math.min(99, Math.round(best.score)),
    matchCount: best.pattern.count,
    sourceMemo: best.pattern.sampleMemo,
    reason: best.reason,
  };
}

// ---------------------------------------------------------------------------
// Feature #2: Duplicate & Unusual Spending Alerts
// ---------------------------------------------------------------------------

export interface DuplicateMatch {
  entry: JournalEntry;
  reason: string;
}

export function findPossibleDuplicateEntries(params: {
  date: string;
  totalCents: number;
  memo: string;
  entries: JournalEntry[];
  excludeEntryId?: string;
}): DuplicateMatch[] {
  const { date, totalCents, memo, entries, excludeEntryId } = params;
  if (!totalCents || totalCents <= 0 || !date) return [];

  const normMemo = normalizeText(memo);
  const memoTokens = extractKeywords(memo);
  const matches: DuplicateMatch[] = [];

  for (const entry of entries) {
    if (entry.id === excludeEntryId) continue;
    if (entry.status === 'voided' || entry.source === 'reversal' || entry.source === 'closing') continue;
    if (entry.totalCents !== totalCents) continue;

    const dayGap = Math.abs(diffDaysIso(date, entry.date));
    const entryNorm = normalizeText(entry.memo);
    const entryTokens = extractKeywords(entry.memo);
    const overlap = tokenOverlapScore(memoTokens, entryTokens);
    const sameMemo = Boolean(normMemo && entryNorm && (normMemo === entryNorm || overlap >= 0.5));

    if (dayGap === 0 && (sameMemo || !normMemo)) {
      matches.push({
        entry,
        reason: sameMemo
          ? 'Same date, amount, and note'
          : 'Same date and exact amount',
      });
    } else if (dayGap === 0 && normMemo && entryNorm) {
      matches.push({
        entry,
        reason: 'Same date and exact amount',
      });
    } else if (dayGap <= 2 && sameMemo) {
      matches.push({
        entry,
        reason: `${dayGap === 1 ? '1 day' : `${dayGap} days`} apart with same amount & note`,
      });
    }
  }

  return matches.slice(0, 3);
}

export interface UnusualSpendingAlert {
  accountId: string;
  accountCode: string;
  accountName: string;
  currentCents: number;
  averageCents: number;
  deltaCents: number;
  ratio: number; // e.g. 2.1x
  comparedMonths: number;
}

export function detectUnusualSpending(params: {
  accounts: Account[];
  entries: JournalEntry[];
  period: string;
  minRatio?: number;
  minDeltaCents?: number;
}): UnusualSpendingAlert[] {
  const {
    accounts,
    entries,
    period,
    minRatio = 1.5,
    minDeltaCents = 50000, // 500.00 default units
  } = params;

  const expenseAccounts = accounts.filter((a) => a.type === 'expense');
  if (expenseAccounts.length === 0) return [];

  const priorPeriods = [
    getPriorPeriod(period),
    getPriorPeriod(getPriorPeriod(period)),
    getPriorPeriod(getPriorPeriod(getPriorPeriod(period))),
  ];

  // Sum net expense per account per period (posted, non-closing entries only)
  const totalsByPeriod = new Map<string, Map<string, number>>();
  for (const p of [period, ...priorPeriods]) {
    totalsByPeriod.set(p, new Map());
  }

  const expenseIds = new Set(expenseAccounts.map((a) => a.id));
  for (const entry of entries) {
    if (entry.status !== 'posted' || entry.source === 'closing') continue;
    const bucket = totalsByPeriod.get(entry.period);
    if (!bucket) continue;
    for (const line of entry.lines) {
      if (!expenseIds.has(line.accountId)) continue;
      const net = line.debitCents - line.creditCents;
      bucket.set(line.accountId, (bucket.get(line.accountId) ?? 0) + net);
    }
  }

  const currentMap = totalsByPeriod.get(period) ?? new Map();
  const alerts: UnusualSpendingAlert[] = [];

  for (const acc of expenseAccounts) {
    const currentCents = currentMap.get(acc.id) ?? 0;
    if (currentCents <= 0) continue;

    const priorValues: number[] = [];
    for (const pp of priorPeriods) {
      const val = totalsByPeriod.get(pp)?.get(acc.id) ?? 0;
      if (val > 0) priorValues.push(val);
    }
    if (priorValues.length === 0) continue;

    const averageCents = Math.round(priorValues.reduce((s, v) => s + v, 0) / priorValues.length);
    const deltaCents = currentCents - averageCents;
    const ratio = averageCents > 0 ? currentCents / averageCents : 0;

    if (ratio >= minRatio && deltaCents >= minDeltaCents) {
      alerts.push({
        accountId: acc.id,
        accountCode: acc.code,
        accountName: acc.name,
        currentCents,
        averageCents,
        deltaCents,
        ratio: Number(ratio.toFixed(1)),
        comparedMonths: priorValues.length,
      });
    }
  }

  return alerts.sort((a, b) => b.deltaCents - a.deltaCents);
}

// ---------------------------------------------------------------------------
// Feature #3: Smart Cash-Flow Forecast (30 / 60 / 90 days)
// ---------------------------------------------------------------------------

export interface ForecastItem {
  id: string;
  kind: 'receivable' | 'payable' | 'recurring';
  label: string;
  dueDate: string;
  amountCents: number; // positive = inflow, negative = outflow
  overdue?: boolean;
}

export interface ForecastBucket {
  horizonDays: 30 | 60 | 90;
  endDate: string;
  inflowReceivablesCents: number;
  outflowPayablesCents: number;
  outflowRecurringCents: number;
  netChangeCents: number;
  projectedCashCents: number;
}

export interface CashFlowForecastReport {
  asOfDate: string;
  currentCashCents: number;
  buckets: ForecastBucket[];
  upcomingItems: ForecastItem[];
  undatedReceivablesCents: number;
  undatedPayablesCents: number;
  shortfallWarning: string | null;
}

function listRecurringOccurrences(
  bill: RecurringBill,
  startDateIso: string,
  endDateIso: string,
): string[] {
  const start = parseIsoDateUtc(startDateIso);
  const end = parseIsoDateUtc(endDateIso);
  if (!start || !end) return [];

  const dates: string[] = [];
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();

  for (let i = 0; i < 5; i++) {
    const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const clampedDay = Math.min(Math.max(1, Math.round(bill.dueDay || 1)), daysInMonth);
    const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
    const period = iso.slice(0, 7);

    const alreadyLoggedThisMonth = bill.lastLoggedPeriod === period;
    if (!alreadyLoggedThisMonth && iso >= startDateIso && iso <= endDateIso) {
      dates.push(iso);
    }

    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }

  return dates;
}

export function computeCashFlowForecast(params: {
  accounts: Account[];
  entries: JournalEntry[];
  receivables: ReceivableItem[];
  payables: PayableItem[];
  recurringBills: RecurringBill[];
  asOfDate: string;
}): CashFlowForecastReport {
  const { accounts, entries, receivables, payables, recurringBills, asOfDate } = params;
  const tb = computeTrialBalance(accounts, entries);
  const cashAccountIds = new Set(accounts.filter((a) => a.isCash && a.isActive).map((a) => a.id));
  const currentCashCents = tb.rows
    .filter((r) => cashAccountIds.has(r.accountId))
    .reduce((sum, r) => sum + r.netBalanceCents, 0);

  const horizon90End = addDaysIso(asOfDate, 90);
  const upcomingItems: ForecastItem[] = [];
  let undatedReceivablesCents = 0;
  let undatedPayablesCents = 0;

  for (const r of receivables) {
    const rem = Math.max(0, (r.amountCents ?? 0) - (r.paidCents ?? 0));
    if (rem <= 0) continue;
    if (!r.dueDate) {
      undatedReceivablesCents += rem;
      continue;
    }
    if (r.dueDate <= horizon90End) {
      upcomingItems.push({
        id: `ar-${r.id}`,
        kind: 'receivable',
        label: `${r.clientName} · ${r.description}`,
        dueDate: r.dueDate,
        amountCents: rem,
        overdue: r.dueDate < asOfDate,
      });
    }
  }

  for (const p of payables) {
    const rem = Math.max(0, (p.amountCents ?? 0) - (p.paidCents ?? 0));
    if (rem <= 0) continue;
    if (!p.dueDate) {
      undatedPayablesCents += rem;
      continue;
    }
    if (p.dueDate <= horizon90End) {
      upcomingItems.push({
        id: `ap-${p.id}`,
        kind: 'payable',
        label: `${p.vendorName} · ${p.description}`,
        dueDate: p.dueDate,
        amountCents: -rem,
        overdue: p.dueDate < asOfDate,
      });
    }
  }

  for (const bill of recurringBills) {
    if (!bill.isActive || (bill.amountCents ?? 0) <= 0) continue;
    const occs = listRecurringOccurrences(bill, asOfDate, horizon90End);
    for (const occDate of occs) {
      upcomingItems.push({
        id: `rb-${bill.id}-${occDate}`,
        kind: 'recurring',
        label: bill.name,
        dueDate: occDate,
        amountCents: -bill.amountCents,
      });
    }
  }

  upcomingItems.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.label.localeCompare(b.label));

  const horizons: (30 | 60 | 90)[] = [30, 60, 90];
  const buckets: ForecastBucket[] = horizons.map((horizonDays) => {
    const endDate = addDaysIso(asOfDate, horizonDays);
    let inflowReceivablesCents = 0;
    let outflowPayablesCents = 0;
    let outflowRecurringCents = 0;

    for (const item of upcomingItems) {
      if (item.dueDate > endDate) continue;
      if (item.kind === 'receivable') inflowReceivablesCents += item.amountCents;
      else if (item.kind === 'payable') outflowPayablesCents += Math.abs(item.amountCents);
      else outflowRecurringCents += Math.abs(item.amountCents);
    }

    const netChangeCents = inflowReceivablesCents - outflowPayablesCents - outflowRecurringCents;
    return {
      horizonDays,
      endDate,
      inflowReceivablesCents,
      outflowPayablesCents,
      outflowRecurringCents,
      netChangeCents,
      projectedCashCents: currentCashCents + netChangeCents,
    };
  });

  const negativeBucket = buckets.find((b) => b.projectedCashCents < 0);
  const shortfallWarning = negativeBucket
    ? `Projected cash turns negative within ${negativeBucket.horizonDays} days if scheduled bills and payables are paid on time.`
    : null;

  return {
    asOfDate,
    currentCashCents,
    buckets,
    upcomingItems,
    undatedReceivablesCents,
    undatedPayablesCents,
    shortfallWarning,
  };
}

// ---------------------------------------------------------------------------
// Feature #4: Overdue Follow-Up Reminder Helper
// ---------------------------------------------------------------------------

export function buildOverdueReminderMessage(params: {
  clientName: string;
  description: string;
  balanceCents: number;
  dueDate: string;
  currency: CurrencyCode;
  todayDate?: string;
}): string {
  const { clientName, description, balanceCents, dueDate, currency, todayDate } = params;
  const amountStr = formatMoney(balanceCents, currency);
  const safeName = clientName.trim() || 'there';
  const safeDesc = description.trim() || 'your balance';
  const days = dueDate && todayDate ? getDaysOverdue(dueDate, todayDate) : 0;
  const duePart = dueDate
    ? days > 0
      ? ` (due ${dueDate}, ${days} ${days === 1 ? 'day' : 'days'} overdue)`
      : ` (due ${dueDate})`
    : '';

  return `Hi ${safeName}, friendly reminder about the remaining balance of ${amountStr} for ${safeDesc}${duePart}. Please let me know when you're able to settle it or if you already sent payment so I can update my records. Thank you!`;
}

// ---------------------------------------------------------------------------
// Feature #5: Smart Bank CSV Mapper
// ---------------------------------------------------------------------------

export interface BankCsvColumnMapping {
  hasHeader: boolean;
  delimiter: ',' | ';' | '\t';
  dateCol: number;
  descCol: number;
  amountCol: number; // -1 if using split debit/credit
  debitCol: number; // -1 if unused
  creditCol: number; // -1 if unused
  directionCol: number; // -1 if unused
}

export interface ParsedBankCsvLine {
  date: string; // YYYY-MM-DD
  description: string;
  amountCents: number; // positive magnitude
  direction: 'inflow' | 'outflow';
}

export interface SmartBankCsvResult {
  delimiter: ',' | ';' | '\t';
  headers: string[];
  rows: string[][];
  mapping: BankCsvColumnMapping;
  items: ParsedBankCsvLine[];
  skippedRows: number;
}

export function splitCsvRow(line: string, delimiter: ',' | ';' | '\t'): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function detectDelimiter(lines: string[]): ',' | ';' | '\t' {
  const sample = lines.slice(0, 5);
  const candidates: (',' | ';' | '\t')[] = [',', ';', '\t'];
  let best: ',' | ';' | '\t' = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sample.map((l) => splitCsvRow(l, delim).length);
    const minCols = Math.min(...counts);
    const maxCols = Math.max(...counts);
    if (maxCols < 2) continue;
    const score = minCols * 10 - (maxCols - minCols);
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

export function normalizeBankDate(raw: string): string | null {
  const s = raw.trim().replace(/^"+|"+$/g, '');
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return parseIsoDateUtc(iso) ? iso : null;
  }

  // DD/MM/YYYY or MM/DD/YYYY (disambiguate when one side > 12; default MM/DD/YYYY)
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) {
    const p1 = Number(m[1]);
    const p2 = Number(m[2]);
    const year = m[3];
    let month = p1;
    let day = p2;
    if (p1 > 12 && p2 <= 12) {
      day = p1;
      month = p2;
    }
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return parseIsoDateUtc(iso) ? iso : null;
  }

  // DD-MMM-YYYY or DD MMM YYYY
  const monthNames: Record<string, string> = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
  };
  m = s.match(/^(\d{1,2})[\s-]+([a-zA-Z]{3})[a-zA-Z]*[\s,-]+(\d{4})$/);
  if (m) {
    const mon = monthNames[m[2].toLowerCase()];
    if (mon) {
      const iso = `${m[3]}-${mon}-${m[1].padStart(2, '0')}`;
      return parseIsoDateUtc(iso) ? iso : null;
    }
  }

  return null;
}

function parseBankAmount(raw: string): number | null {
  let s = raw.trim();
  if (!s || s === '-' || s === '—') return null;
  const isParenNegative = /^\(.*\)$/.test(s);
  s = s.replace(/[₱$€£,\s()]/g, '');
  if (!s) return null;
  // Support trailing DR/CR markers inside amount cells (e.g. "2450.00 DR")
  const hasDr = /dr$/i.test(s);
  const hasCr = /cr$/i.test(s);
  s = s.replace(/(dr|cr)$/i, '');
  const val = Number.parseFloat(s);
  if (!Number.isFinite(val)) return null;
  let signed = val;
  if (isParenNegative) signed = -Math.abs(val);
  if (hasDr) signed = -Math.abs(val);
  if (hasCr) signed = Math.abs(val);
  return signed;
}

export function detectBankCsvMapping(
  allRows: string[][],
  delimiter: ',' | ';' | '\t',
): { mapping: BankCsvColumnMapping; headers: string[]; dataRows: string[][] } {
  const first = allRows[0] ?? [];
  const headerKeywords = /(date|desc|description|details|particulars|memo|narrative|merchant|payee|amount|debit|withdrawal|credit|deposit|outflow|inflow|type|balance|ref)/i;
  const looksLikeHeader =
    first.some((cell) => headerKeywords.test(cell)) &&
    !first.some((cell) => normalizeBankDate(cell) !== null);

  const colCount = Math.max(0, ...allRows.map((r) => r.length));
  const headers = looksLikeHeader
    ? first.map((h, i) => h || `Column ${i + 1}`)
    : Array.from({ length: colCount }, (_, i) => `Column ${i + 1}`);
  const dataRows = looksLikeHeader ? allRows.slice(1) : allRows;

  let dateCol = -1;
  let descCol = -1;
  let amountCol = -1;
  let debitCol = -1;
  let creditCol = -1;
  let directionCol = -1;

  if (looksLikeHeader) {
    headers.forEach((h, idx) => {
      const low = h.toLowerCase();
      if (dateCol === -1 && /(date|posted|txn date|value date)/.test(low)) dateCol = idx;
      else if (descCol === -1 && /(desc|particular|detail|memo|narrative|payee|merchant|remarks)/.test(low)) descCol = idx;
      else if (debitCol === -1 && /(debit|withdrawal|outflow|money out|charge|dr\b)/.test(low)) debitCol = idx;
      else if (creditCol === -1 && /(credit|deposit|inflow|money in|cr\b)/.test(low)) creditCol = idx;
      else if (directionCol === -1 && /(^type$|dr\/cr|direction|flow)/.test(low)) directionCol = idx;
      else if (amountCol === -1 && /(amount|amt|value|total)/.test(low) && !/balance/.test(low)) amountCol = idx;
    });
  }

  // Fallback inspection by data shapes
  const sample = dataRows.slice(0, 10);
  if (dateCol === -1) {
    for (let c = 0; c < colCount; c++) {
      const hits = sample.filter((r) => normalizeBankDate(r[c] ?? '') !== null).length;
      if (hits >= Math.max(1, Math.ceil(sample.length * 0.5))) {
        dateCol = c;
        break;
      }
    }
  }
  if (amountCol === -1 && debitCol === -1 && creditCol === -1) {
    for (let c = colCount - 1; c >= 0; c--) {
      if (c === dateCol) continue;
      if (looksLikeHeader && /balance/i.test(headers[c])) continue;
      const hits = sample.filter((r) => parseBankAmount(r[c] ?? '') !== null).length;
      if (hits >= Math.max(1, Math.ceil(sample.length * 0.5))) {
        amountCol = c;
        break;
      }
    }
  }
  if (descCol === -1) {
    let bestLen = -1;
    for (let c = 0; c < colCount; c++) {
      if (c === dateCol || c === amountCol || c === debitCol || c === creditCol || c === directionCol) continue;
      const avgLen =
        sample.reduce((sum, r) => sum + (r[c] ?? '').length, 0) / Math.max(1, sample.length);
      if (avgLen > bestLen) {
        bestLen = avgLen;
        descCol = c;
      }
    }
  }

  return {
    headers,
    dataRows,
    mapping: {
      hasHeader: looksLikeHeader,
      delimiter,
      dateCol: Math.max(0, dateCol),
      descCol: descCol >= 0 ? descCol : Math.min(1, Math.max(0, colCount - 1)),
      amountCol,
      debitCol,
      creditCol,
      directionCol,
    },
  };
}

export function applyBankCsvMapping(
  dataRows: string[][],
  mapping: BankCsvColumnMapping,
): { items: ParsedBankCsvLine[]; skippedRows: number } {
  const items: ParsedBankCsvLine[] = [];
  let skippedRows = 0;

  for (const row of dataRows) {
    const rawDate = row[mapping.dateCol] ?? '';
    const date = normalizeBankDate(rawDate);
    if (!date) {
      skippedRows += 1;
      continue;
    }

    const description = (row[mapping.descCol] ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!description) {
      skippedRows += 1;
      continue;
    }

    let signedAmount: number | null = null;
    if (mapping.amountCol >= 0) {
      const parsed = parseBankAmount(row[mapping.amountCol] ?? '');
      if (parsed !== null && parsed !== 0) {
        signedAmount = parsed;
        if (mapping.directionCol >= 0) {
          const dir = (row[mapping.directionCol] ?? '').toLowerCase();
          if (/(debit|dr|out|withdraw|payment)/.test(dir)) signedAmount = -Math.abs(parsed);
          else if (/(credit|cr|in|deposit)/.test(dir)) signedAmount = Math.abs(parsed);
        }
      }
    }

    if (signedAmount === null && (mapping.debitCol >= 0 || mapping.creditCol >= 0)) {
      const debitVal = mapping.debitCol >= 0 ? parseBankAmount(row[mapping.debitCol] ?? '') : null;
      const creditVal = mapping.creditCol >= 0 ? parseBankAmount(row[mapping.creditCol] ?? '') : null;
      if (debitVal && debitVal !== 0) {
        signedAmount = -Math.abs(debitVal);
      } else if (creditVal && creditVal !== 0) {
        signedAmount = Math.abs(creditVal);
      }
    }

    if (signedAmount === null || signedAmount === 0) {
      skippedRows += 1;
      continue;
    }

    items.push({
      date,
      description,
      amountCents: Math.abs(Math.round(signedAmount * 100)),
      direction: signedAmount >= 0 ? 'inflow' : 'outflow',
    });
  }

  return { items, skippedRows };
}

export function parseBankCsvSmart(
  rawCsv: string,
  overrideMapping?: Partial<BankCsvColumnMapping>,
): SmartBankCsvResult {
  const lines = rawCsv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return {
      delimiter: ',',
      headers: [],
      rows: [],
      mapping: {
        hasHeader: false,
        delimiter: ',',
        dateCol: 0,
        descCol: 1,
        amountCol: 2,
        debitCol: -1,
        creditCol: -1,
        directionCol: -1,
      },
      items: [],
      skippedRows: 0,
    };
  }

  const delimiter = detectDelimiter(lines);
  const allRows = lines.map((l) => splitCsvRow(l, delimiter));
  const detected = detectBankCsvMapping(allRows, delimiter);
  const mapping: BankCsvColumnMapping = {
    ...detected.mapping,
    ...overrideMapping,
    delimiter,
  };
  const { items, skippedRows } = applyBankCsvMapping(detected.dataRows, mapping);

  return {
    delimiter,
    headers: detected.headers,
    rows: detected.dataRows,
    mapping,
    items,
    skippedRows,
  };
}

export function toCanonicalCsv(items: ParsedBankCsvLine[]): string {
  return items
    .map((item) => {
      const safeDesc = item.description.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      const signed = item.direction === 'inflow' ? item.amountCents / 100 : -(item.amountCents / 100);
      return `${item.date},${safeDesc},${signed.toFixed(2)}`;
    })
    .join('\n');
}

export function suggestCategoryForBankLine(
  description: string,
  direction: 'inflow' | 'outflow',
  entries: JournalEntry[],
  accounts: Account[],
): { accountId: string; accountLabel: string; source: 'history' | 'keyword' } | null {
  const mode: EntryTemplateMode = direction === 'inflow' ? 'quick_income' : 'quick_expense';
  const learned = suggestFromHistory(description, mode, entries, accounts);
  if (learned) {
    const acc = accounts.find((a) => a.id === learned.categoryAccountId);
    if (acc) {
      return {
        accountId: acc.id,
        accountLabel: `${acc.code} · ${acc.name}`,
        source: 'history',
      };
    }
  }

  const pool = accounts.filter(
    (a) => a.isActive && !a.isCash && a.type === (direction === 'inflow' ? 'revenue' : 'expense'),
  );
  const ranked = filterAndRankAccounts(pool, '', { hintText: description });
  const top = ranked.accounts.find((a) => ranked.recommendedIds.has(a.id));
  if (!top) return null;
  return {
    accountId: top.id,
    accountLabel: `${top.code} · ${top.name}`,
    source: 'keyword',
  };
}

// ---------------------------------------------------------------------------
// Feature #7: Deterministic Natural-Language Quick Entry Parser
// ---------------------------------------------------------------------------

export interface QuickEntryDraft {
  mode: EntryTemplateMode;
  date: string;
  amountCents: number;
  memo: string;
  categoryAccountId: string;
  paymentAccountId: string;
  costCenterId: string;
  confidence: number; // 0..100
}

export function parseQuickEntryText(params: {
  text: string;
  accounts: Account[];
  costCenters?: CostCenter[];
  entries?: JournalEntry[];
  defaultDate: string;
}): QuickEntryDraft | null {
  const { text, accounts, costCenters = [], entries = [], defaultDate } = params;
  const trimmed = text.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  const activeAccounts = accounts.filter((a) => a.isActive);
  const expenseAccounts = activeAccounts.filter((a) => a.type === 'expense');
  const revenueAccounts = activeAccounts.filter((a) => a.type === 'revenue');
  const liabilityAccounts = activeAccounts.filter((a) => a.type === 'liability');
  const cashAccounts = activeAccounts.filter((a) => a.isCash);
  const fundingAccounts = activeAccounts.filter((a) => a.isCash || a.type === 'liability');

  // 1. Detect mode
  let mode: EntryTemplateMode = 'quick_expense';
  if (/\b(received|got|earned|income|salary|sold|collected|deposit|deposited|refund)\b/.test(lower)) {
    mode = 'quick_income';
  } else if (/\b(pay loan|paid loan|loan payment|pay payable|paid payable|settle bill|settle payable)\b/.test(lower)) {
    mode = 'payable_payment';
  }

  // 2. Detect date
  let date = defaultDate;
  const isoMatch = lower.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch && parseIsoDateUtc(isoMatch[1])) {
    date = isoMatch[1];
  } else if (/\byesterday\b/.test(lower)) {
    date = addDaysIso(defaultDate, -1);
  }

  // 3. Detect amount (supports ₱1,899.50, 1899, 1.5k)
  let amountCents = 0;
  let amountRawMatch = '';
  const withoutDates = trimmed.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');
  const amtMatch = withoutDates.match(/(?:₱|\$|€|£|php\s*)?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d{1,2})?)\s*(k\b)?/i);
  if (amtMatch) {
    amountRawMatch = amtMatch[0];
    const base = Number.parseFloat(amtMatch[1].replace(/,/g, ''));
    const mult = amtMatch[2] ? 1000 : 1;
    if (Number.isFinite(base) && base > 0) {
      amountCents = Math.round(base * mult * 100);
    }
  }

  // 4. Detect cost center ("for MAIN" or code/name mention)
  let costCenterId = '';
  const activeCcs = costCenters.filter((c) => c.isActive);
  for (const cc of activeCcs) {
    const codeEsc = cc.code.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nameEsc = cc.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (
      (codeEsc && new RegExp(`\\b${codeEsc}\\b`, 'i').test(lower)) ||
      (nameEsc && lower.includes(cc.name.toLowerCase()))
    ) {
      costCenterId = cc.id;
      break;
    }
  }

  // 5. Detect payment / deposit account ("from GCash", "via BDO", "to BPI", "on card", "cash")
  let paymentAccountId = '';
  const paymentPool = mode === 'quick_expense' ? fundingAccounts : cashAccounts;
  const prepMatch = lower.match(/\b(?:from|via|using|to|into|on|with)\s+([a-z0-9][a-z0-9\s]{1,24})/);
  const paymentHint = prepMatch ? prepMatch[1] : lower;

  const findAccountByText = (pool: Account[], hint: string): Account | undefined => {
    const normHint = normalizeText(hint);
    if (!normHint) return undefined;
    // Exact name/word match first
    for (const acc of pool) {
      const accLow = acc.name.toLowerCase();
      if (normHint.includes(accLow)) return acc;
    }
    for (const acc of pool) {
      const tokens = extractKeywords(acc.name);
      for (const tok of tokens) {
        if (tok.length >= 3 && new RegExp(`\\b${tok}\\b`, 'i').test(normHint)) {
          return acc;
        }
      }
    }
    return undefined;
  };

  const matchedPayAcc =
    findAccountByText(paymentPool, paymentHint) ?? findAccountByText(paymentPool, lower);
  paymentAccountId = matchedPayAcc?.id ?? paymentPool[0]?.id ?? '';

  // 6. Build clean memo
  let memo = trimmed;
  if (amountRawMatch) memo = memo.replace(amountRawMatch, ' ');
  memo = memo
    .replace(/\b\d{4}-\d{2}-\d{2}\b/gi, ' ')
    .replace(/\b(yesterday|today)\b/gi, ' ')
    .replace(/^(paid|spent|bought|received|earned|got|pay|log|add)\b/i, ' ');
  if (matchedPayAcc) {
    const escapedName = matchedPayAcc.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    memo = memo.replace(
      new RegExp(`\\b(?:from|via|using|into|to|on|with)\\s+${escapedName}\\b`, 'gi'),
      ' ',
    );
    const firstWord = matchedPayAcc.name.split(/\s+/)[0];
    if (firstWord && firstWord.length >= 3) {
      const escFirst = firstWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      memo = memo.replace(
        new RegExp(`\\b(?:from|via|using|into|to|on|with)\\s+${escFirst}\\b`, 'gi'),
        ' ',
      );
    }
  }
  if (costCenterId) {
    const cc = activeCcs.find((c) => c.id === costCenterId);
    if (cc) {
      const codeEsc = cc.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      memo = memo.replace(new RegExp(`\\bfor\\s+${codeEsc}\\b`, 'gi'), ' ');
    }
  }
  memo = memo.replace(/\s+/g, ' ').replace(/^[\s,-]+|[\s,-]+$/g, '').trim();
  if (!memo) memo = trimmed;
  memo = memo.charAt(0).toUpperCase() + memo.slice(1);

  // 7. Match category account (history first, then accountSearch hints)
  const categoryPool =
    mode === 'quick_expense'
      ? expenseAccounts
      : mode === 'quick_income'
      ? revenueAccounts
      : liabilityAccounts;

  let categoryAccountId = '';
  let confidence = 40;
  if (amountCents > 0) confidence += 25;
  if (matchedPayAcc) confidence += 15;

  const historyMatch = suggestFromHistory(memo, mode, entries, accounts, costCenters);
  if (historyMatch && categoryPool.some((a) => a.id === historyMatch.categoryAccountId)) {
    categoryAccountId = historyMatch.categoryAccountId;
    if (!costCenterId && historyMatch.costCenterId) costCenterId = historyMatch.costCenterId;
    if (!matchedPayAcc && paymentPool.some((a) => a.id === historyMatch.paymentAccountId)) {
      paymentAccountId = historyMatch.paymentAccountId;
    }
    confidence += 20;
  } else {
    const ranked = filterAndRankAccounts(categoryPool, '', { hintText: memo });
    const topSuggested = ranked.accounts.find((a) => ranked.recommendedIds.has(a.id));
    if (topSuggested) {
      categoryAccountId = topSuggested.id;
      confidence += 15;
    } else {
      const direct = findAccountByText(categoryPool, lower);
      categoryAccountId = direct?.id ?? categoryPool[0]?.id ?? '';
      if (direct) confidence += 10;
    }
  }

  return {
    mode,
    date,
    amountCents,
    memo,
    categoryAccountId,
    paymentAccountId,
    costCenterId,
    confidence: Math.min(99, confidence),
  };
}
