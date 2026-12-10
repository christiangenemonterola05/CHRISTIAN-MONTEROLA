import { createCleanAccounts } from './seedData';
import type { Account, WorkspaceState } from './types';

export interface LocalSyncSummary {
  entryCount: number;
  budgetCount: number;
  reconciliationCount: number;
  closedPeriodCount: number;
  fixedAssetCount: number;
  inventoryCount: number;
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

  const totalCount =
    entryCount +
    budgetCount +
    reconciliationCount +
    closedPeriodCount +
    fixedAssetCount +
    inventoryCount +
    customAccountCount;

  return {
    entryCount,
    budgetCount,
    reconciliationCount,
    closedPeriodCount,
    fixedAssetCount,
    inventoryCount,
    customAccountCount,
    totalCount,
  };
}

/**
 * Finds core accounts (like 1300 Inventory, 1500 Fixed Assets, 2200 Loans, 5070 Cost of Items Sold)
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
