export type CurrencyCode = 'PHP' | 'USD' | 'EUR' | 'GBP' | 'CAD' | 'AUD';

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type NormalBalance = 'debit' | 'credit';

export interface Account {
  id: string;
  ownerId: string;
  code: string;
  name: string;
  type: AccountType;
  normalBalance: NormalBalance;
  subtype: string;
  isCash: boolean;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface JournalLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  debitCents: number;
  creditCents: number;
  memo: string;
  costCenterId?: string;
}

export type JournalSource =
  | 'manual'
  | 'quick_expense'
  | 'quick_income'
  | 'payable_payment'
  | 'payable'
  | 'asset_purchase'
  | 'depreciation'
  | 'inventory_adjust'
  | 'receivable'
  | 'reconciliation'
  | 'closing'
  | 'reversal';

export type JournalStatus = 'draft' | 'posted' | 'voided';

export interface JournalEntry {
  id: string;
  ownerId: string;
  entryNumber: string;
  date: string; // YYYY-MM-DD
  period: string; // YYYY-MM
  memo: string;
  reference: string;
  receiptNote?: string;
  source: JournalSource;
  status: JournalStatus;
  reconciled: boolean;
  totalCents: number;
  lines: JournalLine[];
  costCenterId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Budget {
  id: string;
  ownerId: string;
  period: string; // YYYY-MM
  accountId: string;
  accountCode: string;
  accountName: string;
  limitCents: number;
  alertThresholdPct: number;
  costCenterId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type MatchStatus = 'unmatched' | 'matched' | 'adjusted' | 'ignored';

export interface ReconciliationItem {
  id: string;
  ownerId: string;
  period: string;
  bankAccountId: string;
  statementDate: string; // YYYY-MM-DD
  description: string;
  amountCents: number;
  direction: 'inflow' | 'outflow';
  matchStatus: MatchStatus;
  matchedEntryId: string;
  confidence: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ClosedPeriod {
  id: string;
  ownerId: string;
  period: string;
  closingEntryId: string;
  netIncomeCents: number;
  closedAt: string;
}

export interface AuditLogEntry {
  id: string;
  ownerId: string;
  sequence: number;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  actorEmail: string;
  previousHash: string;
  checksum: string;
  createdAt: string;
}

export type FixedAssetStatus = 'active' | 'disposed';

export interface FixedAsset {
  id: string;
  ownerId: string;
  name: string;
  category: string;
  purchaseDate: string; // YYYY-MM-DD
  costCents: number;
  usefulLifeMonths: number;
  salvageValueCents: number;
  accumulatedDepCents: number;
  status: FixedAssetStatus;
  notes: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface InventoryItem {
  id: string;
  ownerId: string;
  sku: string;
  name: string;
  unit: string;
  quantity: number;
  reorderLevel: number;
  unitCostCents: number;
  lastCountedDate: string; // YYYY-MM-DD
  createdAt?: string;
  updatedAt?: string;
}

export interface RecurringBill {
  id: string;
  ownerId: string;
  name: string;
  dueDay: number; // 1..31
  amountCents: number;
  targetAccountId: string;
  paymentAccountId: string;
  notes: string;
  isActive: boolean;
  lastLoggedPeriod: string; // '' or YYYY-MM
  createdAt?: string;
  updatedAt?: string;
}

export type ReceivableStatus = 'unpaid' | 'partial' | 'paid';

export interface ReceivableItem {
  id: string;
  ownerId: string;
  clientName: string;
  description: string;
  issueDate: string; // YYYY-MM-DD
  dueDate: string; // '' or YYYY-MM-DD
  amountCents: number;
  paidCents: number;
  status: ReceivableStatus;
  notes: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ReceivableSummary {
  totalBilledCents: number;
  totalPaidCents: number;
  totalOutstandingCents: number;
  openCount: number;
  overdueCount: number;
  clientCount: number;
}

export interface ClientReceivableBalance {
  clientKey: string;
  clientName: string;
  totalBilledCents: number;
  totalPaidCents: number;
  remainingCents: number;
  itemCount: number;
  openCount: number;
  overdueCount: number;
  earliestDueDate: string;
}

export type ReceivableActivityKind = 'payment' | 'loan' | 'charge';

export interface ReceivableActivityRow {
  entryId: string;
  entryNumber: string;
  date: string;
  kind: ReceivableActivityKind;
  clientLabel: string;
  memo: string;
  counterAccountLabel: string;
  amountCents: number;
}

export interface InstallmentPlan {
  id: string;
  ownerId: string;
  clientName: string;
  itemName: string;
  startMonth: string; // YYYY-MM
  totalMonths: number; // 1..120
  monthlyAmountCents: number;
  monthsPaidBeforeStart: number; // 0..totalMonths (prior months already paid before tracking in GitBooks)
  dueDay: number; // 1..31
  lastPostedPeriod: string; // '' or YYYY-MM
  notes: string;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

// Feature 1: Cost Centers
export type CostCenterKind = 'branch' | 'department' | 'project' | 'other';

export interface CostCenter {
  id: string;
  ownerId: string;
  code: string;
  name: string;
  kind: CostCenterKind;
  isActive: boolean;
  notes: string;
  createdAt?: string;
  updatedAt?: string;
}

// Feature 2: Payables (Who You Owe)
export type PayableStatus = 'unpaid' | 'partial' | 'paid';

export interface PayableItem {
  id: string;
  ownerId: string;
  vendorName: string;
  description: string;
  issueDate: string; // YYYY-MM-DD
  dueDate: string; // '' or YYYY-MM-DD
  amountCents: number;
  paidCents: number;
  status: PayableStatus;
  notes: string;
  liabilityAccountCode?: string; // '2100' Bills Payable (default) or '2200' Loans Payable
  createdAt?: string;
  updatedAt?: string;
}

export interface PayableSummary {
  totalBilledCents: number;
  totalPaidCents: number;
  totalOutstandingCents: number;
  openCount: number;
  overdueCount: number;
  vendorCount: number;
}

export interface VendorPayableBalance {
  vendorKey: string;
  vendorName: string;
  totalBilledCents: number;
  totalPaidCents: number;
  remainingCents: number;
  itemCount: number;
  openCount: number;
  overdueCount: number;
  earliestDueDate: string;
}

export type PayableActivityKind = 'payment' | 'loan' | 'bill';

export interface PayableActivityRow {
  entryId: string;
  entryNumber: string;
  date: string;
  kind: PayableActivityKind;
  vendorLabel: string;
  memo: string;
  counterAccountLabel: string;
  amountCents: number;
}

// Feature 6: Customer & Supplier Directory (Contacts)
export type ContactKind = 'customer' | 'supplier' | 'both';

export interface ContactItem {
  id: string;
  ownerId: string;
  name: string;
  kind: ContactKind;
  phone: string;
  email: string;
  address: string;
  paymentTerms: string;
  notes: string;
  createdAt?: string;
  updatedAt?: string;
}

// Feature 8: Quick Entry Templates
export type EntryTemplateMode = 'quick_expense' | 'quick_income' | 'payable_payment';

export interface EntryTemplate {
  id: string;
  ownerId: string;
  name: string;
  mode: EntryTemplateMode;
  memo: string;
  amountCents: number;
  categoryAccountId: string;
  paymentAccountId: string;
  costCenterId: string;
  reference: string;
  createdAt?: string;
  updatedAt?: string;
}

// Feature 4: Aging Report
export type AgingBucketKey = 'current' | 'days_1_30' | 'days_31_60' | 'days_61_90' | 'days_90_plus';

export interface AgingRow {
  id: string;
  partyName: string;
  description: string;
  issueDate: string;
  dueDate: string;
  remainingCents: number;
  daysOverdue: number;
  bucket: AgingBucketKey;
}

export interface AgingSummary {
  currentCents: number;
  days1To30Cents: number;
  days31To60Cents: number;
  days61To90Cents: number;
  days90PlusCents: number;
  totalCents: number;
  rows: AgingRow[];
}

export interface AgingReport {
  asOfDate: string;
  receivables: AgingSummary;
  payables: AgingSummary;
}

// Feature 5: Income Comparison Report
export interface IncomeComparisonLine {
  accountId: string;
  code: string;
  name: string;
  currentCents: number;
  previousCents: number;
  deltaCents: number;
  deltaPct: number | null;
}

export interface IncomeComparisonReport {
  currentLabel: string;
  previousLabel: string;
  revenueLines: IncomeComparisonLine[];
  expenseLines: IncomeComparisonLine[];
  totalRevenueCurrentCents: number;
  totalRevenuePreviousCents: number;
  totalExpenseCurrentCents: number;
  totalExpensePreviousCents: number;
  netIncomeCurrentCents: number;
  netIncomePreviousCents: number;
  netIncomeDeltaCents: number;
  netIncomeDeltaPct: number | null;
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: AccountType;
  normalBalance: NormalBalance;
  debitTotalCents: number;
  creditTotalCents: number;
  debitBalanceCents: number;
  creditBalanceCents: number;
  netBalanceCents: number;
}

export interface TrialBalanceReport {
  rows: TrialBalanceRow[];
  totalDebitsCents: number;
  totalCreditsCents: number;
  isBalanced: boolean;
  differenceCents: number;
}

export interface StatementLine {
  accountId: string;
  code: string;
  name: string;
  subtype: string;
  amountCents: number;
}

export interface IncomeStatementReport {
  period: string;
  revenueLines: StatementLine[];
  expenseLines: StatementLine[];
  totalRevenueCents: number;
  totalExpenseCents: number;
  netIncomeCents: number;
  savingsRatePct: number;
}

export interface BalanceSheetReport {
  period: string;
  assetLines: StatementLine[];
  liabilityLines: StatementLine[];
  equityLines: StatementLine[];
  currentNetIncomeCents: number;
  totalAssetsCents: number;
  totalLiabilitiesCents: number;
  totalEquityCents: number;
  isBalanced: boolean;
  varianceCents: number;
}

export interface CashFlowReport {
  period: string;
  operatingCents: number;
  investingCents: number;
  financingCents: number;
  netCashChangeCents: number;
  beginningCashCents: number;
  endingCashCents: number;
}

export interface BudgetProgress {
  budget: Budget;
  accountType: AccountType;
  actualCents: number;
  cashPaidCents: number;
  remainingCents: number;
  utilizationPct: number;
  status: 'nominal' | 'warning' | 'exceeded';
}

export interface MonthlyTrendPoint {
  period: string;
  label: string;
  revenueCents: number;
  expenseCents: number;
  netCents: number;
}

export interface ReconciliationSuggestion {
  itemId: string;
  matchedEntryId: string;
  confidence: number;
  reason: string;
}

export interface WorkspaceState {
  baseCurrency: CurrencyCode;
  accounts: Account[];
  journalEntries: JournalEntry[];
  budgets: Budget[];
  reconciliationItems: ReconciliationItem[];
  closedPeriods: ClosedPeriod[];
  auditLogs: AuditLogEntry[];
  fixedAssets: FixedAsset[];
  inventoryItems: InventoryItem[];
  recurringBills?: RecurringBill[];
  receivables?: ReceivableItem[];
  costCenters?: CostCenter[];
  payables?: PayableItem[];
  contacts?: ContactItem[];
  entryTemplates?: EntryTemplate[];
  installmentPlans?: InstallmentPlan[];
}
