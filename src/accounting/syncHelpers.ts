import { createCleanAccounts } from './seedData';
import type { Account, CurrencyCode, WorkspaceState } from './types';

export interface LocalSyncSummary {
  entryCount: number;
  budgetCount: number;
  reconciliationCount: number;
  closedPeriodCount: number;
  fixedAssetCount: number;
  inventoryCount: number;
  recurringBillCount: number;
  receivableCount: number;
  costCenterCount: number;
  payableCount: number;
  contactCount: number;
  entryTemplateCount: number;
  installmentPlanCount: number;
  customAccountCount: number;
  totalCount: number;
}

/**
 * Counts how many user-created or customized items exist in the local workspace
 * compared to a brand-new empty workspace.
 */
export function summarizeUnsyncedLocalData(local: WorkspaceState): LocalSyncSummary {
  const defaultMap = new Map(createCleanAccounts('local-workspace').map((a) => [a.id, a]));
  let customAccountCount = 0;
  for (const acc of local.accounts) {
    const def = defaultMap.get(acc.id);
    if (!def) {
      customAccountCount += 1;
    } else if (
      def.name !== acc.name ||
      def.subtype !== acc.subtype ||
      def.isActive !== acc.isActive
    ) {
      customAccountCount += 1;
    }
  }

  const entryCount = local.journalEntries.length;
  const budgetCount = local.budgets.length;
  const reconciliationCount = local.reconciliationItems.length;
  const closedPeriodCount = local.closedPeriods.length;
  const fixedAssetCount = local.fixedAssets.length;
  const inventoryCount = local.inventoryItems.length;
  const recurringBillCount = (local.recurringBills ?? []).length;
  const receivableCount = (local.receivables ?? []).length;
  const costCenterCount = (local.costCenters ?? []).length;
  const payableCount = (local.payables ?? []).length;
  const contactCount = (local.contacts ?? []).length;
  const entryTemplateCount = (local.entryTemplates ?? []).length;
  const installmentPlanCount = (local.installmentPlans ?? []).length;

  const totalCount =
    entryCount +
    budgetCount +
    reconciliationCount +
    closedPeriodCount +
    fixedAssetCount +
    inventoryCount +
    recurringBillCount +
    receivableCount +
    costCenterCount +
    payableCount +
    contactCount +
    entryTemplateCount +
    installmentPlanCount +
    customAccountCount;

  return {
    entryCount,
    budgetCount,
    reconciliationCount,
    closedPeriodCount,
    fixedAssetCount,
    inventoryCount,
    recurringBillCount,
    receivableCount,
    costCenterCount,
    payableCount,
    contactCount,
    entryTemplateCount,
    installmentPlanCount,
    customAccountCount,
    totalCount,
  };
}

/**
 * Finds core accounts (like 1300 Inventory, 1500 Fixed Assets, 2200 Loans, 5070 Cost of Items Sold, 5080 Asset Depreciation)
 * missing from an existing cloud user's Chart of Accounts.
 */
export function findMissingCoreAccounts(existingAccounts: Account[], ownerId: string): Account[] {
  const existingCodes = new Set(existingAccounts.map((a) => a.code));
  return createCleanAccounts(ownerId).filter((a) => !existingCodes.has(a.code));
}

/**
 * Sanitizes a document ID so it satisfies Firestore rule `isValidId` (`^[a-zA-Z0-9_-]+$`, length 1..128).
 */
export function toSafeFirestoreId(rawId: string, fallbackPrefix: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}-${Date.now().toString(36)}`;
}

export interface WorkspaceBackupPayload {
  app: 'GitBooks';
  version: number;
  exportedAt: string;
  workspace: WorkspaceState;
}

export function buildWorkspaceBackupPayload(workspace: WorkspaceState): WorkspaceBackupPayload {
  return {
    app: 'GitBooks',
    version: 1,
    exportedAt: new Date().toISOString(),
    workspace: {
      baseCurrency: workspace.baseCurrency,
      accounts: workspace.accounts,
      journalEntries: workspace.journalEntries,
      budgets: workspace.budgets,
      reconciliationItems: workspace.reconciliationItems,
      closedPeriods: workspace.closedPeriods,
      auditLogs: workspace.auditLogs,
      fixedAssets: workspace.fixedAssets,
      inventoryItems: workspace.inventoryItems,
      recurringBills: workspace.recurringBills ?? [],
      receivables: workspace.receivables ?? [],
      costCenters: workspace.costCenters ?? [],
      payables: workspace.payables ?? [],
      contacts: workspace.contacts ?? [],
      entryTemplates: workspace.entryTemplates ?? [],
      installmentPlans: workspace.installmentPlans ?? [],
    },
  };
}

const VALID_CURRENCIES: CurrencyCode[] = ['PHP', 'USD', 'EUR', 'GBP', 'CAD', 'AUD'];

export function parseWorkspaceBackupJson(
  rawText: string,
  ownerId = 'local-workspace',
): { ok: true; workspace: WorkspaceState } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const candidate =
      parsed && typeof parsed === 'object' && parsed.workspace && typeof parsed.workspace === 'object'
        ? (parsed.workspace as Record<string, unknown>)
        : parsed;

    if (
      !candidate ||
      typeof candidate !== 'object' ||
      !Array.isArray(candidate.accounts) ||
      !Array.isArray(candidate.journalEntries)
    ) {
      return {
        ok: false,
        error: 'This file does not look like a valid GitBooks backup (.json).',
      };
    }

    const baseCurrency = VALID_CURRENCIES.includes(candidate.baseCurrency as CurrencyCode)
      ? (candidate.baseCurrency as CurrencyCode)
      : 'PHP';

    const existingAccounts = (candidate.accounts as Account[]).map((a) => ({
      ...a,
      ownerId,
    }));
    const existingCodes = new Set(existingAccounts.map((a) => a.code));
    const missingDefaults = createCleanAccounts(ownerId).filter((a) => !existingCodes.has(a.code));
    const accounts = [...existingAccounts, ...missingDefaults].sort((a, b) =>
      a.code.localeCompare(b.code),
    );

    const workspace: WorkspaceState = {
      baseCurrency,
      accounts,
      journalEntries: (candidate.journalEntries as WorkspaceState['journalEntries']).map((e) => ({
        ...e,
        ownerId,
      })),
      budgets: Array.isArray(candidate.budgets)
        ? (candidate.budgets as WorkspaceState['budgets']).map((b) => ({ ...b, ownerId }))
        : [],
      reconciliationItems: Array.isArray(candidate.reconciliationItems)
        ? (candidate.reconciliationItems as WorkspaceState['reconciliationItems']).map((r) => ({
            ...r,
            ownerId,
          }))
        : [],
      closedPeriods: Array.isArray(candidate.closedPeriods)
        ? (candidate.closedPeriods as WorkspaceState['closedPeriods']).map((c) => ({
            ...c,
            ownerId,
          }))
        : [],
      auditLogs: Array.isArray(candidate.auditLogs)
        ? (candidate.auditLogs as WorkspaceState['auditLogs']).map((l) => ({ ...l, ownerId }))
        : [],
      fixedAssets: Array.isArray(candidate.fixedAssets)
        ? (candidate.fixedAssets as WorkspaceState['fixedAssets']).map((f) => ({
            ...f,
            ownerId,
          }))
        : [],
      inventoryItems: Array.isArray(candidate.inventoryItems)
        ? (candidate.inventoryItems as WorkspaceState['inventoryItems']).map((i) => ({
            ...i,
            ownerId,
          }))
        : [],
      recurringBills: Array.isArray(candidate.recurringBills)
        ? (candidate.recurringBills as NonNullable<WorkspaceState['recurringBills']>).map((rb) => ({
            ...rb,
            ownerId,
          }))
        : [],
      receivables: Array.isArray(candidate.receivables)
        ? (candidate.receivables as NonNullable<WorkspaceState['receivables']>).map((rec) => ({
            ...rec,
            ownerId,
          }))
        : [],
      costCenters: Array.isArray(candidate.costCenters)
        ? (candidate.costCenters as NonNullable<WorkspaceState['costCenters']>).map((cc) => ({
            ...cc,
            ownerId,
          }))
        : [],
      payables: Array.isArray(candidate.payables)
        ? (candidate.payables as NonNullable<WorkspaceState['payables']>).map((pay) => ({
            ...pay,
            ownerId,
          }))
        : [],
      contacts: Array.isArray(candidate.contacts)
        ? (candidate.contacts as NonNullable<WorkspaceState['contacts']>).map((c) => ({
            ...c,
            ownerId,
          }))
        : [],
      entryTemplates: Array.isArray(candidate.entryTemplates)
        ? (candidate.entryTemplates as NonNullable<WorkspaceState['entryTemplates']>).map((t) => ({
            ...t,
            ownerId,
          }))
        : [],
      installmentPlans: Array.isArray(candidate.installmentPlans)
        ? (candidate.installmentPlans as NonNullable<WorkspaceState['installmentPlans']>).map((p) => ({
            ...p,
            ownerId,
          }))
        : [],
    };

    return { ok: true, workspace };
  } catch {
    return {
      ok: false,
      error: 'Could not read that file. Please choose a valid GitBooks JSON backup.',
    };
  }
}
