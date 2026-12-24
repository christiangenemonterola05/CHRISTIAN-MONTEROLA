import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import {
  buildClosingEntry,
  buildFixedAssetSaleLines,
  buildInventorySaleLines,
  buildInventoryUseLines,
  buildPayableCreateLines,
  buildPayablePaymentLines,
  buildReceivableCreateLines,
  buildReceivablePaymentLines,
  computeAuditChecksum,
  computeMonthlyDepreciationBatch,
  findPayablePaymentRollback,
  findReceivablePaymentRollback,
  findUnappliedVoidedPayableRollbacks,
  findUnappliedVoidedPaymentRollbacks,
  formatMoney,
  getDateForPeriodAndDay,
  getNormalBalanceForType,
  runAutoReconciliation,
  shiftPeriod,
  validateJournalEntryLines,
} from '../accounting/engine';
import {
  buildInstallmentNoteTag,
  computeInstallmentPlanProgress,
  extractInstallmentPlanIdFromNotes,
} from '../accounting/installments';
import { computeFifoPaymentAllocation } from '../accounting/receivableMonthly';
import { createCleanAccounts, createFreshWorkspace } from '../accounting/seedData';
import {
  findMissingCoreAccounts,
  parseWorkspaceBackupJson,
  summarizeUnsyncedLocalData,
  toSafeFirestoreId,
  type LocalSyncSummary,
} from '../accounting/syncHelpers';
import type {
  Account,
  AccountType,
  AuditLogEntry,
  Budget,
  ClosedPeriod,
  ContactItem,
  ContactKind,
  CostCenter,
  CostCenterKind,
  CurrencyCode,
  EntryTemplate,
  EntryTemplateMode,
  FixedAsset,
  FixedAssetStatus,
  InstallmentPlan,
  InventoryItem,
  JournalEntry,
  JournalLine,
  JournalStatus,
  PayableItem,
  ReceivableItem,
  ReconciliationItem,
  RecurringBill,
  WorkspaceState,
} from '../accounting/types';
import {
  completeRedirectSignIn,
  db,
  formatAuthErrorMessage,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
  subscribeAuth,
} from '../firebase/client';

const LEGACY_STORAGE_KEY = 'ledgerterminal_workspace_v1';
const LOCAL_STORAGE_KEY = 'ledgerterminal_workspace_v2';

function ensureCoreAccounts(accounts: Account[], ownerId: string): Account[] {
  const existingCodes = new Set(accounts.map((a) => a.code));
  const defaults = createCleanAccounts(ownerId).filter((a) => !existingCodes.has(a.code));
  if (defaults.length === 0) return accounts;
  return [...accounts, ...defaults].sort((a, b) => a.code.localeCompare(b.code));
}

function loadLocalWorkspace(): WorkspaceState {
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WorkspaceState>;
      if (parsed && Array.isArray(parsed.accounts) && Array.isArray(parsed.journalEntries)) {
        return {
          baseCurrency: parsed.baseCurrency ?? 'PHP',
          accounts: ensureCoreAccounts(parsed.accounts, 'local-workspace'),
          journalEntries: parsed.journalEntries,
          budgets: Array.isArray(parsed.budgets) ? parsed.budgets : [],
          reconciliationItems: Array.isArray(parsed.reconciliationItems)
            ? parsed.reconciliationItems
            : [],
          closedPeriods: Array.isArray(parsed.closedPeriods) ? parsed.closedPeriods : [],
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
          fixedAssets: Array.isArray(parsed.fixedAssets) ? parsed.fixedAssets : [],
          inventoryItems: Array.isArray(parsed.inventoryItems) ? parsed.inventoryItems : [],
          recurringBills: Array.isArray(parsed.recurringBills) ? parsed.recurringBills : [],
          receivables: Array.isArray(parsed.receivables) ? parsed.receivables : [],
          costCenters: Array.isArray(parsed.costCenters) ? parsed.costCenters : [],
          payables: Array.isArray(parsed.payables) ? parsed.payables : [],
          contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
          entryTemplates: Array.isArray(parsed.entryTemplates) ? parsed.entryTemplates : [],
          installmentPlans: Array.isArray(parsed.installmentPlans) ? parsed.installmentPlans : [],
        };
      }
    }
  } catch {
    // fallback to clean workspace
  }
  const initial = createFreshWorkspace();
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(initial));
  } catch {
    // ignore storage quota errors
  }
  return initial;
}

function saveLocalWorkspace(state: WorkspaceState): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

export interface StoreActionResult {
  ok: boolean;
  error?: string;
  message?: string;
}

const EMPTY_LOCAL_SUMMARY: LocalSyncSummary = {
  entryCount: 0,
  budgetCount: 0,
  reconciliationCount: 0,
  closedPeriodCount: 0,
  fixedAssetCount: 0,
  inventoryCount: 0,
  recurringBillCount: 0,
  receivableCount: 0,
  costCenterCount: 0,
  payableCount: 0,
  contactCount: 0,
  entryTemplateCount: 0,
  installmentPlanCount: 0,
  customAccountCount: 0,
  totalCount: 0,
};

async function runChunkedWrites(
  writers: Array<(batch: WriteBatch) => void>,
): Promise<void> {
  const CHUNK_SIZE = 350;
  for (let i = 0; i < writers.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = writers.slice(i, i + CHUNK_SIZE);
    for (const write of slice) {
      write(batch);
    }
    await batch.commit();
  }
}

export function useLedgerStore() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [syncingLocal, setSyncingLocal] = useState(false);
  const [clearingData, setClearingData] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [pendingLocalSummary, setPendingLocalSummary] =
    useState<LocalSyncSummary>(EMPTY_LOCAL_SUMMARY);
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => loadLocalWorkspace());
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const patchedCoreForUidRef = useRef<string | null>(null);

  const localSyncSummary = useMemo(
    () => (user ? pendingLocalSummary : summarizeUnsyncedLocalData(workspace)),
    [user, pendingLocalSummary, workspace],
  );

  // Subscribe to Firebase Auth state and finish any mobile redirect sign-in
  useEffect(() => {
    completeRedirectSignIn().catch((error) => {
      setAuthError(formatAuthErrorMessage(error));
    });

    const unsubscribe = subscribeAuth((nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setCloudError(null);
      if (!nextUser) {
        patchedCoreForUidRef.current = null;
        setPendingLocalSummary(EMPTY_LOCAL_SUMMARY);
        setWorkspace(loadLocalWorkspace());
      }
    });
    return unsubscribe;
  }, []);

  const uploadLocalWorkspaceToFirestore = useCallback(
    async (
      uid: string,
      local: WorkspaceState,
      options: {
        isNewWorkspace: boolean;
        existingAccounts?: Account[];
        existingAuditLogs?: AuditLogEntry[];
        actorEmail: string;
      },
    ) => {
      const writers: Array<(batch: WriteBatch) => void> = [];

      if (options.isNewWorkspace) {
        const mergedAccounts = ensureCoreAccounts(local.accounts, uid);
        for (const acc of mergedAccounts) {
          const id = toSafeFirestoreId(acc.id, `acc-${acc.code}`);
          writers.push((batch) =>
            batch.set(doc(db, 'users', uid, 'accounts', id), {
              ownerId: uid,
              code: acc.code,
              name: acc.name.slice(0, 80) || 'Account',
              type: acc.type,
              normalBalance: acc.normalBalance,
              subtype: (acc.subtype || 'General').slice(0, 40),
              isCash: Boolean(acc.isCash),
              isActive: Boolean(acc.isActive),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
          );
        }
      } else {
        const existingMap = new Map((options.existingAccounts ?? []).map((a) => [a.id, a]));
        const defaultMap = new Map(createCleanAccounts('local-workspace').map((a) => [a.id, a]));

        for (const acc of local.accounts) {
          const id = toSafeFirestoreId(acc.id, `acc-${acc.code}`);
          const existing = existingMap.get(id);
          const def = defaultMap.get(id);
          if (!existing) {
            writers.push((batch) =>
              batch.set(doc(db, 'users', uid, 'accounts', id), {
                ownerId: uid,
                code: acc.code,
                name: acc.name.slice(0, 80) || 'Account',
                type: acc.type,
                normalBalance: acc.normalBalance,
                subtype: (acc.subtype || 'General').slice(0, 40),
                isCash: Boolean(acc.isCash),
                isActive: Boolean(acc.isActive),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              }),
            );
          } else if (
            def &&
            (acc.name !== def.name || acc.subtype !== def.subtype || acc.isActive !== def.isActive) &&
            (acc.name !== existing.name ||
              acc.subtype !== existing.subtype ||
              acc.isActive !== existing.isActive)
          ) {
            writers.push((batch) =>
              batch.update(doc(db, 'users', uid, 'accounts', id), {
                name: acc.name.slice(0, 80) || existing.name,
                subtype: (acc.subtype || existing.subtype).slice(0, 40),
                isActive: Boolean(acc.isActive),
                updatedAt: serverTimestamp(),
              }),
            );
          }
        }
      }

      for (const entry of local.journalEntries) {
        if (!entry.lines || entry.lines.length < 2 || entry.totalCents <= 0) continue;
        const id = toSafeFirestoreId(entry.id, 'je');
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'journalEntries', id), {
            ownerId: uid,
            entryNumber: (entry.entryNumber || 'JE-LOCAL').slice(0, 24),
            date: entry.date,
            period: entry.period,
            memo: (entry.memo || 'Entry').slice(0, 240),
            reference: (entry.reference || '').slice(0, 64),
            receiptNote: (entry.receiptNote || '').slice(0, 300),
            ...(entry.costCenterId ? { costCenterId: toSafeFirestoreId(entry.costCenterId, '') } : {}),
            source: entry.source,
            status: entry.status,
            reconciled: Boolean(entry.reconciled),
            totalCents: entry.totalCents,
            lines: entry.lines.slice(0, 20).map((l) => ({
              accountId: toSafeFirestoreId(l.accountId, 'acc'),
              accountCode: (l.accountCode || '0000').slice(0, 16),
              accountName: (l.accountName || 'Account').slice(0, 80),
              debitCents: Math.max(0, Math.round(l.debitCents)),
              creditCents: Math.max(0, Math.round(l.creditCents)),
              memo: (l.memo || '').slice(0, 120),
              ...(l.costCenterId ? { costCenterId: toSafeFirestoreId(l.costCenterId, '') } : {}),
            })),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const bud of local.budgets) {
        const id = toSafeFirestoreId(bud.id, `bud-${bud.period}`);
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'budgets', id), {
            ownerId: uid,
            period: bud.period,
            accountId: toSafeFirestoreId(bud.accountId, 'acc'),
            accountCode: bud.accountCode,
            accountName: (bud.accountName || 'Budget').slice(0, 80),
            limitCents: Math.max(0, Math.round(bud.limitCents)),
            alertThresholdPct: Math.min(100, Math.max(10, Math.round(bud.alertThresholdPct))),
            ...(bud.costCenterId ? { costCenterId: toSafeFirestoreId(bud.costCenterId, '') } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const rec of local.reconciliationItems) {
        if (rec.amountCents <= 0) continue;
        const id = toSafeFirestoreId(rec.id, 'rec');
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'reconciliationItems', id), {
            ownerId: uid,
            period: rec.period,
            bankAccountId: toSafeFirestoreId(rec.bankAccountId, 'acc'),
            statementDate: rec.statementDate,
            description: (rec.description || 'Bank item').slice(0, 160),
            amountCents: Math.max(1, Math.round(rec.amountCents)),
            direction: rec.direction,
            matchStatus: rec.matchStatus,
            matchedEntryId: rec.matchedEntryId || '',
            confidence: Math.min(100, Math.max(0, Math.round(rec.confidence || 0))),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const cp of local.closedPeriods) {
        const id = toSafeFirestoreId(cp.id || cp.period, 'cp');
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'closedPeriods', id), {
            ownerId: uid,
            period: cp.period,
            closingEntryId: toSafeFirestoreId(cp.closingEntryId, 'je-close'),
            netIncomeCents: Math.round(cp.netIncomeCents),
            closedAt: serverTimestamp(),
          }),
        );
      }

      for (const asset of local.fixedAssets) {
        if (asset.costCents <= 0) continue;
        const id = toSafeFirestoreId(asset.id, 'fa');
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'fixedAssets', id), {
            ownerId: uid,
            name: (asset.name || 'Fixed Asset').slice(0, 100),
            category: (asset.category || 'Equipment').slice(0, 48),
            purchaseDate: asset.purchaseDate,
            costCents: Math.max(1, Math.round(asset.costCents)),
            usefulLifeMonths: Math.min(600, Math.max(1, Math.round(asset.usefulLifeMonths))),
            salvageValueCents: Math.min(asset.costCents, Math.max(0, Math.round(asset.salvageValueCents))),
            accumulatedDepCents: Math.min(asset.costCents, Math.max(0, Math.round(asset.accumulatedDepCents))),
            status: asset.status,
            notes: (asset.notes || '').slice(0, 200),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const item of local.inventoryItems) {
        const id = toSafeFirestoreId(item.id, 'inv');
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'inventoryItems', id), {
            ownerId: uid,
            sku: (item.sku || '').slice(0, 32),
            name: (item.name || 'Item').slice(0, 100),
            unit: (item.unit || 'pcs').slice(0, 24),
            quantity: Math.max(0, Number(item.quantity) || 0),
            reorderLevel: Math.max(0, Number(item.reorderLevel) || 0),
            unitCostCents: Math.max(0, Math.round(item.unitCostCents)),
            lastCountedDate: item.lastCountedDate,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const bill of local.recurringBills ?? []) {
        if (bill.amountCents <= 0) continue;
        const id = toSafeFirestoreId(bill.id, 'rb');
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'recurringBills', id), {
            ownerId: uid,
            name: (bill.name || 'Recurring Bill').slice(0, 100),
            dueDay: Math.min(31, Math.max(1, Math.round(bill.dueDay || 1))),
            amountCents: Math.max(1, Math.round(bill.amountCents)),
            targetAccountId: toSafeFirestoreId(bill.targetAccountId, 'acc'),
            paymentAccountId: toSafeFirestoreId(bill.paymentAccountId, 'acc'),
            notes: (bill.notes || '').slice(0, 200),
            isActive: Boolean(bill.isActive),
            lastLoggedPeriod: bill.lastLoggedPeriod || '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const rec of local.receivables ?? []) {
        if (rec.amountCents <= 0) continue;
        const id = toSafeFirestoreId(rec.id, 'ar');
        const amountCents = Math.max(1, Math.round(rec.amountCents));
        const paidCents = Math.min(amountCents, Math.max(0, Math.round(rec.paidCents || 0)));
        const status = paidCents >= amountCents ? 'paid' : paidCents > 0 ? 'partial' : 'unpaid';
        const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(rec.dueDate) ? rec.dueDate : '';
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'receivables', id), {
            ownerId: uid,
            clientName: (rec.clientName || 'Client').slice(0, 100),
            description: (rec.description || 'Receivable').slice(0, 160),
            issueDate: /^\d{4}-\d{2}-\d{2}$/.test(rec.issueDate)
              ? rec.issueDate
              : new Date().toISOString().slice(0, 10),
            dueDate,
            amountCents,
            paidCents,
            status,
            notes: (rec.notes || '').slice(0, 200),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const plan of local.installmentPlans ?? []) {
        if (!plan.itemName || !plan.clientName || plan.monthlyAmountCents <= 0) continue;
        const id = toSafeFirestoreId(plan.id, 'inst');
        const totalMonths = Math.min(120, Math.max(1, Math.round(plan.totalMonths || 1)));
        const monthsPaidBeforeStart = Math.min(
          totalMonths,
          Math.max(0, Math.round(plan.monthsPaidBeforeStart || 0)),
        );
        const startMonth = /^\d{4}-\d{2}$/.test(plan.startMonth)
          ? plan.startMonth
          : new Date().toISOString().slice(0, 7);
        const lastPostedPeriod = /^\d{4}-\d{2}$/.test(plan.lastPostedPeriod)
          ? plan.lastPostedPeriod
          : '';
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'installmentPlans', id), {
            ownerId: uid,
            clientName: (plan.clientName || 'Client').slice(0, 100),
            itemName: (plan.itemName || 'Installment').slice(0, 120),
            startMonth,
            totalMonths,
            monthlyAmountCents: Math.max(1, Math.round(plan.monthlyAmountCents)),
            monthsPaidBeforeStart,
            dueDay: Math.min(31, Math.max(1, Math.round(plan.dueDay || 1))),
            lastPostedPeriod,
            notes: (plan.notes || '').slice(0, 200),
            isActive: Boolean(plan.isActive),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const cc of local.costCenters ?? []) {
        const id = toSafeFirestoreId(cc.id, 'cc');
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'costCenters', id), {
            ownerId: uid,
            code: (cc.code || 'CC').slice(0, 16),
            name: (cc.name || 'Cost Center').slice(0, 80),
            kind: cc.kind,
            isActive: Boolean(cc.isActive),
            notes: (cc.notes || '').slice(0, 200),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const pay of local.payables ?? []) {
        if (pay.amountCents <= 0) continue;
        const id = toSafeFirestoreId(pay.id, 'ap');
        const amountCents = Math.max(1, Math.round(pay.amountCents));
        const paidCents = Math.min(amountCents, Math.max(0, Math.round(pay.paidCents || 0)));
        const status = paidCents >= amountCents ? 'paid' : paidCents > 0 ? 'partial' : 'unpaid';
        const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(pay.dueDate) ? pay.dueDate : '';
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'payables', id), {
            ownerId: uid,
            vendorName: (pay.vendorName || 'Supplier').slice(0, 100),
            description: (pay.description || 'Payable').slice(0, 160),
            issueDate: /^\d{4}-\d{2}-\d{2}$/.test(pay.issueDate)
              ? pay.issueDate
              : new Date().toISOString().slice(0, 10),
            dueDate,
            amountCents,
            paidCents,
            status,
            liabilityAccountCode: pay.liabilityAccountCode === '2200' ? '2200' : '2100',
            notes: (pay.notes || '').slice(0, 200),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const contact of local.contacts ?? []) {
        const id = toSafeFirestoreId(contact.id, 'ct');
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'contacts', id), {
            ownerId: uid,
            name: (contact.name || 'Contact').slice(0, 100),
            kind: contact.kind,
            phone: (contact.phone || '').slice(0, 40),
            email: (contact.email || '').slice(0, 160),
            address: (contact.address || '').slice(0, 200),
            paymentTerms: (contact.paymentTerms || '').slice(0, 60),
            notes: (contact.notes || '').slice(0, 200),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      for (const tpl of local.entryTemplates ?? []) {
        const id = toSafeFirestoreId(tpl.id, 'tpl');
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'entryTemplates', id), {
            ownerId: uid,
            name: (tpl.name || 'Template').slice(0, 80),
            mode: tpl.mode,
            memo: (tpl.memo || '').slice(0, 240),
            amountCents: Math.max(0, Math.round(tpl.amountCents || 0)),
            categoryAccountId: (tpl.categoryAccountId || '').slice(0, 128),
            paymentAccountId: (tpl.paymentAccountId || '').slice(0, 128),
            costCenterId: tpl.costCenterId ? toSafeFirestoreId(tpl.costCenterId, '') : '',
            reference: (tpl.reference || '').slice(0, 64),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      if (options.isNewWorkspace) {
        for (const log of local.auditLogs) {
          const id = toSafeFirestoreId(log.id, 'log');
          writers.push((batch) =>
            batch.set(doc(db, 'users', uid, 'auditLogs', id), {
              ownerId: uid,
              sequence: Math.max(1, Math.round(log.sequence)),
              action: (log.action || 'ACTION').slice(0, 64),
              entityType: (log.entityType || 'Workspace').slice(0, 48),
              entityId: (log.entityId || id).slice(0, 128),
              summary: (log.summary || 'Action recorded').slice(0, 280),
              actorEmail: (options.actorEmail || log.actorEmail || 'user@ledgerterminal.app').slice(0, 200),
              previousHash: (log.previousHash || '0000000000000000').slice(0, 64),
              checksum: (log.checksum || '0000000000000000').slice(0, 64),
              createdAt: serverTimestamp(),
            }),
          );
        }
      } else {
        const existingLogs = [...(options.existingAuditLogs ?? [])].sort(
          (a, b) => a.sequence - b.sequence,
        );
        const last = existingLogs[existingLogs.length - 1];
        const seq = last ? last.sequence + 1 : 1;
        const prevHash = last ? last.checksum : '0000000000000000';
        const localSummary = summarizeUnsyncedLocalData(local);
        const summaryText = `Uploaded ${localSummary.totalCount} local item(s) from this browser into online account.`.slice(
          0,
          280,
        );
        const checksum = computeAuditChecksum(
          prevHash,
          seq,
          'SYNC_LOCAL_DATA',
          'UserWorkspace',
          uid,
          summaryText,
        );
        const logId = `log-${String(seq).padStart(4, '0')}-${Date.now().toString(36)}`;
        writers.push((batch) =>
          batch.set(doc(db, 'users', uid, 'auditLogs', logId), {
            ownerId: uid,
            sequence: seq,
            action: 'SYNC_LOCAL_DATA',
            entityType: 'UserWorkspace',
            entityId: uid,
            summary: summaryText,
            actorEmail: (options.actorEmail || 'user@ledgerterminal.app').slice(0, 200),
            previousHash: prevHash,
            checksum,
            createdAt: serverTimestamp(),
          }),
        );
      }

      if (writers.length > 0) {
        await runChunkedWrites(writers);
      }
      saveLocalWorkspace(createFreshWorkspace());
      setPendingLocalSummary(EMPTY_LOCAL_SUMMARY);
    },
    [],
  );

  // When authenticated, initialize user workspace doc & subscribe to user-scoped collections
  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;
    let cancelled = false;
    const unsubs: (() => void)[] = [];

    async function initAndSubscribe() {
      setCloudLoading(true);
      setCloudError(null);
      const userDocRef = doc(db, 'users', uid);
      const localSnapshot = loadLocalWorkspace();
      const localSummary = summarizeUnsyncedLocalData(localSnapshot);

      try {
        const userSnap = await getDoc(userDocRef);
        if (!userSnap.exists()) {
          // Create root user workspace first so workspaceExists(userId) succeeds in Firestore rules
          await setDoc(userDocRef, {
            uid,
            displayName: (user?.displayName || 'Account Holder').slice(0, 100),
            email: (user?.email || 'user@ledgerterminal.app').slice(0, 200),
            baseCurrency: localSummary.totalCount > 0 ? localSnapshot.baseCurrency : 'PHP',
            seededDemo: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          await uploadLocalWorkspaceToFirestore(uid, localSnapshot, {
            isNewWorkspace: true,
            actorEmail: user?.email || 'user@ledgerterminal.app',
          });
        } else {
          const data = userSnap.data();
          if (data?.baseCurrency && !cancelled) {
            setWorkspace((prev) => ({ ...prev, baseCurrency: data.baseCurrency as CurrencyCode }));
          }
          if (!cancelled && localSummary.totalCount > 0) {
            setPendingLocalSummary(localSummary);
          }
        }
      } catch (error) {
        console.error('Firestore initialization error:', error);
        if (!cancelled) {
          setCloudError(
            error instanceof Error
              ? error.message
              : 'Could not connect to your online workspace. Check your internet connection or Firestore permissions.',
          );
          setCloudLoading(false);
        }
        return;
      }

      if (cancelled) return;

      const subscribeSubcollection = <T,>(
        subName: string,
        orderField: string,
        dir: 'asc' | 'desc',
        apply: (items: T[]) => void,
      ) => {
        const path = `users/${uid}/${subName}`;
        const q = query(
          collection(db, path),
          where('ownerId', '==', uid),
          orderBy(orderField, dir),
          limit(200),
        );
        const unsub = onSnapshot(
          q,
          (snap) => {
            const docs = snap.docs.map((d) => {
              const raw = d.data();
              const createdAt =
                raw.createdAt && typeof raw.createdAt.toDate === 'function'
                  ? raw.createdAt.toDate().toISOString()
                  : raw.createdAt;
              const closedAt =
                raw.closedAt && typeof raw.closedAt.toDate === 'function'
                  ? raw.closedAt.toDate().toISOString()
                  : raw.closedAt;
              return { ...raw, id: d.id, createdAt, closedAt } as T;
            });
            apply(docs);
          },
          (error) => {
            console.error(`Firestore listener error (${path}):`, error);
            if (!cancelled) {
              setCloudError(
                `Could not load ${subName}: ${error instanceof Error ? error.message : 'permission or network error'}.`,
              );
              setCloudLoading(false);
            }
          },
        );
        unsubs.push(unsub);
      };

      subscribeSubcollection<Account>('accounts', 'code', 'asc', (accounts) => {
        setWorkspace((prev) => ({ ...prev, accounts }));
        // Backfill any newly added core accounts (1300, 1500, 2200, 5070) for older cloud workspaces
        if (patchedCoreForUidRef.current !== uid && accounts.length > 0) {
          patchedCoreForUidRef.current = uid;
          const missing = findMissingCoreAccounts(accounts, uid);
          if (missing.length > 0) {
            runChunkedWrites(
              missing.map((acc) => (batch) =>
                batch.set(doc(db, 'users', uid, 'accounts', acc.id), {
                  ownerId: uid,
                  code: acc.code,
                  name: acc.name,
                  type: acc.type,
                  normalBalance: acc.normalBalance,
                  subtype: acc.subtype,
                  isCash: acc.isCash,
                  isActive: acc.isActive,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                }),
              ),
            ).catch((err) => {
              console.error('Failed to backfill core accounts:', err);
            });
          }
        }
      });
      subscribeSubcollection<JournalEntry>('journalEntries', 'date', 'desc', (journalEntries) => {
        setWorkspace((prev) => ({ ...prev, journalEntries }));
      });
      subscribeSubcollection<Budget>('budgets', 'accountCode', 'asc', (budgets) => {
        setWorkspace((prev) => ({ ...prev, budgets }));
      });
      subscribeSubcollection<ReconciliationItem>(
        'reconciliationItems',
        'statementDate',
        'desc',
        (reconciliationItems) => {
          setWorkspace((prev) => ({ ...prev, reconciliationItems }));
        },
      );
      subscribeSubcollection<ClosedPeriod>('closedPeriods', 'period', 'desc', (closedPeriods) => {
        setWorkspace((prev) => ({ ...prev, closedPeriods }));
      });
      subscribeSubcollection<FixedAsset>('fixedAssets', 'purchaseDate', 'desc', (fixedAssets) => {
        setWorkspace((prev) => ({ ...prev, fixedAssets }));
      });
      subscribeSubcollection<InventoryItem>('inventoryItems', 'name', 'asc', (inventoryItems) => {
        setWorkspace((prev) => ({ ...prev, inventoryItems }));
      });
      subscribeSubcollection<RecurringBill>('recurringBills', 'dueDay', 'asc', (recurringBills) => {
        setWorkspace((prev) => ({ ...prev, recurringBills }));
      });
      subscribeSubcollection<ReceivableItem>('receivables', 'issueDate', 'desc', (receivables) => {
        setWorkspace((prev) => ({ ...prev, receivables }));
      });
      subscribeSubcollection<InstallmentPlan>('installmentPlans', 'itemName', 'asc', (installmentPlans) => {
        setWorkspace((prev) => ({ ...prev, installmentPlans }));
      });
      subscribeSubcollection<CostCenter>('costCenters', 'name', 'asc', (costCenters) => {
        setWorkspace((prev) => ({ ...prev, costCenters }));
      });
      subscribeSubcollection<PayableItem>('payables', 'issueDate', 'desc', (payables) => {
        setWorkspace((prev) => ({ ...prev, payables }));
      });
      subscribeSubcollection<ContactItem>('contacts', 'name', 'asc', (contacts) => {
        setWorkspace((prev) => ({ ...prev, contacts }));
      });
      subscribeSubcollection<EntryTemplate>('entryTemplates', 'name', 'asc', (entryTemplates) => {
        setWorkspace((prev) => ({ ...prev, entryTemplates }));
      });
      subscribeSubcollection<AuditLogEntry>('auditLogs', 'sequence', 'asc', (auditLogs) => {
        setWorkspace((prev) => ({ ...prev, auditLogs }));
        setCloudLoading(false);
      });
    }

    initAndSubscribe();

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, uploadLocalWorkspaceToFirestore]);

  const ownerId = user?.uid ?? 'local-workspace';
  const actorEmail = user?.email ?? 'local-user@device';

  const makeNextAuditLog = useCallback(
    (
      logs: AuditLogEntry[],
      action: string,
      entityType: string,
      entityId: string,
      summary: string,
    ): AuditLogEntry => {
      const sorted = [...logs].sort((a, b) => a.sequence - b.sequence);
      const last = sorted[sorted.length - 1];
      const sequence = last ? last.sequence + 1 : 1;
      const previousHash = last ? last.checksum : '0000000000000000';
      const cleanSummary = summary.slice(0, 280);
      const checksum = computeAuditChecksum(
        previousHash,
        sequence,
        action,
        entityType,
        entityId,
        cleanSummary,
      );
      return {
        id: `log-${String(sequence).padStart(4, '0')}-${Date.now().toString(36)}`,
        ownerId,
        sequence,
        action: action.slice(0, 64),
        entityType: entityType.slice(0, 48),
        entityId: entityId.slice(0, 128),
        summary: cleanSummary,
        actorEmail: actorEmail.slice(0, 200),
        previousHash,
        checksum,
        createdAt: new Date().toISOString(),
      };
    },
    [ownerId, actorEmail],
  );

  const commitLocal = useCallback((updater: (prev: WorkspaceState) => WorkspaceState) => {
    setWorkspace((prev) => {
      const next = updater(prev);
      saveLocalWorkspace(next);
      return next;
    });
  }, []);

  const persistAuditLogFirestore = useCallback(
    async (log: AuditLogEntry) => {
      if (!user) return;
      const path = `users/${user.uid}/auditLogs/${log.id}`;
      try {
        await setDoc(doc(db, 'users', user.uid, 'auditLogs', log.id), {
          ownerId: user.uid,
          sequence: log.sequence,
          action: log.action,
          entityType: log.entityType,
          entityId: log.entityId,
          summary: log.summary,
          actorEmail: log.actorEmail,
          previousHash: log.previousHash,
          checksum: log.checksum,
          createdAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [user],
  );

  const isPeriodClosed = useCallback(
    (period: string) => workspaceRef.current.closedPeriods.some((c) => c.period === period),
    [],
  );

  const generateEntryNumber = useCallback((entries: JournalEntry[], period: string) => {
    const year = period.slice(0, 4);
    const nextSeq = entries.length + 1001;
    return `JE-${year}-${nextSeq}`;
  }, []);

  const createJournalEntry = useCallback(
    async (input: {
      date: string;
      memo: string;
      reference: string;
      receiptNote?: string;
      costCenterId?: string;
      source: JournalEntry['source'];
      status: JournalStatus;
      lines: JournalLine[];
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const period = input.date.slice(0, 7);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        return { ok: false, error: 'Please pick a valid date (YYYY-MM-DD).' };
      }
      if (!input.memo.trim()) {
        return { ok: false, error: 'Please enter a note or description.' };
      }
      if (isPeriodClosed(period)) {
        return {
          ok: false,
          error: `${period} is already closed. Please pick an open month.`,
        };
      }

      const validation = validateJournalEntryLines(input.lines, current.accounts, current.baseCurrency);
      if (!validation.valid) {
        return { ok: false, error: validation.error ?? 'Please check your entry lines.' };
      }

      const id = `je-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const entryNumber = generateEntryNumber(current.journalEntries, period);
      const cleanReceipt = (input.receiptNote ?? '').trim().slice(0, 300);
      const cleanCostCenterId = (input.costCenterId ?? '').trim();
      const entry: JournalEntry = {
        id,
        ownerId,
        entryNumber,
        date: input.date,
        period,
        memo: input.memo.trim().slice(0, 240),
        reference: (input.reference.trim() || entryNumber).slice(0, 64),
        receiptNote: cleanReceipt,
        ...(cleanCostCenterId ? { costCenterId: cleanCostCenterId } : {}),
        source: input.source,
        status: input.status,
        reconciled: false,
        totalCents: validation.totalDebitCents,
        lines: input.lines.map((l) => ({
          ...l,
          memo: (l.memo || '').slice(0, 120),
          ...(l.costCenterId ? { costCenterId: l.costCenterId.trim() } : {}),
        })),
        createdAt: new Date().toISOString(),
      };

      const actionName = input.status === 'draft' ? 'SAVE_DRAFT' : 'ADD_ENTRY';
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        actionName,
        'JournalEntry',
        id,
        `${input.status === 'draft' ? 'Saved draft' : 'Added'} ${entryNumber} (${input.date}) for ${formatMoney(entry.totalCents, current.baseCurrency)}: ${entry.memo}`,
      );

      if (user) {
        const path = `users/${user.uid}/journalEntries/${id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'journalEntries', id), {
            ownerId: user.uid,
            entryNumber: entry.entryNumber,
            date: entry.date,
            period: entry.period,
            memo: entry.memo,
            reference: entry.reference,
            receiptNote: entry.receiptNote ?? '',
            ...(cleanCostCenterId ? { costCenterId: toSafeFirestoreId(cleanCostCenterId, '') } : {}),
            source: entry.source,
            status: entry.status,
            reconciled: entry.reconciled,
            totalCents: entry.totalCents,
            lines: entry.lines.map((l) => ({
              accountId: l.accountId,
              accountCode: l.accountCode,
              accountName: l.accountName,
              debitCents: l.debitCents,
              creditCents: l.creditCents,
              memo: l.memo,
              ...(l.costCenterId ? { costCenterId: toSafeFirestoreId(l.costCenterId, '') } : {}),
            })),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          journalEntries: [entry, ...prev.journalEntries],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const updateJournalEntry = useCallback(
    async (input: {
      entryId: string;
      date: string;
      memo: string;
      reference: string;
      receiptNote?: string;
      costCenterId?: string;
      lines: JournalLine[];
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = current.journalEntries.find((e) => e.id === input.entryId);
      if (!target) {
        return { ok: false, error: 'Entry not found.' };
      }
      if (target.status === 'voided') {
        return { ok: false, error: 'Voided entries cannot be edited.' };
      }
      if (target.source === 'closing' || target.source === 'reversal') {
        return { ok: false, error: 'Closing and reversal entries cannot be edited.' };
      }
      if (isPeriodClosed(target.period)) {
        return { ok: false, error: `${target.period} is closed and cannot be edited.` };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        return { ok: false, error: 'Please pick a valid date (YYYY-MM-DD).' };
      }
      const nextPeriod = input.date.slice(0, 7);
      if (isPeriodClosed(nextPeriod)) {
        return { ok: false, error: `${nextPeriod} is closed. Pick an open month.` };
      }
      if (!input.memo.trim()) {
        return { ok: false, error: 'Please enter a note or description.' };
      }

      const validation = validateJournalEntryLines(input.lines, current.accounts, current.baseCurrency);
      if (!validation.valid) {
        return { ok: false, error: validation.error ?? 'Please check your entry lines.' };
      }

      const cleanMemo = input.memo.trim().slice(0, 240);
      const cleanRef = (input.reference.trim() || target.entryNumber).slice(0, 64);
      const cleanReceipt = (input.receiptNote ?? '').trim().slice(0, 300);
      const cleanCostCenterId = (input.costCenterId ?? '').trim();
      const cleanLines = input.lines.map((l) => ({
        accountId: l.accountId,
        accountCode: l.accountCode,
        accountName: l.accountName,
        debitCents: l.debitCents,
        creditCents: l.creditCents,
        memo: (l.memo || '').slice(0, 120),
        ...(l.costCenterId ? { costCenterId: l.costCenterId.trim() } : {}),
      }));

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'EDIT_ENTRY',
        'JournalEntry',
        target.id,
        `Edited ${target.entryNumber} (${input.date}) to ${formatMoney(validation.totalDebitCents, current.baseCurrency)}: ${cleanMemo}`,
      );

      if (user) {
        const path = `users/${user.uid}/journalEntries/${target.id}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'journalEntries', target.id), {
            date: input.date,
            period: nextPeriod,
            memo: cleanMemo,
            reference: cleanRef,
            receiptNote: cleanReceipt,
            costCenterId: cleanCostCenterId ? toSafeFirestoreId(cleanCostCenterId, '') : '',
            totalCents: validation.totalDebitCents,
            lines: cleanLines.map((l) => ({
              ...l,
              ...(l.costCenterId ? { costCenterId: toSafeFirestoreId(l.costCenterId, '') } : {}),
            })),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          journalEntries: prev.journalEntries.map((e) =>
            e.id === target.id
              ? {
                  ...e,
                  date: input.date,
                  period: nextPeriod,
                  memo: cleanMemo,
                  reference: cleanRef,
                  receiptNote: cleanReceipt,
                  costCenterId: cleanCostCenterId || undefined,
                  totalCents: validation.totalDebitCents,
                  lines: cleanLines,
                }
              : e,
          ),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, isPeriodClosed, makeNextAuditLog, commitLocal],
  );

  const postDraftEntry = useCallback(
    async (entryId: string): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = current.journalEntries.find((e) => e.id === entryId);
      if (!target || target.status !== 'draft') {
        return { ok: false, error: 'Only draft entries can be posted.' };
      }
      if (isPeriodClosed(target.period)) {
        return { ok: false, error: `${target.period} is already closed.` };
      }

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'POST_DRAFT',
        'JournalEntry',
        entryId,
        `Posted draft ${target.entryNumber} (${formatMoney(target.totalCents, current.baseCurrency)}).`,
      );

      if (user) {
        const path = `users/${user.uid}/journalEntries/${entryId}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'journalEntries', entryId), {
            status: 'posted',
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          journalEntries: prev.journalEntries.map((e) =>
            e.id === entryId ? { ...e, status: 'posted' } : e,
          ),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
      return { ok: true };
    },
    [user, isPeriodClosed, makeNextAuditLog, commitLocal],
  );

  const voidAndReverseEntry = useCallback(
    async (entryId: string): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = current.journalEntries.find((e) => e.id === entryId);
      if (!target || target.status !== 'posted') {
        return { ok: false, error: 'Only posted entries can be undone.' };
      }
      if (isPeriodClosed(target.period)) {
        return { ok: false, error: `${target.period} is closed and cannot be changed.` };
      }

      const arRollback = findReceivablePaymentRollback({
        entry: target,
        receivables: current.receivables ?? [],
        accounts: current.accounts,
      });

      const apRollback = findPayablePaymentRollback({
        entry: target,
        payables: current.payables ?? [],
        accounts: current.accounts,
      });

      const rollbackMsg = arRollback
        ? `Voided ${target.entryNumber} and restored ${formatMoney(arRollback.rollbackCents, current.baseCurrency)} balance to "${arRollback.clientName}".`
        : apRollback
        ? `Voided ${target.entryNumber} and restored ${formatMoney(apRollback.rollbackCents, current.baseCurrency)} payable balance to "${apRollback.vendorName}".`
        : undefined;

      const auditSummary =
        rollbackMsg ??
        `Voided ${target.entryNumber} (${formatMoney(target.totalCents, current.baseCurrency)}): ${target.memo}.`;

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'VOID_ENTRY',
        'JournalEntry',
        entryId,
        auditSummary,
      );

      if (user) {
        const path = `users/${user.uid}/journalEntries/${entryId}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'journalEntries', entryId), {
            status: 'voided',
            updatedAt: serverTimestamp(),
          });
          if (arRollback) {
            batch.update(doc(db, 'users', user.uid, 'receivables', arRollback.receivableId), {
              paidCents: arRollback.nextPaidCents,
              status: arRollback.nextStatus,
              updatedAt: serverTimestamp(),
            });
          }
          if (apRollback) {
            batch.update(doc(db, 'users', user.uid, 'payables', apRollback.payableId), {
              paidCents: apRollback.nextPaidCents,
              status: apRollback.nextStatus,
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          journalEntries: prev.journalEntries.map((e) =>
            e.id === entryId ? { ...e, status: 'voided' as const } : e,
          ),
          receivables: arRollback
            ? (prev.receivables ?? []).map((r) =>
                r.id === arRollback.receivableId
                  ? {
                      ...r,
                      paidCents: arRollback.nextPaidCents,
                      status: arRollback.nextStatus,
                    }
                  : r,
              )
            : prev.receivables,
          payables: apRollback
            ? (prev.payables ?? []).map((p) =>
                p.id === apRollback.payableId
                  ? {
                      ...p,
                      paidCents: apRollback.nextPaidCents,
                      status: apRollback.nextStatus,
                    }
                  : p,
              )
            : prev.payables,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return {
        ok: true,
        message: rollbackMsg,
      };
    },
    [user, isPeriodClosed, makeNextAuditLog, commitLocal],
  );

  const addAccount = useCallback(
    async (input: {
      code: string;
      name: string;
      type: AccountType;
      subtype: string;
      isCash: boolean;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const cleanCode = input.code.trim();
      const cleanName = input.name.trim();
      if (!/^\d{4}$/.test(cleanCode)) {
        return { ok: false, error: 'Account code must be a 4-digit number (e.g. 5070).' };
      }
      if (!cleanName) {
        return { ok: false, error: 'Account name is required.' };
      }
      if (current.accounts.some((a) => a.code === cleanCode)) {
        return { ok: false, error: `Account code ${cleanCode} already exists.` };
      }

      const id = `acc-${cleanCode}-${Date.now().toString(36).slice(-3)}`;
      const account: Account = {
        id,
        ownerId,
        code: cleanCode,
        name: cleanName.slice(0, 80),
        type: input.type,
        normalBalance: getNormalBalanceForType(input.type),
        subtype: (input.subtype.trim() || 'General').slice(0, 40),
        isCash: input.type === 'asset' ? input.isCash : false,
        isActive: true,
      };

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'ADD_ACCOUNT',
        'Account',
        id,
        `Added ${account.type} account ${account.code} - ${account.name}.`,
      );

      if (user) {
        const path = `users/${user.uid}/accounts/${id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'accounts', id), {
            ownerId: user.uid,
            code: account.code,
            name: account.name,
            type: account.type,
            normalBalance: account.normalBalance,
            subtype: account.subtype,
            isCash: account.isCash,
            isActive: account.isActive,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          accounts: [...prev.accounts, account].sort((a, b) => a.code.localeCompare(b.code)),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, makeNextAuditLog, commitLocal],
  );

  const toggleAccountActive = useCallback(
    async (accountId: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = current.accounts.find((a) => a.id === accountId);
      if (!target) return;
      const nextActive = !target.isActive;

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        nextActive ? 'SHOW_ACCOUNT' : 'HIDE_ACCOUNT',
        'Account',
        accountId,
        `${nextActive ? 'Turned on' : 'Hid'} account ${target.code} - ${target.name}.`,
      );

      if (user) {
        const path = `users/${user.uid}/accounts/${accountId}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'accounts', accountId), {
            isActive: nextActive,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          accounts: prev.accounts.map((a) => (a.id === accountId ? { ...a, isActive: nextActive } : a)),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, commitLocal],
  );

  const updateAccountName = useCallback(
    async (accountId: string, name: string, subtype?: string): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = current.accounts.find((a) => a.id === accountId);
      if (!target) {
        return { ok: false, error: 'Account not found.' };
      }
      const cleanName = name.trim().slice(0, 80);
      if (!cleanName) {
        return { ok: false, error: 'Account name cannot be empty.' };
      }
      const cleanSubtype = (subtype !== undefined ? subtype.trim() : target.subtype).slice(0, 40) || target.subtype;
      if (cleanName === target.name && cleanSubtype === target.subtype) {
        return { ok: true };
      }

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'RENAME_ACCOUNT',
        'Account',
        accountId,
        `Renamed account ${target.code} from "${target.name}" to "${cleanName}".`,
      );

      if (user) {
        const path = `users/${user.uid}/accounts/${accountId}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'accounts', accountId), {
            name: cleanName,
            subtype: cleanSubtype,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          accounts: prev.accounts.map((a) =>
            a.id === accountId ? { ...a, name: cleanName, subtype: cleanSubtype } : a,
          ),
          budgets: prev.budgets.map((b) =>
            b.accountId === accountId ? { ...b, accountName: cleanName } : b,
          ),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, makeNextAuditLog, commitLocal],
  );

  const upsertBudget = useCallback(
    async (input: {
      period: string;
      accountId: string;
      limitCents: number;
      alertThresholdPct: number;
      costCenterId?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const acc = current.accounts.find((a) => a.id === input.accountId);
      if (!acc) return { ok: false, error: 'Selected account not found.' };
      if (!Number.isInteger(input.limitCents) || input.limitCents < 0) {
        return { ok: false, error: 'Budget limit must be zero or positive.' };
      }

      const cleanCc = (input.costCenterId ?? '').trim();
      const existing = current.budgets.find(
        (b) =>
          b.period === input.period &&
          b.accountId === input.accountId &&
          (b.costCenterId ?? '') === cleanCc,
      );
      const id =
        existing?.id ??
        (cleanCc
          ? `bud-${input.period}-${acc.code}-${toSafeFirestoreId(cleanCc, 'cc')}`
          : `bud-${input.period}-${acc.code}`);
      const nextBudget: Budget = {
        id,
        ownerId,
        period: input.period,
        accountId: acc.id,
        accountCode: acc.code,
        accountName: acc.name,
        limitCents: input.limitCents,
        alertThresholdPct: Math.min(100, Math.max(10, Math.round(input.alertThresholdPct))),
        ...(cleanCc ? { costCenterId: cleanCc } : {}),
      };

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        existing ? 'UPDATE_BUDGET' : 'SET_BUDGET',
        'Budget',
        id,
        `${existing ? 'Updated' : 'Set'} ${input.period} budget for ${acc.code} ${acc.name} to ${formatMoney(input.limitCents, current.baseCurrency)} (warn at ${nextBudget.alertThresholdPct}%).`,
      );

      if (user) {
        const path = `users/${user.uid}/budgets/${id}`;
        try {
          const batch = writeBatch(db);
          if (existing) {
            batch.update(doc(db, 'users', user.uid, 'budgets', id), {
              limitCents: nextBudget.limitCents,
              alertThresholdPct: nextBudget.alertThresholdPct,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(doc(db, 'users', user.uid, 'budgets', id), {
              ownerId: user.uid,
              period: nextBudget.period,
              accountId: nextBudget.accountId,
              accountCode: nextBudget.accountCode,
              accountName: nextBudget.accountName,
              limitCents: nextBudget.limitCents,
              alertThresholdPct: nextBudget.alertThresholdPct,
              ...(cleanCc ? { costCenterId: toSafeFirestoreId(cleanCc, 'cc') } : {}),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          budgets: existing
            ? prev.budgets.map((b) => (b.id === id ? nextBudget : b))
            : [...prev.budgets, nextBudget],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
      return { ok: true };
    },
    [user, ownerId, makeNextAuditLog, commitLocal],
  );

  const deleteBudget = useCallback(
    async (budgetId: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = current.budgets.find((b) => b.id === budgetId);
      if (!target) return;
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'DELETE_BUDGET',
        'Budget',
        budgetId,
        `Removed ${target.period} budget for ${target.accountCode} ${target.accountName}.`,
      );
      if (user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'budgets', budgetId));
          await persistAuditLogFirestore(auditLog);
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/budgets/${budgetId}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          budgets: prev.budgets.filter((b) => b.id !== budgetId),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, persistAuditLogFirestore, commitLocal],
  );

  const copyBudgetsFromPreviousPeriod = useCallback(
    async (targetPeriod: string): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const prevPeriod = shiftPeriod(targetPeriod, -1);
      const prevBudgets = current.budgets.filter((b) => b.period === prevPeriod);
      if (prevBudgets.length === 0) {
        return {
          ok: false,
          error: `No budgets found in ${prevPeriod} to copy.`,
        };
      }

      const existingAccIds = new Set(
        current.budgets.filter((b) => b.period === targetPeriod).map((b) => b.accountId),
      );
      const toCreate: Budget[] = [];
      for (const prevB of prevBudgets) {
        if (existingAccIds.has(prevB.accountId)) continue;
        const acc = current.accounts.find((a) => a.id === prevB.accountId);
        const code = acc?.code ?? prevB.accountCode;
        const name = acc?.name ?? prevB.accountName;
        toCreate.push({
          id: `bud-${targetPeriod}-${code}`,
          ownerId,
          period: targetPeriod,
          accountId: prevB.accountId,
          accountCode: code,
          accountName: name,
          limitCents: prevB.limitCents,
          alertThresholdPct: prevB.alertThresholdPct,
        });
      }

      if (toCreate.length === 0) {
        return {
          ok: false,
          error: `All ${prevPeriod} budgets are already set for ${targetPeriod}.`,
        };
      }

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'COPY_BUDGETS',
        'Budget',
        targetPeriod,
        `Copied ${toCreate.length} budget(s) from ${prevPeriod} to ${targetPeriod}.`,
      );

      if (user) {
        try {
          const writers: Array<(batch: WriteBatch) => void> = toCreate.map((b) => (batch) =>
            batch.set(doc(db, 'users', user.uid, 'budgets', b.id), {
              ownerId: user.uid,
              period: b.period,
              accountId: b.accountId,
              accountCode: b.accountCode,
              accountName: b.accountName,
              limitCents: b.limitCents,
              alertThresholdPct: b.alertThresholdPct,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
          );
          writers.push((batch) =>
            batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
              ownerId: user.uid,
              sequence: auditLog.sequence,
              action: auditLog.action,
              entityType: auditLog.entityType,
              entityId: auditLog.entityId,
              summary: auditLog.summary,
              actorEmail: auditLog.actorEmail,
              previousHash: auditLog.previousHash,
              checksum: auditLog.checksum,
              createdAt: serverTimestamp(),
            }),
          );
          await runChunkedWrites(writers);
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}/budgets`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          budgets: [...prev.budgets, ...toCreate],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return {
        ok: true,
        message: `Copied ${toCreate.length} budget${toCreate.length === 1 ? '' : 's'} from ${prevPeriod}.`,
      };
    },
    [user, ownerId, makeNextAuditLog, commitLocal],
  );

  const addRecurringBill = useCallback(
    async (input: {
      name: string;
      dueDay: number;
      amountCents: number;
      targetAccountId: string;
      paymentAccountId: string;
      notes?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const cleanName = input.name.trim().slice(0, 100);
      if (!cleanName) return { ok: false, error: 'Please enter a bill or schedule name.' };
      if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
        return { ok: false, error: 'Amount must be greater than zero.' };
      }
      const targetAcc = current.accounts.find((a) => a.id === input.targetAccountId);
      const payAcc = current.accounts.find((a) => a.id === input.paymentAccountId);
      if (!targetAcc || !payAcc) {
        return { ok: false, error: 'Please select valid accounts.' };
      }
      if (targetAcc.id === payAcc.id) {
        return { ok: false, error: 'Category and payment accounts must be different.' };
      }

      const id = `rb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const bill: RecurringBill = {
        id,
        ownerId,
        name: cleanName,
        dueDay: Math.min(31, Math.max(1, Math.round(input.dueDay || 1))),
        amountCents: input.amountCents,
        targetAccountId: targetAcc.id,
        paymentAccountId: payAcc.id,
        notes: (input.notes ?? '').trim().slice(0, 200),
        isActive: true,
        lastLoggedPeriod: '',
      };

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'ADD_RECURRING_BILL',
        'RecurringBill',
        id,
        `Added recurring schedule "${cleanName}" (${formatMoney(bill.amountCents, current.baseCurrency)} on day ${bill.dueDay}).`,
      );

      if (user) {
        const path = `users/${user.uid}/recurringBills/${id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'recurringBills', id), {
            ownerId: user.uid,
            name: bill.name,
            dueDay: bill.dueDay,
            amountCents: bill.amountCents,
            targetAccountId: bill.targetAccountId,
            paymentAccountId: bill.paymentAccountId,
            notes: bill.notes,
            isActive: bill.isActive,
            lastLoggedPeriod: bill.lastLoggedPeriod,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          recurringBills: [...(prev.recurringBills ?? []), bill],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, makeNextAuditLog, commitLocal],
  );

  const recordRecurringBill = useCallback(
    async (billId: string, period: string): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const bill = (current.recurringBills ?? []).find((b) => b.id === billId);
      if (!bill) return { ok: false, error: 'Recurring bill not found.' };
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is closed. Pick an open month.` };
      }

      const targetAcc = current.accounts.find((a) => a.id === bill.targetAccountId);
      const payAcc = current.accounts.find((a) => a.id === bill.paymentAccountId);
      if (!targetAcc || !payAcc) {
        return { ok: false, error: 'Accounts for this recurring bill are missing.' };
      }

      const date = getDateForPeriodAndDay(period, bill.dueDay);
      let source: JournalEntry['source'] = 'quick_expense';
      let lines: JournalLine[];

      if (targetAcc.type === 'revenue') {
        source = 'quick_income';
        lines = [
          {
            accountId: payAcc.id,
            accountCode: payAcc.code,
            accountName: payAcc.name,
            debitCents: bill.amountCents,
            creditCents: 0,
            memo: bill.name.slice(0, 120),
          },
          {
            accountId: targetAcc.id,
            accountCode: targetAcc.code,
            accountName: targetAcc.name,
            debitCents: 0,
            creditCents: bill.amountCents,
            memo: bill.name.slice(0, 120),
          },
        ];
      } else {
        source = targetAcc.type === 'liability' ? 'payable_payment' : 'quick_expense';
        lines = [
          {
            accountId: targetAcc.id,
            accountCode: targetAcc.code,
            accountName: targetAcc.name,
            debitCents: bill.amountCents,
            creditCents: 0,
            memo: bill.name.slice(0, 120),
          },
          {
            accountId: payAcc.id,
            accountCode: payAcc.code,
            accountName: payAcc.name,
            debitCents: 0,
            creditCents: bill.amountCents,
            memo: bill.name.slice(0, 120),
          },
        ];
      }

      const jeId = `je-rb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const entryNumber = generateEntryNumber(current.journalEntries, period);
      const entry: JournalEntry = {
        id: jeId,
        ownerId,
        entryNumber,
        date,
        period,
        memo: bill.name.slice(0, 240),
        reference: `BILL-${period}`,
        receiptNote: bill.notes.slice(0, 300),
        source,
        status: 'posted',
        reconciled: false,
        totalCents: bill.amountCents,
        lines,
        createdAt: new Date().toISOString(),
      };

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'RECORD_RECURRING_BILL',
        'RecurringBill',
        bill.id,
        `Recorded "${bill.name}" for ${period} (${formatMoney(bill.amountCents, current.baseCurrency)}).`,
      );

      if (user) {
        const path = `users/${user.uid}/recurringBills/${bill.id}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'recurringBills', bill.id), {
            lastLoggedPeriod: period,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'journalEntries', jeId), {
            ownerId: user.uid,
            entryNumber: entry.entryNumber,
            date: entry.date,
            period: entry.period,
            memo: entry.memo,
            reference: entry.reference,
            receiptNote: entry.receiptNote ?? '',
            source: entry.source,
            status: entry.status,
            reconciled: entry.reconciled,
            totalCents: entry.totalCents,
            lines: entry.lines,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          recurringBills: (prev.recurringBills ?? []).map((b) =>
            b.id === bill.id ? { ...b, lastLoggedPeriod: period } : b,
          ),
          journalEntries: [entry, ...prev.journalEntries],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true, message: `Recorded "${bill.name}" for ${period}.` };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const deleteRecurringBill = useCallback(
    async (billId: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = (current.recurringBills ?? []).find((b) => b.id === billId);
      if (!target) return;
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'DELETE_RECURRING_BILL',
        'RecurringBill',
        billId,
        `Removed recurring schedule "${target.name}".`,
      );
      if (user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'recurringBills', billId));
          await persistAuditLogFirestore(auditLog);
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/recurringBills/${billId}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          recurringBills: (prev.recurringBills ?? []).filter((b) => b.id !== billId),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, persistAuditLogFirestore, commitLocal],
  );

  const runAutoReconcileAction = useCallback(
    async (period: string): Promise<{ matchedCount: number }> => {
      const current = workspaceRef.current;
      const periodItems = current.reconciliationItems.filter((i) => i.period === period);
      const suggestions = runAutoReconciliation(periodItems, current.journalEntries);
      if (suggestions.length === 0) {
        return { matchedCount: 0 };
      }

      const suggestionMap = new Map(suggestions.map((s) => [s.itemId, s]));
      const matchedEntryIds = new Set(suggestions.map((s) => s.matchedEntryId));

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'AUTO_MATCH_BANK',
        'ReconciliationItem',
        period,
        `Matched ${suggestions.length} bank item(s) to your entries for ${period}.`,
      );

      if (user) {
        try {
          const batch = writeBatch(db);
          for (const s of suggestions) {
            batch.update(doc(db, 'users', user.uid, 'reconciliationItems', s.itemId), {
              matchStatus: 'matched',
              matchedEntryId: s.matchedEntryId,
              confidence: s.confidence,
              updatedAt: serverTimestamp(),
            });
            batch.update(doc(db, 'users', user.uid, 'journalEntries', s.matchedEntryId), {
              reconciled: true,
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}/reconciliationItems`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          reconciliationItems: prev.reconciliationItems.map((item) => {
            const s = suggestionMap.get(item.id);
            return s
              ? {
                  ...item,
                  matchStatus: 'matched',
                  matchedEntryId: s.matchedEntryId,
                  confidence: s.confidence,
                }
              : item;
          }),
          journalEntries: prev.journalEntries.map((entry) =>
            matchedEntryIds.has(entry.id) ? { ...entry, reconciled: true } : entry,
          ),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { matchedCount: suggestions.length };
    },
    [user, makeNextAuditLog, commitLocal],
  );

  const createAdjustmentForBankItem = useCallback(
    async (itemId: string, offsetAccountId: string): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const item = current.reconciliationItems.find((i) => i.id === itemId);
      const bankAcc = current.accounts.find((a) => a.id === item?.bankAccountId);
      const offsetAcc = current.accounts.find((a) => a.id === offsetAccountId);

      if (!item || !bankAcc || !offsetAcc) {
        return { ok: false, error: 'Missing bank item or target account.' };
      }
      if (isPeriodClosed(item.period)) {
        return { ok: false, error: `Period ${item.period} is closed.` };
      }

      const entryId = `je-adj-${Date.now().toString(36)}`;
      const entryNumber = generateEntryNumber(current.journalEntries, item.period);

      const lines: JournalLine[] =
        item.direction === 'outflow'
          ? [
              {
                accountId: offsetAcc.id,
                accountCode: offsetAcc.code,
                accountName: offsetAcc.name,
                debitCents: item.amountCents,
                creditCents: 0,
                memo: item.description.slice(0, 120),
              },
              {
                accountId: bankAcc.id,
                accountCode: bankAcc.code,
                accountName: bankAcc.name,
                debitCents: 0,
                creditCents: item.amountCents,
                memo: 'Bank statement adjustment',
              },
            ]
          : [
              {
                accountId: bankAcc.id,
                accountCode: bankAcc.code,
                accountName: bankAcc.name,
                debitCents: item.amountCents,
                creditCents: 0,
                memo: 'Bank statement inflow',
              },
              {
                accountId: offsetAcc.id,
                accountCode: offsetAcc.code,
                accountName: offsetAcc.name,
                debitCents: 0,
                creditCents: item.amountCents,
                memo: item.description.slice(0, 120),
              },
            ];

      const adjEntry: JournalEntry = {
        id: entryId,
        ownerId,
        entryNumber,
        date: item.statementDate,
        period: item.period,
        memo: `Bank Adjustment: ${item.description}`,
        reference: `REC-${item.id}`,
        source: 'reconciliation',
        status: 'posted',
        reconciled: true,
        totalCents: item.amountCents,
        lines,
      };

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'BANK_ADJUSTMENT',
        'JournalEntry',
        entryId,
        `Added bank adjustment ${entryNumber} (${formatMoney(item.amountCents, current.baseCurrency)}) for "${item.description}".`,
      );

      if (user) {
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'journalEntries', entryId), {
            ownerId: user.uid,
            entryNumber: adjEntry.entryNumber,
            date: adjEntry.date,
            period: adjEntry.period,
            memo: adjEntry.memo,
            reference: adjEntry.reference,
            source: adjEntry.source,
            status: adjEntry.status,
            reconciled: adjEntry.reconciled,
            totalCents: adjEntry.totalCents,
            lines: adjEntry.lines,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'users', user.uid, 'reconciliationItems', item.id), {
            matchStatus: 'adjusted',
            matchedEntryId: entryId,
            confidence: 100,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}/journalEntries/${entryId}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          journalEntries: [adjEntry, ...prev.journalEntries],
          reconciliationItems: prev.reconciliationItems.map((i) =>
            i.id === item.id
              ? { ...i, matchStatus: 'adjusted', matchedEntryId: entryId, confidence: 100 }
              : i,
          ),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const importBankCsvLines = useCallback(
    async (csvText: string, bankAccountId: string): Promise<StoreActionResult & { count?: number }> => {
      const current = workspaceRef.current;
      const lines = csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) {
        return { ok: false, error: 'Paste at least one CSV line (YYYY-MM-DD,Description,Amount).' };
      }

      const parsedItems: ReconciliationItem[] = [];
      for (const rawLine of lines) {
        const parts = rawLine.split(',').map((p) => p.trim());
        if (parts.length < 3) continue;
        const [date, desc, amtRaw] = parts;
        if (date.toLowerCase() === 'date') continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const amtNum = Number.parseFloat(amtRaw.replace(/[^0-9.-]/g, ''));
        if (!Number.isFinite(amtNum) || amtNum === 0) continue;

        parsedItems.push({
          id: `rec-${Date.now().toString(36)}-${parsedItems.length + 1}`,
          ownerId,
          period: date.slice(0, 7),
          bankAccountId,
          statementDate: date,
          description: desc.slice(0, 160),
          amountCents: Math.abs(Math.round(amtNum * 100)),
          direction: amtNum >= 0 ? 'inflow' : 'outflow',
          matchStatus: 'unmatched',
          matchedEntryId: '',
          confidence: 0,
        });
      }

      if (parsedItems.length === 0) {
        return {
          ok: false,
          error: 'No valid rows found. Use this format: 2026-12-09,MERALCO ELECTRIC BILL,-2450.00',
        };
      }

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'IMPORT_BANK_CSV',
        'ReconciliationItem',
        bankAccountId,
        `Imported ${parsedItems.length} bank line(s).`,
      );

      if (user) {
        try {
          const batch = writeBatch(db);
          for (const item of parsedItems) {
            batch.set(doc(db, 'users', user.uid, 'reconciliationItems', item.id), {
              ownerId: user.uid,
              period: item.period,
              bankAccountId: item.bankAccountId,
              statementDate: item.statementDate,
              description: item.description,
              amountCents: item.amountCents,
              direction: item.direction,
              matchStatus: item.matchStatus,
              matchedEntryId: item.matchedEntryId,
              confidence: item.confidence,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `users/${user.uid}/reconciliationItems`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          reconciliationItems: [...parsedItems, ...prev.reconciliationItems],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true, count: parsedItems.length };
    },
    [user, ownerId, makeNextAuditLog, commitLocal],
  );

  const closeAccountingPeriod = useCallback(
    async (period: string): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed.` };
      }
      const hasDrafts = current.journalEntries.some((e) => e.period === period && e.status === 'draft');
      if (hasDrafts) {
        return {
          ok: false,
          error: `Please post or remove all draft entries in ${period} before closing the month.`,
        };
      }
      const retainedAcc =
        current.accounts.find((a) => a.code === '3020') ??
        current.accounts.find((a) => a.type === 'equity');
      if (!retainedAcc) {
        return { ok: false, error: 'No Saved Earnings account found.' };
      }

      const entryNumber = generateEntryNumber(current.journalEntries, period);
      const { entry, netIncomeCents } = buildClosingEntry(
        current.accounts,
        current.journalEntries,
        period,
        retainedAcc.id,
        entryNumber,
        ownerId,
      );

      if (!entry) {
        return { ok: false, error: `Nothing to close in ${period} yet. Add some income or expenses first.` };
      }

      const closedRecord: ClosedPeriod = {
        id: period,
        ownerId,
        period,
        closingEntryId: entry.id,
        netIncomeCents,
        closedAt: new Date().toISOString(),
      };

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'CLOSE_MONTH',
        'ClosedPeriod',
        period,
        `Closed ${period}; moved ${formatMoney(netIncomeCents, current.baseCurrency)} to ${retainedAcc.name} (${entry.entryNumber}).`,
      );

      if (user) {
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'journalEntries', entry.id), {
            ownerId: user.uid,
            entryNumber: entry.entryNumber,
            date: entry.date,
            period: entry.period,
            memo: entry.memo,
            reference: entry.reference,
            source: entry.source,
            status: entry.status,
            reconciled: entry.reconciled,
            totalCents: entry.totalCents,
            lines: entry.lines,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'closedPeriods', period), {
            ownerId: user.uid,
            period,
            closingEntryId: entry.id,
            netIncomeCents,
            closedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `users/${user.uid}/closedPeriods/${period}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          journalEntries: [entry, ...prev.journalEntries],
          closedPeriods: [closedRecord, ...prev.closedPeriods],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const recordReportExport = useCallback(
    async (reportName: string, format: string, period: string) => {
      const current = workspaceRef.current;
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'DOWNLOAD_REPORT',
        'Report',
        `${reportName}-${period}`,
        `Downloaded ${reportName} (${format}) for ${period}.`,
      );
      if (user) {
        await persistAuditLogFirestore(auditLog);
      } else {
        commitLocal((prev) => ({
          ...prev,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, persistAuditLogFirestore, commitLocal],
  );

  const setCurrency = useCallback(
    async (currency: CurrencyCode) => {
      const current = workspaceRef.current;
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'CHANGE_CURRENCY',
        'UserWorkspace',
        ownerId,
        `Changed currency to ${currency}.`,
      );
      if (user) {
        try {
          await updateDoc(doc(db, 'users', user.uid), {
            baseCurrency: currency,
            updatedAt: serverTimestamp(),
          });
          await persistAuditLogFirestore(auditLog);
          setWorkspace((prev) => ({ ...prev, baseCurrency: currency }));
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          baseCurrency: currency,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, ownerId, makeNextAuditLog, persistAuditLogFirestore, commitLocal],
  );

  const addFixedAsset = useCallback(
    async (input: {
      name: string;
      category: string;
      purchaseDate: string;
      costCents: number;
      usefulLifeMonths: number;
      salvageValueCents: number;
      notes: string;
      alsoPostEntry?: boolean;
      fundingAccountId?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const cleanName = input.name.trim().slice(0, 100);
      const cleanCategory = (input.category.trim() || 'Equipment').slice(0, 48);
      if (!cleanName) {
        return { ok: false, error: 'Please enter the asset name.' };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.purchaseDate)) {
        return { ok: false, error: 'Please pick a valid purchase date (YYYY-MM-DD).' };
      }
      if (!Number.isInteger(input.costCents) || input.costCents <= 0) {
        return { ok: false, error: 'Purchase cost must be greater than zero.' };
      }
      const usefulLife = Math.min(600, Math.max(1, Math.round(input.usefulLifeMonths || 36)));
      const salvage = Math.min(input.costCents, Math.max(0, Math.round(input.salvageValueCents || 0)));

      const id = `fa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const asset: FixedAsset = {
        id,
        ownerId,
        name: cleanName,
        category: cleanCategory,
        purchaseDate: input.purchaseDate,
        costCents: input.costCents,
        usefulLifeMonths: usefulLife,
        salvageValueCents: salvage,
        accumulatedDepCents: 0,
        status: 'active',
        notes: input.notes.trim().slice(0, 200),
      };

      const fixedAssetAcc =
        current.accounts.find((a) => a.code === '1500') ??
        current.accounts.find((a) => a.type === 'asset' && !a.isCash);
      const fundingAcc = current.accounts.find((a) => a.id === input.fundingAccountId);
      const period = input.purchaseDate.slice(0, 7);

      if (input.alsoPostEntry && isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Uncheck book entry or pick an open date.` };
      }

      const journalEntry: JournalEntry | null =
        input.alsoPostEntry && fixedAssetAcc && fundingAcc
          ? {
              id: `je-fa-${Date.now().toString(36)}`,
              ownerId,
              entryNumber: generateEntryNumber(current.journalEntries, period),
              date: input.purchaseDate,
              period,
              memo: `Fixed Asset: ${cleanName}`,
              reference: id.toUpperCase(),
              source: 'asset_purchase',
              status: 'posted',
              reconciled: false,
              totalCents: input.costCents,
              lines: [
                {
                  accountId: fixedAssetAcc.id,
                  accountCode: fixedAssetAcc.code,
                  accountName: fixedAssetAcc.name,
                  debitCents: input.costCents,
                  creditCents: 0,
                  memo: cleanName.slice(0, 120),
                },
                {
                  accountId: fundingAcc.id,
                  accountCode: fundingAcc.code,
                  accountName: fundingAcc.name,
                  debitCents: 0,
                  creditCents: input.costCents,
                  memo: `Paid via ${fundingAcc.name}`.slice(0, 120),
                },
              ],
            }
          : null;

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'ADD_FIXED_ASSET',
        'FixedAsset',
        id,
        `Added fixed asset "${cleanName}" (${formatMoney(input.costCents, current.baseCurrency)}).`,
      );

      if (user) {
        const path = `users/${user.uid}/fixedAssets/${id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'fixedAssets', id), {
            ownerId: user.uid,
            name: asset.name,
            category: asset.category,
            purchaseDate: asset.purchaseDate,
            costCents: asset.costCents,
            usefulLifeMonths: asset.usefulLifeMonths,
            salvageValueCents: asset.salvageValueCents,
            accumulatedDepCents: asset.accumulatedDepCents,
            status: asset.status,
            notes: asset.notes,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (journalEntry) {
            batch.set(doc(db, 'users', user.uid, 'journalEntries', journalEntry.id), {
              ownerId: user.uid,
              entryNumber: journalEntry.entryNumber,
              date: journalEntry.date,
              period: journalEntry.period,
              memo: journalEntry.memo,
              reference: journalEntry.reference,
              source: journalEntry.source,
              status: journalEntry.status,
              reconciled: journalEntry.reconciled,
              totalCents: journalEntry.totalCents,
              lines: journalEntry.lines,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          fixedAssets: [asset, ...prev.fixedAssets],
          journalEntries: journalEntry ? [journalEntry, ...prev.journalEntries] : prev.journalEntries,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const updateFixedAsset = useCallback(
    async (
      assetId: string,
      patch: { accumulatedDepCents?: number; status?: FixedAssetStatus; notes?: string },
    ): Promise<void> => {
      const current = workspaceRef.current;
      const target = current.fixedAssets.find((a) => a.id === assetId);
      if (!target) return;

      const nextDep =
        patch.accumulatedDepCents !== undefined
          ? Math.min(target.costCents, Math.max(0, Math.round(patch.accumulatedDepCents)))
          : target.accumulatedDepCents;
      const nextStatus = patch.status ?? target.status;
      const nextNotes = (patch.notes !== undefined ? patch.notes : target.notes).slice(0, 200);

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'UPDATE_FIXED_ASSET',
        'FixedAsset',
        assetId,
        `Updated fixed asset "${target.name}" (status: ${nextStatus}, depreciation: ${formatMoney(nextDep, current.baseCurrency)}).`,
      );

      if (user) {
        const path = `users/${user.uid}/fixedAssets/${assetId}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'fixedAssets', assetId), {
            accumulatedDepCents: nextDep,
            status: nextStatus,
            notes: nextNotes,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          fixedAssets: prev.fixedAssets.map((a) =>
            a.id === assetId
              ? { ...a, accumulatedDepCents: nextDep, status: nextStatus, notes: nextNotes }
              : a,
          ),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, commitLocal],
  );

  const deleteFixedAsset = useCallback(
    async (assetId: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = current.fixedAssets.find((a) => a.id === assetId);
      if (!target) return;

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'DELETE_FIXED_ASSET',
        'FixedAsset',
        assetId,
        `Removed fixed asset "${target.name}".`,
      );

      if (user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'fixedAssets', assetId));
          await persistAuditLogFirestore(auditLog);
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/fixedAssets/${assetId}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          fixedAssets: prev.fixedAssets.filter((a) => a.id !== assetId),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, persistAuditLogFirestore, commitLocal],
  );

  const addInventoryItem = useCallback(
    async (input: {
      sku: string;
      name: string;
      unit: string;
      quantity: number;
      reorderLevel: number;
      unitCostCents: number;
      countedDate: string;
      alsoPostEntry?: boolean;
      fundingAccountId?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const cleanName = input.name.trim().slice(0, 100);
      const cleanUnit = (input.unit.trim() || 'pcs').slice(0, 24);
      const cleanSku = input.sku.trim().slice(0, 32);
      if (!cleanName) {
        return { ok: false, error: 'Please enter the item name.' };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.countedDate)) {
        return { ok: false, error: 'Please pick a valid count date (YYYY-MM-DD).' };
      }
      const qty = Math.max(0, Number(input.quantity) || 0);
      const reorder = Math.max(0, Number(input.reorderLevel) || 0);
      const unitCost = Math.max(0, Math.round(input.unitCostCents || 0));

      const id = `inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const item: InventoryItem = {
        id,
        ownerId,
        sku: cleanSku,
        name: cleanName,
        unit: cleanUnit,
        quantity: qty,
        reorderLevel: reorder,
        unitCostCents: unitCost,
        lastCountedDate: input.countedDate,
      };

      const totalValueCents = Math.round(qty * unitCost);
      const inventoryAcc =
        current.accounts.find((a) => a.code === '1300') ??
        current.accounts.find((a) => a.type === 'asset' && !a.isCash);
      const fundingAcc = current.accounts.find((a) => a.id === input.fundingAccountId);
      const period = input.countedDate.slice(0, 7);

      if (input.alsoPostEntry && totalValueCents > 0 && isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Uncheck book entry or pick an open date.` };
      }

      const journalEntry: JournalEntry | null =
        input.alsoPostEntry && totalValueCents > 0 && inventoryAcc && fundingAcc
          ? {
              id: `je-inv-${Date.now().toString(36)}`,
              ownerId,
              entryNumber: generateEntryNumber(current.journalEntries, period),
              date: input.countedDate,
              period,
              memo: `Inventory Added: ${cleanName} (${qty} ${cleanUnit})`,
              reference: cleanSku || id.toUpperCase(),
              source: 'inventory_adjust',
              status: 'posted',
              reconciled: false,
              totalCents: totalValueCents,
              lines: [
                {
                  accountId: inventoryAcc.id,
                  accountCode: inventoryAcc.code,
                  accountName: inventoryAcc.name,
                  debitCents: totalValueCents,
                  creditCents: 0,
                  memo: `${qty} ${cleanUnit} @ ${formatMoney(unitCost, current.baseCurrency)}`.slice(0, 120),
                },
                {
                  accountId: fundingAcc.id,
                  accountCode: fundingAcc.code,
                  accountName: fundingAcc.name,
                  debitCents: 0,
                  creditCents: totalValueCents,
                  memo: `Paid / funded via ${fundingAcc.name}`.slice(0, 120),
                },
              ],
            }
          : null;

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'ADD_INVENTORY_ITEM',
        'InventoryItem',
        id,
        `Added inventory "${cleanName}" (${qty} ${cleanUnit} @ ${formatMoney(unitCost, current.baseCurrency)}).`,
      );

      if (user) {
        const path = `users/${user.uid}/inventoryItems/${id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'inventoryItems', id), {
            ownerId: user.uid,
            sku: item.sku,
            name: item.name,
            unit: item.unit,
            quantity: item.quantity,
            reorderLevel: item.reorderLevel,
            unitCostCents: item.unitCostCents,
            lastCountedDate: item.lastCountedDate,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (journalEntry) {
            batch.set(doc(db, 'users', user.uid, 'journalEntries', journalEntry.id), {
              ownerId: user.uid,
              entryNumber: journalEntry.entryNumber,
              date: journalEntry.date,
              period: journalEntry.period,
              memo: journalEntry.memo,
              reference: journalEntry.reference,
              source: journalEntry.source,
              status: journalEntry.status,
              reconciled: journalEntry.reconciled,
              totalCents: journalEntry.totalCents,
              lines: journalEntry.lines,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          inventoryItems: [...prev.inventoryItems, item].sort((a, b) => a.name.localeCompare(b.name)),
          journalEntries: journalEntry ? [journalEntry, ...prev.journalEntries] : prev.journalEntries,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const updateInventoryCount = useCallback(
    async (
      itemId: string,
      newQuantity: number,
      countedDate: string,
      reason = 'Physical count',
    ): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = current.inventoryItems.find((i) => i.id === itemId);
      if (!target) return { ok: false, error: 'Inventory item not found.' };
      const qty = Math.max(0, Math.round(newQuantity * 100) / 100);
      const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(countedDate)
        ? countedDate
        : target.lastCountedDate;

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'UPDATE_STOCK_COUNT',
        'InventoryItem',
        itemId,
        `Updated count for "${target.name}" from ${target.quantity} to ${qty} ${target.unit} (${reason}).`,
      );

      if (user) {
        const path = `users/${user.uid}/inventoryItems/${itemId}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'inventoryItems', itemId), {
            quantity: qty,
            lastCountedDate: cleanDate,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          inventoryItems: prev.inventoryItems.map((i) =>
            i.id === itemId ? { ...i, quantity: qty, lastCountedDate: cleanDate } : i,
          ),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
      return { ok: true };
    },
    [user, makeNextAuditLog, commitLocal],
  );

  const deleteInventoryItem = useCallback(
    async (itemId: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = current.inventoryItems.find((i) => i.id === itemId);
      if (!target) return;

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'DELETE_INVENTORY_ITEM',
        'InventoryItem',
        itemId,
        `Removed inventory item "${target.name}".`,
      );

      if (user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'inventoryItems', itemId));
          await persistAuditLogFirestore(auditLog);
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/inventoryItems/${itemId}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          inventoryItems: prev.inventoryItems.filter((i) => i.id !== itemId),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, persistAuditLogFirestore, commitLocal],
  );

  const syncInventoryToLedger = useCallback(
    async (date: string, offsetAccountId: string, diffCents: number): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      if (diffCents === 0) return { ok: true };
      const period = date.slice(0, 7);
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed.` };
      }
      const inventoryAcc = current.accounts.find((a) => a.code === '1300');
      const offsetAcc = current.accounts.find((a) => a.id === offsetAccountId);
      if (!inventoryAcc || !offsetAcc) {
        return { ok: false, error: 'Inventory or offset account not found.' };
      }

      const absCents = Math.abs(diffCents);
      const isIncrease = diffCents > 0;
      const lines: JournalLine[] = isIncrease
        ? [
            {
              accountId: inventoryAcc.id,
              accountCode: inventoryAcc.code,
              accountName: inventoryAcc.name,
              debitCents: absCents,
              creditCents: 0,
              memo: 'Inventory count adjustment up',
            },
            {
              accountId: offsetAcc.id,
              accountCode: offsetAcc.code,
              accountName: offsetAcc.name,
              debitCents: 0,
              creditCents: absCents,
              memo: 'Stock count adjustment',
            },
          ]
        : [
            {
              accountId: offsetAcc.id,
              accountCode: offsetAcc.code,
              accountName: offsetAcc.name,
              debitCents: absCents,
              creditCents: 0,
              memo: 'Items sold / used per stock count',
            },
            {
              accountId: inventoryAcc.id,
              accountCode: inventoryAcc.code,
              accountName: inventoryAcc.name,
              debitCents: 0,
              creditCents: absCents,
              memo: 'Inventory count adjustment down',
            },
          ];

      return createJournalEntry({
        date,
        memo: `Stock Count Sync (${isIncrease ? 'Increase' : 'Sold / Used'})`,
        reference: `INV-${period}`,
        source: 'inventory_adjust',
        status: 'posted',
        lines,
      });
    },
    [isPeriodClosed, createJournalEntry],
  );

  const sellOrUseInventoryItem = useCallback(
    async (input: {
      itemId: string;
      mode: 'sell' | 'use';
      quantity: number;
      date: string;
      saleTotalCents?: number;
      depositAccountId?: string;
      incomeAccountId?: string;
      expenseAccountId?: string;
      note?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = current.inventoryItems.find((i) => i.id === input.itemId);
      if (!target) return { ok: false, error: 'Inventory item not found.' };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        return { ok: false, error: 'Please choose a valid date (YYYY-MM-DD).' };
      }
      const period = input.date.slice(0, 7);
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Pick an open date.` };
      }

      const qty = Math.round((Number(input.quantity) || 0) * 100) / 100;
      if (qty <= 0) {
        return { ok: false, error: 'Quantity must be greater than zero.' };
      }
      if (qty > target.quantity) {
        return {
          ok: false,
          error: `Only ${target.quantity} ${target.unit} available on hand.`,
        };
      }

      const remainingQty = Math.max(0, Math.round((target.quantity - qty) * 100) / 100);
      const costRemovedCents = Math.round(qty * target.unitCostCents);
      const inventoryAcc =
        current.accounts.find((a) => a.code === '1300') ??
        current.accounts.find((a) => a.type === 'asset' && !a.isCash);
      const defaultExpenseAcc =
        current.accounts.find((a) => a.id === input.expenseAccountId) ??
        current.accounts.find((a) => a.code === '5070') ??
        current.accounts.find((a) => a.type === 'expense');

      let lines: JournalLine[] = [];
      let memo = '';

      if (input.mode === 'sell') {
        const saleTotalCents = Math.round(input.saleTotalCents ?? 0);
        if (!Number.isInteger(saleTotalCents) || saleTotalCents <= 0) {
          return { ok: false, error: 'Sale price must be greater than zero.' };
        }
        const depositAcc =
          current.accounts.find((a) => a.id === input.depositAccountId) ??
          current.accounts.find((a) => a.isCash);
        const incomeAcc =
          current.accounts.find((a) => a.id === input.incomeAccountId) ??
          current.accounts.find((a) => a.code === '4020') ??
          current.accounts.find((a) => a.type === 'revenue');

        if (!depositAcc || !incomeAcc || !inventoryAcc || !defaultExpenseAcc) {
          return { ok: false, error: 'Required cash, income, inventory, or cost account is missing.' };
        }

        lines = buildInventorySaleLines({
          itemName: target.name,
          unit: target.unit,
          quantitySold: qty,
          saleTotalCents,
          costRemovedCents,
          depositAcc,
          incomeAcc,
          inventoryAcc,
          cogsAcc: defaultExpenseAcc,
        });
        const cleanNote = input.note?.trim();
        memo = (
          cleanNote
            ? `Sold Stock: ${target.name} (${qty} ${target.unit}) — ${cleanNote}`
            : `Sold Stock: ${target.name} (${qty} ${target.unit})`
        ).slice(0, 240);
      } else {
        if (costRemovedCents > 0 && (!inventoryAcc || !defaultExpenseAcc)) {
          return { ok: false, error: 'Inventory (1300) or expense account is missing.' };
        }
        if (costRemovedCents > 0 && inventoryAcc && defaultExpenseAcc) {
          lines = buildInventoryUseLines({
            itemName: target.name,
            unit: target.unit,
            quantityUsed: qty,
            costUsedCents: costRemovedCents,
            inventoryAcc,
            expenseAcc: defaultExpenseAcc,
            note: input.note,
          });
        }
        const cleanNote = input.note?.trim();
        memo = (
          cleanNote
            ? `Used Stock: ${target.name} (${qty} ${target.unit}) — ${cleanNote}`
            : `Used Stock: ${target.name} (${qty} ${target.unit})`
        ).slice(0, 240);
      }

      let journalEntry: JournalEntry | null = null;
      if (lines.length >= 2) {
        const check = validateJournalEntryLines(lines, current.accounts, current.baseCurrency);
        if (!check.valid) {
          return { ok: false, error: check.error ?? 'Could not build balanced entry.' };
        }
        journalEntry = {
          id: `je-inv-${Date.now().toString(36)}`,
          ownerId,
          entryNumber: generateEntryNumber(current.journalEntries, period),
          date: input.date,
          period,
          memo,
          reference: (target.sku || target.id).slice(0, 64).toUpperCase(),
          source: 'inventory_adjust',
          status: 'posted',
          reconciled: false,
          totalCents: check.totalDebitCents,
          lines,
        };
      }

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        input.mode === 'sell' ? 'SELL_INVENTORY' : 'USE_INVENTORY',
        'InventoryItem',
        target.id,
        memo.slice(0, 280),
      );

      if (user) {
        const path = `users/${user.uid}/inventoryItems/${target.id}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'inventoryItems', target.id), {
            quantity: remainingQty,
            lastCountedDate: input.date,
            updatedAt: serverTimestamp(),
          });
          if (journalEntry) {
            batch.set(doc(db, 'users', user.uid, 'journalEntries', journalEntry.id), {
              ownerId: user.uid,
              entryNumber: journalEntry.entryNumber,
              date: journalEntry.date,
              period: journalEntry.period,
              memo: journalEntry.memo,
              reference: journalEntry.reference,
              source: journalEntry.source,
              status: journalEntry.status,
              reconciled: journalEntry.reconciled,
              totalCents: journalEntry.totalCents,
              lines: journalEntry.lines,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          inventoryItems: prev.inventoryItems.map((i) =>
            i.id === target.id
              ? { ...i, quantity: remainingQty, lastCountedDate: input.date }
              : i,
          ),
          journalEntries: journalEntry ? [journalEntry, ...prev.journalEntries] : prev.journalEntries,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const sellOrDisposeFixedAsset = useCallback(
    async (input: {
      assetId: string;
      date: string;
      salePriceCents: number;
      depositAccountId?: string;
      gainAccountId?: string;
      lossAccountId?: string;
      note?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = current.fixedAssets.find((a) => a.id === input.assetId);
      if (!target) return { ok: false, error: 'Fixed asset not found.' };
      if (target.status !== 'active') {
        return { ok: false, error: 'This asset is already marked Sold / Disposed.' };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        return { ok: false, error: 'Please choose a valid date (YYYY-MM-DD).' };
      }
      const period = input.date.slice(0, 7);
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Pick an open date.` };
      }

      const salePriceCents = Math.max(0, Math.round(input.salePriceCents || 0));
      const fixedAssetAcc =
        current.accounts.find((a) => a.code === '1500') ??
        current.accounts.find((a) => a.type === 'asset' && !a.isCash && a.code !== '1300');
      const depositAcc =
        salePriceCents > 0
          ? current.accounts.find((a) => a.id === input.depositAccountId) ??
            current.accounts.find((a) => a.isCash)
          : undefined;
      const gainAcc =
        current.accounts.find((a) => a.id === input.gainAccountId) ??
        current.accounts.find((a) => a.code === '4020') ??
        current.accounts.find((a) => a.type === 'revenue');
      const lossAcc =
        current.accounts.find((a) => a.id === input.lossAccountId) ??
        current.accounts.find((a) => a.code === '5060') ??
        current.accounts.find((a) => a.type === 'expense');

      const carryingValueCents = Math.max(0, target.costCents - target.accumulatedDepCents);

      if (!fixedAssetAcc) {
        return { ok: false, error: 'Account 1500 (Fixed Assets) is missing.' };
      }
      if (salePriceCents > 0 && !depositAcc) {
        return { ok: false, error: 'Please select where the sale money was received.' };
      }
      if (salePriceCents > carryingValueCents && !gainAcc) {
        return { ok: false, error: 'Please select an income account for the profit.' };
      }
      if (salePriceCents < carryingValueCents && !lossAcc) {
        return { ok: false, error: 'Please select an expense account for the loss / write-off.' };
      }

      const lines = buildFixedAssetSaleLines({
        assetName: target.name,
        costCents: target.costCents,
        accumulatedDepCents: target.accumulatedDepCents,
        salePriceCents,
        fixedAssetAcc,
        depositAcc,
        gainAcc,
        lossAcc,
      });

      let journalEntry: JournalEntry | null = null;
      if (lines.length >= 2) {
        const check = validateJournalEntryLines(lines, current.accounts, current.baseCurrency);
        if (!check.valid) {
          return { ok: false, error: check.error ?? 'Could not build balanced entry.' };
        }
        const actionLabel = salePriceCents > 0 ? 'Sold Fixed Asset' : 'Disposed Fixed Asset';
        const cleanNote = input.note?.trim();
        const memo = (
          cleanNote
            ? `${actionLabel}: ${target.name} (${formatMoney(salePriceCents, current.baseCurrency)}) — ${cleanNote}`
            : `${actionLabel}: ${target.name} (${formatMoney(salePriceCents, current.baseCurrency)})`
        ).slice(0, 240);
        journalEntry = {
          id: `je-fa-sale-${Date.now().toString(36)}`,
          ownerId,
          entryNumber: generateEntryNumber(current.journalEntries, period),
          date: input.date,
          period,
          memo,
          reference: target.id.slice(0, 64).toUpperCase(),
          source: 'asset_purchase',
          status: 'posted',
          reconciled: false,
          totalCents: check.totalDebitCents,
          lines,
        };
      }

      const cleanNote = input.note?.trim();
      const disposalNote =
        salePriceCents > 0
          ? `Sold ${input.date} for ${formatMoney(salePriceCents, current.baseCurrency)}`
          : `Disposed ${input.date}`;
      const nextNotes = [target.notes, disposalNote, cleanNote].filter(Boolean).join(' · ').slice(0, 200);

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        salePriceCents > 0 ? 'SELL_FIXED_ASSET' : 'DISPOSE_FIXED_ASSET',
        'FixedAsset',
        target.id,
        (journalEntry?.memo ?? `${disposalNote}: ${target.name}`).slice(0, 280),
      );

      if (user) {
        const path = `users/${user.uid}/fixedAssets/${target.id}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'fixedAssets', target.id), {
            status: 'disposed',
            notes: nextNotes,
            updatedAt: serverTimestamp(),
          });
          if (journalEntry) {
            batch.set(doc(db, 'users', user.uid, 'journalEntries', journalEntry.id), {
              ownerId: user.uid,
              entryNumber: journalEntry.entryNumber,
              date: journalEntry.date,
              period: journalEntry.period,
              memo: journalEntry.memo,
              reference: journalEntry.reference,
              receiptNote: '',
              source: journalEntry.source,
              status: journalEntry.status,
              reconciled: journalEntry.reconciled,
              totalCents: journalEntry.totalCents,
              lines: journalEntry.lines,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          fixedAssets: prev.fixedAssets.map((a) =>
            a.id === target.id ? { ...a, status: 'disposed', notes: nextNotes } : a,
          ),
          journalEntries: journalEntry ? [journalEntry, ...prev.journalEntries] : prev.journalEntries,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const postMonthlyDepreciation = useCallback(
    async (input: { date: string; assetIds?: string[] }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        return { ok: false, error: 'Please pick a valid date (YYYY-MM-DD).' };
      }
      const period = input.date.slice(0, 7);
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Pick an open month.` };
      }

      const { items, totalChargeCents } = computeMonthlyDepreciationBatch(
        current.fixedAssets,
        input.assetIds,
      );
      if (items.length === 0 || totalChargeCents <= 0) {
        return {
          ok: false,
          error: 'No active fixed assets have remaining depreciation to post.',
        };
      }

      const depExpenseAcc =
        current.accounts.find((a) => a.code === '5080') ??
        current.accounts.find((a) => a.type === 'expense');
      const fixedAssetAcc =
        current.accounts.find((a) => a.code === '1500') ??
        current.accounts.find((a) => a.type === 'asset' && !a.isCash && a.code !== '1300');

      if (!depExpenseAcc || !fixedAssetAcc) {
        return { ok: false, error: 'Depreciation expense or Fixed Assets (1500) account missing.' };
      }

      const assetNames = items.map((i) => i.assetName).join(', ');
      const memo = `Monthly Depreciation (${items.length} asset${items.length === 1 ? '' : 's'}): ${assetNames}`.slice(
        0,
        240,
      );
      const lines: JournalLine[] = [
        {
          accountId: depExpenseAcc.id,
          accountCode: depExpenseAcc.code,
          accountName: depExpenseAcc.name,
          debitCents: totalChargeCents,
          creditCents: 0,
          memo: `Monthly depreciation (${period})`.slice(0, 120),
        },
        {
          accountId: fixedAssetAcc.id,
          accountCode: fixedAssetAcc.code,
          accountName: fixedAssetAcc.name,
          debitCents: 0,
          creditCents: totalChargeCents,
          memo: `Accumulated wear (${period})`.slice(0, 120),
        },
      ];

      const jeId = `je-dep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const entryNumber = generateEntryNumber(current.journalEntries, period);
      const journalEntry: JournalEntry = {
        id: jeId,
        ownerId,
        entryNumber,
        date: input.date,
        period,
        memo,
        reference: `DEP-${period}`,
        receiptNote: '',
        source: 'depreciation',
        status: 'posted',
        reconciled: false,
        totalCents: totalChargeCents,
        lines,
        createdAt: new Date().toISOString(),
      };

      const itemMap = new Map(items.map((i) => [i.assetId, i.nextAccumulatedDepCents]));
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'POST_DEPRECIATION',
        'FixedAsset',
        period,
        `Posted ${formatMoney(totalChargeCents, current.baseCurrency)} monthly depreciation for ${items.length} asset(s).`,
      );

      if (user) {
        try {
          const writers: Array<(batch: WriteBatch) => void> = items.map((item) => (batch) =>
            batch.update(doc(db, 'users', user.uid, 'fixedAssets', item.assetId), {
              accumulatedDepCents: item.nextAccumulatedDepCents,
              updatedAt: serverTimestamp(),
            }),
          );
          writers.push((batch) =>
            batch.set(doc(db, 'users', user.uid, 'journalEntries', jeId), {
              ownerId: user.uid,
              entryNumber: journalEntry.entryNumber,
              date: journalEntry.date,
              period: journalEntry.period,
              memo: journalEntry.memo,
              reference: journalEntry.reference,
              receiptNote: '',
              source: journalEntry.source,
              status: journalEntry.status,
              reconciled: journalEntry.reconciled,
              totalCents: journalEntry.totalCents,
              lines: journalEntry.lines,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
          );
          writers.push((batch) =>
            batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
              ownerId: user.uid,
              sequence: auditLog.sequence,
              action: auditLog.action,
              entityType: auditLog.entityType,
              entityId: auditLog.entityId,
              summary: auditLog.summary,
              actorEmail: auditLog.actorEmail,
              previousHash: auditLog.previousHash,
              checksum: auditLog.checksum,
              createdAt: serverTimestamp(),
            }),
          );
          await runChunkedWrites(writers);
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}/fixedAssets`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          fixedAssets: prev.fixedAssets.map((a) =>
            itemMap.has(a.id)
              ? { ...a, accumulatedDepCents: itemMap.get(a.id)! }
              : a,
          ),
          journalEntries: [journalEntry, ...prev.journalEntries],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return {
        ok: true,
        message: `Posted ${formatMoney(totalChargeCents, current.baseCurrency)} depreciation for ${items.length} asset${items.length === 1 ? '' : 's'}.`,
      };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const syncLocalDataToCloud = useCallback(
    async (mode: 'merge' | 'discard'): Promise<StoreActionResult> => {
      if (!user) return { ok: false, error: 'Please sign in with Google first.' };
      if (mode === 'discard') {
        saveLocalWorkspace(createFreshWorkspace());
        setPendingLocalSummary(EMPTY_LOCAL_SUMMARY);
        return { ok: true };
      }

      setSyncingLocal(true);
      setCloudError(null);
      try {
        const localSnapshot = loadLocalWorkspace();
        await uploadLocalWorkspaceToFirestore(user.uid, localSnapshot, {
          isNewWorkspace: false,
          existingAccounts: workspaceRef.current.accounts,
          existingAuditLogs: workspaceRef.current.auditLogs,
          actorEmail: user.email || 'user@ledgerterminal.app',
        });
        return { ok: true };
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : 'Failed to upload local data to your online account.';
        setCloudError(msg);
        return { ok: false, error: msg };
      } finally {
        setSyncingLocal(false);
      }
    },
    [user, uploadLocalWorkspaceToFirestore],
  );

  const loginWithGoogle = useCallback(async () => {
    setAuthError(null);
    setCloudError(null);
    try {
      await signInWithGoogle();
    } catch (error) {
      setAuthError(formatAuthErrorMessage(error));
    }
  }, []);

  const logout = useCallback(async () => {
    setAuthError(null);
    setCloudError(null);
    await signOutUser();
  }, []);

  const clearAllData = useCallback(async (): Promise<StoreActionResult> => {
    const freshLocal = createFreshWorkspace();
    saveLocalWorkspace(freshLocal);
    setPendingLocalSummary(EMPTY_LOCAL_SUMMARY);

    if (!user) {
      setWorkspace(freshLocal);
      return { ok: true };
    }

    setClearingData(true);
    setCloudError(null);
    try {
      const subcollections = [
        'journalEntries',
        'budgets',
        'recurringBills',
        'receivables',
        'installmentPlans',
        'costCenters',
        'payables',
        'contacts',
        'entryTemplates',
        'reconciliationItems',
        'closedPeriods',
        'fixedAssets',
        'inventoryItems',
        'accounts',
      ] as const;

      const snapshots = await Promise.all(
        subcollections.map((subName) =>
          getDocs(
            query(
              collection(db, 'users', user.uid, subName),
              where('ownerId', '==', user.uid),
            ),
          ),
        ),
      );

      const deleteOps: Array<(batch: WriteBatch) => void> = [];
      for (const snap of snapshots) {
        for (const docSnap of snap.docs) {
          deleteOps.push((batch) => batch.delete(docSnap.ref));
        }
      }

      if (deleteOps.length > 0) {
        await runChunkedWrites(deleteOps);
      }

      const cleanAccounts = createCleanAccounts(user.uid);
      const restoreOps: Array<(batch: WriteBatch) => void> = cleanAccounts.map((acc) => (batch) =>
        batch.set(doc(db, 'users', user.uid, 'accounts', acc.id), {
          ownerId: user.uid,
          code: acc.code,
          name: acc.name,
          type: acc.type,
          normalBalance: acc.normalBalance,
          subtype: acc.subtype,
          isCash: acc.isCash,
          isActive: acc.isActive,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );

      restoreOps.push((batch) =>
        batch.update(doc(db, 'users', user.uid), {
          baseCurrency: 'PHP',
          seededDemo: false,
          updatedAt: serverTimestamp(),
        }),
      );

      const auditLog = makeNextAuditLog(
        workspaceRef.current.auditLogs,
        'RESET_WORKSPACE',
        'UserWorkspace',
        user.uid,
        'Cleared all transactions, budgets, reconciliation items, fixed assets, and inventory to start fresh.',
      );
      restoreOps.push((batch) =>
        batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
          ownerId: user.uid,
          sequence: auditLog.sequence,
          action: auditLog.action,
          entityType: auditLog.entityType,
          entityId: auditLog.entityId,
          summary: auditLog.summary,
          actorEmail: auditLog.actorEmail,
          previousHash: auditLog.previousHash,
          checksum: auditLog.checksum,
          createdAt: serverTimestamp(),
        }),
      );

      await runChunkedWrites(restoreOps);
      return { ok: true };
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : 'Could not clear your online data. Please try again.';
      setCloudError(msg);
      return { ok: false, error: msg };
    } finally {
      setClearingData(false);
    }
  }, [user, makeNextAuditLog]);

  const restoreWorkspaceBackup = useCallback(
    async (rawJsonText: string): Promise<StoreActionResult> => {
      const parsed = parseWorkspaceBackupJson(rawJsonText, ownerId);
      if (!parsed.ok) {
        return { ok: false, error: parsed.error };
      }

      if (!user) {
        saveLocalWorkspace(parsed.workspace);
        setWorkspace(parsed.workspace);
        return {
          ok: true,
          message: `Restored ${parsed.workspace.journalEntries.length} entries and ${parsed.workspace.budgets.length} budgets.`,
        };
      }

      setClearingData(true);
      setCloudError(null);
      try {
        const subcollections = [
          'journalEntries',
          'budgets',
          'recurringBills',
          'receivables',
          'installmentPlans',
          'costCenters',
          'payables',
          'contacts',
          'entryTemplates',
          'reconciliationItems',
          'closedPeriods',
          'fixedAssets',
          'inventoryItems',
          'accounts',
        ] as const;

        const snapshots = await Promise.all(
          subcollections.map((subName) =>
            getDocs(
              query(
                collection(db, 'users', user.uid, subName),
                where('ownerId', '==', user.uid),
              ),
            ),
          ),
        );

        const deleteOps: Array<(batch: WriteBatch) => void> = [];
        for (const snap of snapshots) {
          for (const docSnap of snap.docs) {
            deleteOps.push((batch) => batch.delete(docSnap.ref));
          }
        }
        if (deleteOps.length > 0) {
          await runChunkedWrites(deleteOps);
        }

        await runChunkedWrites([
          (batch) =>
            batch.update(doc(db, 'users', user.uid), {
              baseCurrency: parsed.workspace.baseCurrency,
              updatedAt: serverTimestamp(),
            }),
        ]);

        await uploadLocalWorkspaceToFirestore(user.uid, parsed.workspace, {
          isNewWorkspace: true,
          existingAuditLogs: workspaceRef.current.auditLogs,
          actorEmail: user.email || 'user@ledgerterminal.app',
        });

        return {
          ok: true,
          message: `Restored ${parsed.workspace.journalEntries.length} entries and ${parsed.workspace.budgets.length} budgets to your online account.`,
        };
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : 'Could not restore backup file.';
        setCloudError(msg);
        return { ok: false, error: msg };
      } finally {
        setClearingData(false);
      }
    },
    [user, ownerId, uploadLocalWorkspaceToFirestore],
  );

  const addReceivable = useCallback(
    async (input: {
      clientName: string;
      description: string;
      issueDate: string;
      dueDate?: string;
      amountCents: number;
      notes?: string;
      alsoPostEntry?: boolean;
      creditAccountId?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const cleanClient = input.clientName.trim().slice(0, 100);
      const cleanDesc = input.description.trim().slice(0, 160);
      const cleanDue = (input.dueDate ?? '').trim();
      const cleanNotes = (input.notes ?? '').trim().slice(0, 200);

      if (!cleanClient) {
        return { ok: false, error: 'Please enter the client or person name.' };
      }
      if (!cleanDesc) {
        return { ok: false, error: 'Please enter what this balance is for.' };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.issueDate)) {
        return { ok: false, error: 'Please select a valid date (YYYY-MM-DD).' };
      }
      if (cleanDue && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDue)) {
        return { ok: false, error: 'Due date must be a valid date (YYYY-MM-DD).' };
      }
      if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
        return { ok: false, error: 'Amount owed must be greater than zero.' };
      }

      const period = input.issueDate.slice(0, 7);
      if (input.alsoPostEntry && isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Uncheck posting or pick an open date.` };
      }

      const receivableAcc =
        current.accounts.find((a) => a.code === '1200') ??
        current.accounts.find((a) => a.type === 'asset' && !a.isCash);
      const creditAcc =
        current.accounts.find((a) => a.id === input.creditAccountId) ??
        current.accounts.find((a) => a.code === '4020') ??
        current.accounts.find((a) => a.type === 'revenue') ??
        current.accounts.find((a) => a.code === '3010');

      if (input.alsoPostEntry && (!receivableAcc || !creditAcc)) {
        return { ok: false, error: 'Required Money Owed to You (1200) or offset account is missing.' };
      }
      if (input.alsoPostEntry && receivableAcc && creditAcc && receivableAcc.id === creditAcc.id) {
        return { ok: false, error: 'Please choose a different offset account than 1200.' };
      }

      const id = `ar-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const item: ReceivableItem = {
        id,
        ownerId,
        clientName: cleanClient,
        description: cleanDesc,
        issueDate: input.issueDate,
        dueDate: cleanDue,
        amountCents: input.amountCents,
        paidCents: 0,
        status: 'unpaid',
        notes: cleanNotes,
      };

      let journalEntry: JournalEntry | null = null;
      if (input.alsoPostEntry && receivableAcc && creditAcc) {
        const lines = buildReceivableCreateLines({
          clientName: cleanClient,
          description: cleanDesc,
          amountCents: input.amountCents,
          receivableAcc,
          creditAcc,
        });
        const check = validateJournalEntryLines(lines, current.accounts, current.baseCurrency);
        if (!check.valid) {
          return { ok: false, error: check.error ?? 'Could not build balanced entry.' };
        }
        journalEntry = {
          id: `je-ar-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          ownerId,
          entryNumber: generateEntryNumber(current.journalEntries, period),
          date: input.issueDate,
          period,
          memo: `Receivable: ${cleanClient} — ${cleanDesc}`.slice(0, 240),
          reference: `AR-${cleanClient}`.slice(0, 64).toUpperCase(),
          receiptNote: '',
          source: 'receivable',
          status: 'posted',
          reconciled: false,
          totalCents: input.amountCents,
          lines,
        };
      }

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'ADD_RECEIVABLE',
        'Receivable',
        id,
        `Added receivable from "${cleanClient}" (${formatMoney(input.amountCents, current.baseCurrency)}): ${cleanDesc}.`,
      );

      if (user) {
        const path = `users/${user.uid}/receivables/${id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'receivables', id), {
            ownerId: user.uid,
            clientName: item.clientName,
            description: item.description,
            issueDate: item.issueDate,
            dueDate: item.dueDate,
            amountCents: item.amountCents,
            paidCents: item.paidCents,
            status: item.status,
            notes: item.notes,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (journalEntry) {
            batch.set(doc(db, 'users', user.uid, 'journalEntries', journalEntry.id), {
              ownerId: user.uid,
              entryNumber: journalEntry.entryNumber,
              date: journalEntry.date,
              period: journalEntry.period,
              memo: journalEntry.memo,
              reference: journalEntry.reference,
              receiptNote: '',
              source: journalEntry.source,
              status: journalEntry.status,
              reconciled: journalEntry.reconciled,
              totalCents: journalEntry.totalCents,
              lines: journalEntry.lines,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          receivables: [item, ...(prev.receivables ?? [])],
          journalEntries: journalEntry ? [journalEntry, ...prev.journalEntries] : prev.journalEntries,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const recordReceivablePayment = useCallback(
    async (input: {
      receivableId: string;
      date: string;
      paymentCents: number;
      depositAccountId: string;
      note?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = (current.receivables ?? []).find((r) => r.id === input.receivableId);
      if (!target) {
        return { ok: false, error: 'Receivable not found.' };
      }
      const remainingCents = Math.max(0, target.amountCents - target.paidCents);
      if (remainingCents <= 0 || target.status === 'paid') {
        return { ok: false, error: 'This balance is already fully paid.' };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        return { ok: false, error: 'Please select a valid payment date (YYYY-MM-DD).' };
      }
      const period = input.date.slice(0, 7);
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Pick an open date.` };
      }
      if (!Number.isInteger(input.paymentCents) || input.paymentCents <= 0) {
        return { ok: false, error: 'Payment amount must be greater than zero.' };
      }
      if (input.paymentCents > remainingCents) {
        return {
          ok: false,
          error: `Payment cannot exceed the remaining balance (${formatMoney(remainingCents, current.baseCurrency)}).`,
        };
      }

      const depositAcc =
        current.accounts.find((a) => a.id === input.depositAccountId) ??
        current.accounts.find((a) => a.isCash);
      const receivableAcc =
        current.accounts.find((a) => a.code === '1200') ??
        current.accounts.find((a) => a.type === 'asset' && !a.isCash);
      if (!depositAcc || !receivableAcc) {
        return { ok: false, error: 'Required cash/bank or Money Owed to You (1200) account is missing.' };
      }
      if (depositAcc.id === receivableAcc.id) {
        return { ok: false, error: 'Deposit account must be a cash or bank account.' };
      }

      const lines = buildReceivablePaymentLines({
        clientName: target.clientName,
        description: target.description,
        paymentCents: input.paymentCents,
        depositAcc,
        receivableAcc,
      });
      const check = validateJournalEntryLines(lines, current.accounts, current.baseCurrency);
      if (!check.valid) {
        return { ok: false, error: check.error ?? 'Could not build balanced payment entry.' };
      }

      const nextPaidCents = target.paidCents + input.paymentCents;
      const nextStatus: ReceivableItem['status'] =
        nextPaidCents >= target.amountCents ? 'paid' : 'partial';
      const cleanNote = input.note?.trim();
      const paymentTag = `Paid ${formatMoney(input.paymentCents, current.baseCurrency)} on ${input.date}`;
      const nextNotes = [target.notes, cleanNote || paymentTag].filter(Boolean).join(' · ').slice(0, 200);

      const memo = (
        cleanNote
          ? `Payment from ${target.clientName}: ${target.description} — ${cleanNote}`
          : `Payment from ${target.clientName}: ${target.description}`
      ).slice(0, 240);

      const journalEntry: JournalEntry = {
        id: `je-ar-pay-${target.id}--${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        ownerId,
        entryNumber: generateEntryNumber(current.journalEntries, period),
        date: input.date,
        period,
        memo,
        reference: `PAY-${target.clientName}`.slice(0, 64).toUpperCase(),
        receiptNote: '',
        source: 'receivable',
        status: 'posted',
        reconciled: false,
        totalCents: input.paymentCents,
        lines,
      };

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'COLLECT_RECEIVABLE',
        'Receivable',
        target.id,
        `Collected ${formatMoney(input.paymentCents, current.baseCurrency)} from "${target.clientName}" (${target.description}).`,
      );

      if (user) {
        const path = `users/${user.uid}/receivables/${target.id}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'receivables', target.id), {
            paidCents: nextPaidCents,
            status: nextStatus,
            notes: nextNotes,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'journalEntries', journalEntry.id), {
            ownerId: user.uid,
            entryNumber: journalEntry.entryNumber,
            date: journalEntry.date,
            period: journalEntry.period,
            memo: journalEntry.memo,
            reference: journalEntry.reference,
            receiptNote: '',
            source: journalEntry.source,
            status: journalEntry.status,
            reconciled: journalEntry.reconciled,
            totalCents: journalEntry.totalCents,
            lines: journalEntry.lines,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          receivables: (prev.receivables ?? []).map((r) =>
            r.id === target.id
              ? { ...r, paidCents: nextPaidCents, status: nextStatus, notes: nextNotes }
              : r,
          ),
          journalEntries: [journalEntry, ...prev.journalEntries],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return {
        ok: true,
        message:
          nextStatus === 'paid'
            ? `Marked "${target.clientName}" (${target.description}) as paid in full.`
            : `Recorded ${formatMoney(input.paymentCents, current.baseCurrency)} partial payment from "${target.clientName}".`,
      };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const recordSplitReceivablePayment = useCallback(
    async (input: {
      clientKey: string;
      date: string;
      totalPaymentCents: number;
      depositAccountId: string;
      note?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const receivables = current.receivables ?? [];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        return { ok: false, error: 'Please select a valid payment date (YYYY-MM-DD).' };
      }
      const period = input.date.slice(0, 7);
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Pick an open date.` };
      }
      if (!Number.isInteger(input.totalPaymentCents) || input.totalPaymentCents <= 0) {
        return { ok: false, error: 'Payment amount must be greater than zero.' };
      }

      const plan = computeFifoPaymentAllocation(
        receivables,
        input.clientKey,
        input.totalPaymentCents,
      );
      if (plan.openItemCount === 0 || plan.allocations.length === 0) {
        return { ok: false, error: 'No open receivables found for this person.' };
      }
      if (plan.unappliedCents > 0) {
        return {
          ok: false,
          error: `Payment cannot exceed the total open balance (${formatMoney(plan.totalOpenCents, current.baseCurrency)}).`,
        };
      }
      if (plan.allocations.length > 100) {
        return {
          ok: false,
          error: 'Too many open records to split in one payment (max 100). Pay individual rows instead.',
        };
      }

      const depositAcc =
        current.accounts.find((a) => a.id === input.depositAccountId) ??
        current.accounts.find((a) => a.isCash);
      const receivableAcc =
        current.accounts.find((a) => a.code === '1200') ??
        current.accounts.find((a) => a.type === 'asset' && !a.isCash);
      if (!depositAcc || !receivableAcc) {
        return { ok: false, error: 'Required cash/bank or Money Owed to You (1200) account is missing.' };
      }
      if (depositAcc.id === receivableAcc.id) {
        return { ok: false, error: 'Deposit account must be a cash or bank account.' };
      }

      const cleanNote = input.note?.trim() ?? '';
      const baseSeq = current.journalEntries.length + 1001;
      const year = period.slice(0, 4);
      const timestampSlug = Date.now().toString(36);

      const receivableUpdates = new Map<
        string,
        { paidCents: number; status: ReceivableItem['status']; notes: string }
      >();
      const newEntries: JournalEntry[] = [];

      for (let idx = 0; idx < plan.allocations.length; idx += 1) {
        const alloc = plan.allocations[idx];
        const target = receivables.find((r) => r.id === alloc.receivableId);
        if (!target) continue;

        const lines = buildReceivablePaymentLines({
          clientName: alloc.clientName,
          description: alloc.description,
          paymentCents: alloc.appliedCents,
          depositAcc,
          receivableAcc,
        });
        const check = validateJournalEntryLines(lines, current.accounts, current.baseCurrency);
        if (!check.valid) {
          return { ok: false, error: check.error ?? 'Could not build balanced split payment entry.' };
        }

        const splitTag = `Auto-split ${formatMoney(alloc.appliedCents, current.baseCurrency)} on ${input.date}`;
        const noteSuffix = cleanNote ? `${cleanNote} (${splitTag})` : splitTag;
        const nextNotes = [target.notes, noteSuffix].filter(Boolean).join(' · ').slice(0, 200);

        receivableUpdates.set(alloc.receivableId, {
          paidCents: alloc.nextPaidCents,
          status: alloc.nextStatus,
          notes: nextNotes,
        });

        const memo = (
          cleanNote
            ? `Payment from ${alloc.clientName}: ${alloc.description} — ${cleanNote} (auto-split)`
            : `Payment from ${alloc.clientName}: ${alloc.description} (auto-split)`
        ).slice(0, 240);

        newEntries.push({
          id: `je-ar-pay-${alloc.receivableId}--${timestampSlug}-${idx.toString(36)}-${Math.random().toString(36).slice(2, 4)}`,
          ownerId,
          entryNumber: `JE-${year}-${baseSeq + idx}`,
          date: input.date,
          period,
          memo,
          reference: `PAY-${alloc.clientName}`.slice(0, 64).toUpperCase(),
          receiptNote: '',
          source: 'receivable',
          status: 'posted',
          reconciled: false,
          totalCents: alloc.appliedCents,
          lines,
        });
      }

      const paidMonthsCount = plan.allocations.filter((a) => a.nextStatus === 'paid').length;
      const summaryText = `Auto-split ${formatMoney(plan.appliedCents, current.baseCurrency)} from "${plan.clientName}" across ${plan.allocations.length} ${plan.allocations.length === 1 ? 'record' : 'records'} (oldest first).`;
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'COLLECT_RECEIVABLE_SPLIT',
        'Receivable',
        plan.allocations[0].receivableId,
        summaryText,
      );

      if (user) {
        const path = `users/${user.uid}/receivables`;
        try {
          const batch = writeBatch(db);
          for (const [receivableId, upd] of receivableUpdates.entries()) {
            batch.update(doc(db, 'users', user.uid, 'receivables', receivableId), {
              paidCents: upd.paidCents,
              status: upd.status,
              notes: upd.notes,
              updatedAt: serverTimestamp(),
            });
          }
          for (const entry of newEntries) {
            batch.set(doc(db, 'users', user.uid, 'journalEntries', entry.id), {
              ownerId: user.uid,
              entryNumber: entry.entryNumber,
              date: entry.date,
              period: entry.period,
              memo: entry.memo,
              reference: entry.reference,
              receiptNote: '',
              source: entry.source,
              status: entry.status,
              reconciled: entry.reconciled,
              totalCents: entry.totalCents,
              lines: entry.lines,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          receivables: (prev.receivables ?? []).map((r) => {
            const upd = receivableUpdates.get(r.id);
            return upd
              ? { ...r, paidCents: upd.paidCents, status: upd.status, notes: upd.notes }
              : r;
          }),
          journalEntries: [...newEntries.reverse(), ...prev.journalEntries],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      const detail =
        paidMonthsCount > 0
          ? `${paidMonthsCount} ${paidMonthsCount === 1 ? 'record' : 'records'} cleared in full`
          : 'partial payment applied';
      return {
        ok: true,
        message: `Split ${formatMoney(plan.appliedCents, current.baseCurrency)} from "${plan.clientName}" across ${plan.allocations.length} ${plan.allocations.length === 1 ? 'record' : 'records'} (${detail}).`,
      };
    },
    [user, ownerId, isPeriodClosed, makeNextAuditLog, commitLocal],
  );

  const deleteReceivable = useCallback(
    async (receivableId: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = (current.receivables ?? []).find((r) => r.id === receivableId);
      if (!target) return;

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'DELETE_RECEIVABLE',
        'Receivable',
        receivableId,
        `Removed receivable "${target.clientName}" (${target.description}).`,
      );

      const linkedPlanId = extractInstallmentPlanIdFromNotes(target.notes);
      const linkedPeriod = /^\d{4}-\d{2}/.test(target.issueDate)
        ? target.issueDate.slice(0, 7)
        : '';
      const linkedPlanToReset = linkedPlanId
        ? (current.installmentPlans ?? []).find(
            (p) => p.id === linkedPlanId && p.lastPostedPeriod === linkedPeriod,
          )
        : undefined;

      if (user) {
        try {
          const batch = writeBatch(db);
          batch.delete(doc(db, 'users', user.uid, 'receivables', receivableId));
          if (linkedPlanToReset) {
            batch.update(doc(db, 'users', user.uid, 'installmentPlans', linkedPlanToReset.id), {
              lastPostedPeriod: '',
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
          await persistAuditLogFirestore(auditLog);
        } catch (error) {
          handleFirestoreError(
            error,
            OperationType.DELETE,
            `users/${user.uid}/receivables/${receivableId}`,
          );
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          receivables: (prev.receivables ?? []).filter((r) => r.id !== receivableId),
          installmentPlans: linkedPlanToReset
            ? (prev.installmentPlans ?? []).map((p) =>
                p.id === linkedPlanToReset.id ? { ...p, lastPostedPeriod: '' } : p,
              )
            : prev.installmentPlans,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, persistAuditLogFirestore, commitLocal],
  );

  const syncReceivablesToLedger = useCallback(
    async (date: string, offsetAccountId: string, diffCents: number): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      if (diffCents === 0) return { ok: true };
      const period = date.slice(0, 7);
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed.` };
      }
      const receivableAcc = current.accounts.find((a) => a.code === '1200');
      const offsetAcc = current.accounts.find((a) => a.id === offsetAccountId);
      if (!receivableAcc || !offsetAcc) {
        return { ok: false, error: 'Money Owed to You (1200) or offset account not found.' };
      }

      const absCents = Math.abs(diffCents);
      const isIncrease = diffCents > 0;
      const lines: JournalLine[] = isIncrease
        ? [
            {
              accountId: receivableAcc.id,
              accountCode: receivableAcc.code,
              accountName: receivableAcc.name,
              debitCents: absCents,
              creditCents: 0,
              memo: 'Receivables balance sync up',
            },
            {
              accountId: offsetAcc.id,
              accountCode: offsetAcc.code,
              accountName: offsetAcc.name,
              debitCents: 0,
              creditCents: absCents,
              memo: 'Receivables adjustment',
            },
          ]
        : [
            {
              accountId: offsetAcc.id,
              accountCode: offsetAcc.code,
              accountName: offsetAcc.name,
              debitCents: absCents,
              creditCents: 0,
              memo: 'Receivables adjustment down',
            },
            {
              accountId: receivableAcc.id,
              accountCode: receivableAcc.code,
              accountName: receivableAcc.name,
              debitCents: 0,
              creditCents: absCents,
              memo: 'Receivables balance sync down',
            },
          ];

      return createJournalEntry({
        date,
        memo: `Receivables List Sync (${isIncrease ? 'Increase' : 'Decrease'})`,
        reference: `AR-SYNC-${period}`,
        source: 'receivable',
        status: 'posted',
        lines,
      });
    },
    [isPeriodClosed, createJournalEntry],
  );

  const restoreVoidedReceivablePayments = useCallback(async (): Promise<StoreActionResult> => {
    const current = workspaceRef.current;
    const rollbacks = findUnappliedVoidedPaymentRollbacks({
      entries: current.journalEntries,
      receivables: current.receivables ?? [],
      accounts: current.accounts,
    });
    if (rollbacks.length === 0) {
      return { ok: false, error: 'No unapplied voided receivable payments found.' };
    }

    const totalRestored = rollbacks.reduce((s, r) => s + r.rollbackCents, 0);
    const rollbackMap = new Map(rollbacks.map((r) => [r.receivableId, r]));

    const auditLog = makeNextAuditLog(
      current.auditLogs,
      'RESTORE_VOIDED_RECEIVABLE',
      'Receivable',
      rollbacks[0].receivableId,
      `Restored ${formatMoney(totalRestored, current.baseCurrency)} from voided payment(s) back to receivables.`,
    );

    if (user) {
      const path = `users/${user.uid}/receivables/${rollbacks[0].receivableId}`;
      try {
        const batch = writeBatch(db);
        for (const rb of rollbacks) {
          batch.update(doc(db, 'users', user.uid, 'receivables', rb.receivableId), {
            paidCents: rb.nextPaidCents,
            status: rb.nextStatus,
            updatedAt: serverTimestamp(),
          });
        }
        batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
          ownerId: user.uid,
          sequence: auditLog.sequence,
          action: auditLog.action,
          entityType: auditLog.entityType,
          entityId: auditLog.entityId,
          summary: auditLog.summary,
          actorEmail: auditLog.actorEmail,
          previousHash: auditLog.previousHash,
          checksum: auditLog.checksum,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    } else {
      commitLocal((prev) => ({
        ...prev,
        receivables: (prev.receivables ?? []).map((r) => {
          const rb = rollbackMap.get(r.id);
          return rb ? { ...r, paidCents: rb.nextPaidCents, status: rb.nextStatus } : r;
        }),
        auditLogs: [...prev.auditLogs, auditLog],
      }));
    }

    return {
      ok: true,
      message: `Restored ${formatMoney(totalRestored, current.baseCurrency)} from voided payment(s) back to client balance(s).`,
    };
  }, [user, makeNextAuditLog, commitLocal]);

  // --- Installment Plans ---
  const addInstallmentPlan = useCallback(
    async (input: {
      clientName: string;
      itemName: string;
      startMonth: string;
      totalMonths: number;
      monthlyAmountCents: number;
      monthsPaidBeforeStart: number;
      dueDay: number;
      notes?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const cleanClient = input.clientName.trim().slice(0, 100);
      const cleanItem = input.itemName.trim().slice(0, 120);
      const cleanNotes = (input.notes ?? '').trim().slice(0, 200);
      if (!cleanClient) {
        return { ok: false, error: 'Please enter the person or client name.' };
      }
      if (!cleanItem) {
        return { ok: false, error: 'Please enter the installment item name.' };
      }
      if (!/^\d{4}-\d{2}$/.test(input.startMonth)) {
        return { ok: false, error: 'Start month must be in YYYY-MM format.' };
      }
      const totalMonths = Math.round(Number(input.totalMonths));
      if (!Number.isInteger(totalMonths) || totalMonths < 1 || totalMonths > 120) {
        return { ok: false, error: 'Total months must be between 1 and 120.' };
      }
      if (!Number.isInteger(input.monthlyAmountCents) || input.monthlyAmountCents <= 0) {
        return { ok: false, error: 'Monthly due must be greater than zero.' };
      }
      const monthsPaidBeforeStart = Math.min(
        totalMonths,
        Math.max(0, Math.round(Number(input.monthsPaidBeforeStart) || 0)),
      );
      const dueDay = Math.min(31, Math.max(1, Math.round(Number(input.dueDay) || 1)));

      const id = `inst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const plan: InstallmentPlan = {
        id,
        ownerId,
        clientName: cleanClient,
        itemName: cleanItem,
        startMonth: input.startMonth,
        totalMonths,
        monthlyAmountCents: input.monthlyAmountCents,
        monthsPaidBeforeStart,
        dueDay,
        lastPostedPeriod: '',
        notes: cleanNotes,
        isActive: true,
      };

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'ADD_INSTALLMENT_PLAN',
        'InstallmentPlan',
        id,
        `Added installment plan "${cleanItem}" for ${cleanClient} (${formatMoney(plan.monthlyAmountCents, current.baseCurrency)}/mo × ${totalMonths} mos).`,
      );

      if (user) {
        const path = `users/${user.uid}/installmentPlans/${id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'installmentPlans', id), {
            ownerId: user.uid,
            clientName: plan.clientName,
            itemName: plan.itemName,
            startMonth: plan.startMonth,
            totalMonths: plan.totalMonths,
            monthlyAmountCents: plan.monthlyAmountCents,
            monthsPaidBeforeStart: plan.monthsPaidBeforeStart,
            dueDay: plan.dueDay,
            lastPostedPeriod: '',
            notes: plan.notes,
            isActive: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          installmentPlans: [...(prev.installmentPlans ?? []), plan],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true, message: `Added installment plan "${cleanItem}".` };
    },
    [user, ownerId, makeNextAuditLog, commitLocal],
  );

  const postInstallmentDueToReceivables = useCallback(
    async (planId: string, period: string, alsoPostEntry: boolean): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const plan = (current.installmentPlans ?? []).find((p) => p.id === planId);
      if (!plan) {
        return { ok: false, error: 'Installment plan not found.' };
      }
      if (!/^\d{4}-\d{2}$/.test(period)) {
        return { ok: false, error: 'Please select a valid month.' };
      }
      if (alsoPostEntry && isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Uncheck posting or pick an open month.` };
      }

      const progress = computeInstallmentPlanProgress(plan, current.receivables ?? [], period);
      if (progress.remainingPayoffCents <= 0) {
        return { ok: false, error: `"${plan.itemName}" is already paid off.` };
      }
      if (progress.alreadyPostedForPeriod) {
        return { ok: false, error: `${period} due for "${plan.itemName}" is already posted.` };
      }

      const dueAmountCents = Math.min(plan.monthlyAmountCents, progress.remainingPayoffCents);
      const issueDate = getDateForPeriodAndDay(period, plan.dueDay);
      const description = `${plan.itemName} (${progress.nextInstallmentNumber}/${plan.totalMonths})`.slice(0, 160);
      const noteTag = buildInstallmentNoteTag(plan.id);
      const notes = [noteTag, plan.notes].filter(Boolean).join(' · ').slice(0, 200);

      const receivableAcc =
        current.accounts.find((a) => a.code === '1200') ??
        current.accounts.find((a) => a.type === 'asset' && !a.isCash);
      const offsetAcc =
        current.accounts.find((a) => a.code === '3010') ??
        current.accounts.find((a) => a.type === 'equity');

      if (alsoPostEntry && (!receivableAcc || !offsetAcc)) {
        return { ok: false, error: 'Required Money Owed to You (1200) or Starting Balance (3010) account is missing.' };
      }

      const recId = `ar-inst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const receivable: ReceivableItem = {
        id: recId,
        ownerId,
        clientName: plan.clientName,
        description,
        issueDate,
        dueDate: issueDate,
        amountCents: dueAmountCents,
        paidCents: 0,
        status: 'unpaid',
        notes,
      };

      let journalEntry: JournalEntry | null = null;
      if (alsoPostEntry && receivableAcc && offsetAcc) {
        const lines = buildReceivableCreateLines({
          clientName: plan.clientName,
          description,
          amountCents: dueAmountCents,
          receivableAcc,
          creditAcc: offsetAcc,
        });
        const check = validateJournalEntryLines(lines, current.accounts, current.baseCurrency);
        if (!check.valid) {
          return { ok: false, error: check.error ?? 'Could not build balanced entry.' };
        }
        journalEntry = {
          id: `je-inst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          ownerId,
          entryNumber: generateEntryNumber(current.journalEntries, period),
          date: issueDate,
          period,
          memo: `Installment: ${plan.clientName} — ${description}`.slice(0, 240),
          reference: `INST-${period}`.slice(0, 64).toUpperCase(),
          receiptNote: '',
          source: 'receivable',
          status: 'posted',
          reconciled: false,
          totalCents: dueAmountCents,
          lines,
        };
      }

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'POST_INSTALLMENT_DUE',
        'InstallmentPlan',
        plan.id,
        `Posted ${period} due for "${plan.itemName}" (${plan.clientName}, ${formatMoney(dueAmountCents, current.baseCurrency)}).`,
      );

      if (user) {
        const path = `users/${user.uid}/installmentPlans/${plan.id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'receivables', recId), {
            ownerId: user.uid,
            clientName: receivable.clientName,
            description: receivable.description,
            issueDate: receivable.issueDate,
            dueDate: receivable.dueDate,
            amountCents: receivable.amountCents,
            paidCents: 0,
            status: 'unpaid',
            notes: receivable.notes,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'users', user.uid, 'installmentPlans', plan.id), {
            lastPostedPeriod: period,
            updatedAt: serverTimestamp(),
          });
          if (journalEntry) {
            batch.set(doc(db, 'users', user.uid, 'journalEntries', journalEntry.id), {
              ownerId: user.uid,
              entryNumber: journalEntry.entryNumber,
              date: journalEntry.date,
              period: journalEntry.period,
              memo: journalEntry.memo,
              reference: journalEntry.reference,
              receiptNote: '',
              source: journalEntry.source,
              status: journalEntry.status,
              reconciled: journalEntry.reconciled,
              totalCents: journalEntry.totalCents,
              lines: journalEntry.lines,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          receivables: [receivable, ...(prev.receivables ?? [])],
          installmentPlans: (prev.installmentPlans ?? []).map((p) =>
            p.id === plan.id ? { ...p, lastPostedPeriod: period } : p,
          ),
          journalEntries: journalEntry ? [journalEntry, ...prev.journalEntries] : prev.journalEntries,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return {
        ok: true,
        message: `Added ${period} due (${formatMoney(dueAmountCents, current.baseCurrency)}) for "${plan.itemName}".`,
      };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const toggleInstallmentPlanActive = useCallback(
    async (planId: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = (current.installmentPlans ?? []).find((p) => p.id === planId);
      if (!target) return;
      const nextActive = !target.isActive;
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'TOGGLE_INSTALLMENT_PLAN',
        'InstallmentPlan',
        planId,
        `${nextActive ? 'Resumed' : 'Paused'} installment plan "${target.itemName}" (${target.clientName}).`,
      );
      if (user) {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'installmentPlans', planId), {
            isActive: nextActive,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(
            error,
            OperationType.UPDATE,
            `users/${user.uid}/installmentPlans/${planId}`,
          );
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          installmentPlans: (prev.installmentPlans ?? []).map((p) =>
            p.id === planId ? { ...p, isActive: nextActive } : p,
          ),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, commitLocal],
  );

  const deleteInstallmentPlan = useCallback(
    async (planId: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = (current.installmentPlans ?? []).find((p) => p.id === planId);
      if (!target) return;
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'DELETE_INSTALLMENT_PLAN',
        'InstallmentPlan',
        planId,
        `Deleted installment plan "${target.itemName}" (${target.clientName}).`,
      );
      if (user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'installmentPlans', planId));
          await persistAuditLogFirestore(auditLog);
        } catch (error) {
          handleFirestoreError(
            error,
            OperationType.DELETE,
            `users/${user.uid}/installmentPlans/${planId}`,
          );
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          installmentPlans: (prev.installmentPlans ?? []).filter((p) => p.id !== planId),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, persistAuditLogFirestore, commitLocal],
  );

  // --- Cost Centers ---
  const addCostCenter = useCallback(
    async (input: {
      code: string;
      name: string;
      kind: CostCenterKind;
      notes?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const cleanCode = input.code.trim().toUpperCase().slice(0, 16);
      const cleanName = input.name.trim().slice(0, 80);
      const cleanNotes = (input.notes ?? '').trim().slice(0, 200);
      if (!cleanCode) return { ok: false, error: 'Please enter a short code (e.g. BR-01).' };
      if (!cleanName) return { ok: false, error: 'Please enter a cost center name.' };
      if (
        (current.costCenters ?? []).some(
          (c) => c.code.toUpperCase() === cleanCode || c.name.toLowerCase() === cleanName.toLowerCase(),
        )
      ) {
        return { ok: false, error: 'A cost center with that code or name already exists.' };
      }
      const id = `cc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const item: CostCenter = {
        id,
        ownerId,
        code: cleanCode,
        name: cleanName,
        kind: input.kind,
        isActive: true,
        notes: cleanNotes,
        createdAt: new Date().toISOString(),
      };
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'ADD_COST_CENTER',
        'CostCenter',
        id,
        `Added cost center ${cleanCode} - ${cleanName} (${input.kind}).`,
      );
      if (user) {
        const path = `users/${user.uid}/costCenters/${id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'costCenters', id), {
            ownerId: user.uid,
            code: item.code,
            name: item.name,
            kind: item.kind,
            isActive: true,
            notes: item.notes,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          costCenters: [...(prev.costCenters ?? []), item].sort((a, b) => a.name.localeCompare(b.name)),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
      return { ok: true };
    },
    [user, ownerId, makeNextAuditLog, commitLocal],
  );

  const updateCostCenter = useCallback(
    async (input: {
      id: string;
      code: string;
      name: string;
      kind: CostCenterKind;
      notes?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = (current.costCenters ?? []).find((c) => c.id === input.id);
      if (!target) return { ok: false, error: 'Cost center not found.' };
      const cleanCode = input.code.trim().toUpperCase().slice(0, 16);
      const cleanName = input.name.trim().slice(0, 80);
      const cleanNotes = (input.notes ?? '').trim().slice(0, 200);
      if (!cleanCode || !cleanName) return { ok: false, error: 'Code and name are required.' };

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'UPDATE_COST_CENTER',
        'CostCenter',
        target.id,
        `Updated cost center ${cleanCode} - ${cleanName}.`,
      );
      if (user) {
        const path = `users/${user.uid}/costCenters/${target.id}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'costCenters', target.id), {
            code: cleanCode,
            name: cleanName,
            kind: input.kind,
            notes: cleanNotes,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          costCenters: (prev.costCenters ?? []).map((c) =>
            c.id === target.id
              ? { ...c, code: cleanCode, name: cleanName, kind: input.kind, notes: cleanNotes }
              : c,
          ),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
      return { ok: true };
    },
    [user, makeNextAuditLog, commitLocal],
  );

  const toggleCostCenterActive = useCallback(
    async (id: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = (current.costCenters ?? []).find((c) => c.id === id);
      if (!target) return;
      const nextActive = !target.isActive;
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        nextActive ? 'ENABLE_COST_CENTER' : 'DISABLE_COST_CENTER',
        'CostCenter',
        id,
        `${nextActive ? 'Activated' : 'Archived'} cost center ${target.code} - ${target.name}.`,
      );
      if (user) {
        const path = `users/${user.uid}/costCenters/${id}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'costCenters', id), {
            isActive: nextActive,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          costCenters: (prev.costCenters ?? []).map((c) =>
            c.id === id ? { ...c, isActive: nextActive } : c,
          ),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
    },
    [user, makeNextAuditLog, commitLocal],
  );

  const deleteCostCenter = useCallback(
    async (id: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = (current.costCenters ?? []).find((c) => c.id === id);
      if (!target) return;
      if (user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'costCenters', id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/costCenters/${id}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          costCenters: (prev.costCenters ?? []).filter((c) => c.id !== id),
        }));
      }
    },
    [user, commitLocal],
  );

  // --- Payables (Who You Owe) ---
  const addPayable = useCallback(
    async (input: {
      vendorName: string;
      description: string;
      issueDate: string;
      dueDate?: string;
      amountCents: number;
      notes?: string;
      alsoPostEntry?: boolean;
      debitAccountId?: string;
      liabilityAccountCode?: '2100' | '2200';
      costCenterId?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const cleanVendor = input.vendorName.trim().slice(0, 100);
      const cleanDesc = input.description.trim().slice(0, 160);
      const cleanDue = (input.dueDate ?? '').trim();
      const cleanNotes = (input.notes ?? '').trim().slice(0, 200);
      const liabilityCode: '2100' | '2200' = input.liabilityAccountCode === '2200' ? '2200' : '2100';

      if (!cleanVendor) return { ok: false, error: 'Please enter the supplier or lender name.' };
      if (!cleanDesc) return { ok: false, error: 'Please enter what this bill or loan is for.' };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.issueDate)) {
        return { ok: false, error: 'Please select a valid date (YYYY-MM-DD).' };
      }
      if (cleanDue && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDue)) {
        return { ok: false, error: 'Due date must be a valid date (YYYY-MM-DD).' };
      }
      if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
        return { ok: false, error: 'Amount owed must be greater than zero.' };
      }

      const period = input.issueDate.slice(0, 7);
      if (input.alsoPostEntry && isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Uncheck posting or pick an open date.` };
      }

      const id = `ap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const item: PayableItem = {
        id,
        ownerId,
        vendorName: cleanVendor,
        description: cleanDesc,
        issueDate: input.issueDate,
        dueDate: cleanDue,
        amountCents: input.amountCents,
        paidCents: 0,
        status: 'unpaid',
        liabilityAccountCode: liabilityCode,
        notes: cleanNotes,
        createdAt: new Date().toISOString(),
      };

      let entryToCreate: JournalEntry | null = null;
      if (input.alsoPostEntry && input.debitAccountId) {
        const payableAcc =
          current.accounts.find((a) => a.code === liabilityCode) ??
          current.accounts.find((a) => a.code === '2100');
        const debitAcc = current.accounts.find((a) => a.id === input.debitAccountId);
        if (!payableAcc || !debitAcc) {
          return { ok: false, error: `Required liability (${liabilityCode}) or offset account is missing.` };
        }
        if (payableAcc.id === debitAcc.id) {
          return { ok: false, error: 'Please choose a different offset account.' };
        }
        const lines = buildPayableCreateLines({
          vendorName: cleanVendor,
          description: cleanDesc,
          amountCents: input.amountCents,
          debitAcc,
          payableAcc,
        });
        const check = validateJournalEntryLines(lines, current.accounts, current.baseCurrency);
        if (!check.valid) {
          return { ok: false, error: check.error ?? 'Could not build balanced payable entry.' };
        }
        const entryId = `je-ap-${id}--${Date.now().toString(36)}`;
        const entryNumber = generateEntryNumber(current.journalEntries, period);
        entryToCreate = {
          id: entryId,
          ownerId,
          entryNumber,
          date: input.issueDate,
          period,
          memo: `Payable: ${cleanVendor} — ${cleanDesc}`.slice(0, 240),
          reference: `AP-${cleanVendor}`.slice(0, 64),
          receiptNote: cleanNotes.slice(0, 300),
          ...(input.costCenterId ? { costCenterId: input.costCenterId } : {}),
          source: 'payable',
          status: 'posted',
          reconciled: false,
          totalCents: input.amountCents,
          lines,
          createdAt: new Date().toISOString(),
        };
      }

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'ADD_PAYABLE',
        'Payable',
        id,
        `Added payable to ${cleanVendor} (${formatMoney(input.amountCents, current.baseCurrency)}): ${cleanDesc}.`,
      );

      if (user) {
        const path = `users/${user.uid}/payables/${id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'payables', id), {
            ownerId: user.uid,
            vendorName: item.vendorName,
            description: item.description,
            issueDate: item.issueDate,
            dueDate: item.dueDate,
            amountCents: item.amountCents,
            paidCents: 0,
            status: 'unpaid',
            liabilityAccountCode: item.liabilityAccountCode,
            notes: item.notes,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (entryToCreate) {
            batch.set(doc(db, 'users', user.uid, 'journalEntries', entryToCreate.id), {
              ownerId: user.uid,
              entryNumber: entryToCreate.entryNumber,
              date: entryToCreate.date,
              period: entryToCreate.period,
              memo: entryToCreate.memo,
              reference: entryToCreate.reference,
              receiptNote: entryToCreate.receiptNote ?? '',
              ...(entryToCreate.costCenterId
                ? { costCenterId: toSafeFirestoreId(entryToCreate.costCenterId, '') }
                : {}),
              source: entryToCreate.source,
              status: entryToCreate.status,
              reconciled: entryToCreate.reconciled,
              totalCents: entryToCreate.totalCents,
              lines: entryToCreate.lines,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          payables: [item, ...(prev.payables ?? [])],
          journalEntries: entryToCreate
            ? [entryToCreate, ...prev.journalEntries]
            : prev.journalEntries,
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return { ok: true };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const recordPayablePayment = useCallback(
    async (input: {
      payableId: string;
      paymentDate: string;
      paymentCents: number;
      paymentAccountId: string;
      costCenterId?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = (current.payables ?? []).find((p) => p.id === input.payableId);
      if (!target) return { ok: false, error: 'Payable not found.' };
      const remaining = Math.max(0, target.amountCents - target.paidCents);
      if (remaining <= 0) return { ok: false, error: 'This bill is already fully paid.' };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paymentDate)) {
        return { ok: false, error: 'Please select a valid payment date (YYYY-MM-DD).' };
      }
      const period = input.paymentDate.slice(0, 7);
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed. Pick an open date.` };
      }
      if (!Number.isInteger(input.paymentCents) || input.paymentCents <= 0) {
        return { ok: false, error: 'Payment amount must be greater than zero.' };
      }
      if (input.paymentCents > remaining) {
        return {
          ok: false,
          error: `Payment exceeds remaining balance of ${formatMoney(remaining, current.baseCurrency)}.`,
        };
      }

      const liabilityCode = target.liabilityAccountCode === '2200' ? '2200' : '2100';
      const payableAcc =
        current.accounts.find((a) => a.code === liabilityCode) ??
        current.accounts.find((a) => a.code === '2100');
      const paymentAcc = current.accounts.find((a) => a.id === input.paymentAccountId);
      if (!payableAcc || !paymentAcc) {
        return { ok: false, error: 'Required cash/bank or liability account is missing.' };
      }
      if (!paymentAcc.isCash) {
        return { ok: false, error: 'Payment account must be a cash or bank account.' };
      }

      const lines = buildPayablePaymentLines({
        vendorName: target.vendorName,
        description: target.description,
        paymentCents: input.paymentCents,
        payableAcc,
        paymentAcc,
      });
      const check = validateJournalEntryLines(lines, current.accounts, current.baseCurrency);
      if (!check.valid) {
        return { ok: false, error: check.error ?? 'Could not build balanced payment entry.' };
      }

      const nextPaid = target.paidCents + input.paymentCents;
      const nextStatus: PayableItem['status'] = nextPaid >= target.amountCents ? 'paid' : 'partial';
      const entryId = `je-ap-pay-${target.id}--${Date.now().toString(36)}`;
      const entryNumber = generateEntryNumber(current.journalEntries, period);
      const entry: JournalEntry = {
        id: entryId,
        ownerId,
        entryNumber,
        date: input.paymentDate,
        period,
        memo: `Paid payable to ${target.vendorName}: ${target.description}`.slice(0, 240),
        reference: `APPAY-${target.vendorName}`.slice(0, 64),
        receiptNote: `Paid via ${paymentAcc.code} ${paymentAcc.name}`.slice(0, 300),
        ...(input.costCenterId ? { costCenterId: input.costCenterId } : {}),
        source: 'payable_payment',
        status: 'posted',
        reconciled: false,
        totalCents: input.paymentCents,
        lines,
        createdAt: new Date().toISOString(),
      };

      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'PAY_PAYABLE',
        'Payable',
        target.id,
        `Recorded ${formatMoney(input.paymentCents, current.baseCurrency)} payment to ${target.vendorName} (${nextStatus}).`,
      );

      if (user) {
        const path = `users/${user.uid}/payables/${target.id}`;
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', user.uid, 'payables', target.id), {
            paidCents: nextPaid,
            status: nextStatus,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'journalEntries', entryId), {
            ownerId: user.uid,
            entryNumber: entry.entryNumber,
            date: entry.date,
            period: entry.period,
            memo: entry.memo,
            reference: entry.reference,
            receiptNote: entry.receiptNote ?? '',
            ...(entry.costCenterId ? { costCenterId: toSafeFirestoreId(entry.costCenterId, '') } : {}),
            source: entry.source,
            status: entry.status,
            reconciled: entry.reconciled,
            totalCents: entry.totalCents,
            lines: entry.lines,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          payables: (prev.payables ?? []).map((p) =>
            p.id === target.id ? { ...p, paidCents: nextPaid, status: nextStatus } : p,
          ),
          journalEntries: [entry, ...prev.journalEntries],
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }

      return {
        ok: true,
        message:
          nextStatus === 'paid'
            ? `Paid in full: ${target.vendorName}.`
            : `Recorded partial payment of ${formatMoney(input.paymentCents, current.baseCurrency)} to ${target.vendorName}.`,
      };
    },
    [user, ownerId, isPeriodClosed, generateEntryNumber, makeNextAuditLog, commitLocal],
  );

  const deletePayable = useCallback(
    async (payableId: string): Promise<void> => {
      const current = workspaceRef.current;
      const target = (current.payables ?? []).find((p) => p.id === payableId);
      if (!target) return;
      if (user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'payables', payableId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/payables/${payableId}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          payables: (prev.payables ?? []).filter((p) => p.id !== payableId),
        }));
      }
    },
    [user, commitLocal],
  );

  const syncPayablesToLedger = useCallback(
    async (diffCents: number, period: string, liabilityCode: '2100' | '2200' = '2100'): Promise<StoreActionResult> => {
      if (diffCents === 0) return { ok: true };
      const current = workspaceRef.current;
      if (isPeriodClosed(period)) {
        return { ok: false, error: `${period} is already closed.` };
      }
      const payableAcc =
        current.accounts.find((a) => a.code === liabilityCode) ??
        current.accounts.find((a) => a.code === '2100');
      const equityAcc = current.accounts.find((a) => a.code === '3000');
      if (!payableAcc || !equityAcc) {
        return { ok: false, error: 'Bills Payable (2100) or Owner Equity (3000) account not found.' };
      }
      const absCents = Math.abs(diffCents);
      const date = getDateForPeriodAndDay(period, 1);
      const lines: JournalLine[] =
        diffCents > 0
          ? [
              {
                accountId: equityAcc.id,
                accountCode: equityAcc.code,
                accountName: equityAcc.name,
                debitCents: absCents,
                creditCents: 0,
                memo: 'Sync payables list to ledger',
              },
              {
                accountId: payableAcc.id,
                accountCode: payableAcc.code,
                accountName: payableAcc.name,
                debitCents: 0,
                creditCents: absCents,
                memo: 'Prior unpaid bills balance',
              },
            ]
          : [
              {
                accountId: payableAcc.id,
                accountCode: payableAcc.code,
                accountName: payableAcc.name,
                debitCents: absCents,
                creditCents: 0,
                memo: 'Sync payables list to ledger',
              },
              {
                accountId: equityAcc.id,
                accountCode: equityAcc.code,
                accountName: equityAcc.name,
                debitCents: 0,
                creditCents: absCents,
                memo: 'Reduce payables ledger balance',
              },
            ];
      return createJournalEntry({
        date,
        memo: 'Synced Payables list balance to ledger',
        reference: 'AP-SYNC',
        source: 'payable',
        status: 'posted',
        lines,
      });
    },
    [isPeriodClosed, createJournalEntry],
  );

  const restoreVoidedPayablePayments = useCallback(async (): Promise<StoreActionResult> => {
    const current = workspaceRef.current;
    const rollbacks = findUnappliedVoidedPayableRollbacks({
      entries: current.journalEntries,
      payables: current.payables ?? [],
      accounts: current.accounts,
    });
    if (rollbacks.length === 0) {
      return { ok: false, error: 'No unapplied voided payable payments found.' };
    }
    const totalRestored = rollbacks.reduce((s, r) => s + r.rollbackCents, 0);
    const rollbackMap = new Map(rollbacks.map((r) => [r.payableId, r]));
    const auditLog = makeNextAuditLog(
      current.auditLogs,
      'RESTORE_VOIDED_PAYABLE',
      'Payable',
      rollbacks[0].payableId,
      `Restored ${formatMoney(totalRestored, current.baseCurrency)} from voided payment(s) back to payables.`,
    );
    if (user) {
      const path = `users/${user.uid}/payables/${rollbacks[0].payableId}`;
      try {
        const batch = writeBatch(db);
        for (const rb of rollbacks) {
          batch.update(doc(db, 'users', user.uid, 'payables', rb.payableId), {
            paidCents: rb.nextPaidCents,
            status: rb.nextStatus,
            updatedAt: serverTimestamp(),
          });
        }
        batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
          ownerId: user.uid,
          sequence: auditLog.sequence,
          action: auditLog.action,
          entityType: auditLog.entityType,
          entityId: auditLog.entityId,
          summary: auditLog.summary,
          actorEmail: auditLog.actorEmail,
          previousHash: auditLog.previousHash,
          checksum: auditLog.checksum,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    } else {
      commitLocal((prev) => ({
        ...prev,
        payables: (prev.payables ?? []).map((p) => {
          const rb = rollbackMap.get(p.id);
          return rb ? { ...p, paidCents: rb.nextPaidCents, status: rb.nextStatus } : p;
        }),
        auditLogs: [...prev.auditLogs, auditLog],
      }));
    }
    return {
      ok: true,
      message: `Restored ${formatMoney(totalRestored, current.baseCurrency)} from voided payment(s) back to supplier balance(s).`,
    };
  }, [user, makeNextAuditLog, commitLocal]);

  // --- Contacts Directory ---
  const addContact = useCallback(
    async (input: {
      name: string;
      kind: ContactKind;
      phone?: string;
      email?: string;
      address?: string;
      paymentTerms?: string;
      notes?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const cleanName = input.name.trim().slice(0, 100);
      if (!cleanName) return { ok: false, error: 'Contact name is required.' };
      if ((current.contacts ?? []).some((c) => c.name.toLowerCase() === cleanName.toLowerCase())) {
        return { ok: false, error: 'A contact with that name already exists.' };
      }
      const id = `ct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const item: ContactItem = {
        id,
        ownerId,
        name: cleanName,
        kind: input.kind,
        phone: (input.phone ?? '').trim().slice(0, 40),
        email: (input.email ?? '').trim().slice(0, 160),
        address: (input.address ?? '').trim().slice(0, 200),
        paymentTerms: (input.paymentTerms ?? '').trim().slice(0, 60),
        notes: (input.notes ?? '').trim().slice(0, 200),
        createdAt: new Date().toISOString(),
      };
      const auditLog = makeNextAuditLog(
        current.auditLogs,
        'ADD_CONTACT',
        'Contact',
        id,
        `Added ${input.kind} contact: ${cleanName}.`,
      );
      if (user) {
        const path = `users/${user.uid}/contacts/${id}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', user.uid, 'contacts', id), {
            ownerId: user.uid,
            name: item.name,
            kind: item.kind,
            phone: item.phone,
            email: item.email,
            address: item.address,
            paymentTerms: item.paymentTerms,
            notes: item.notes,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'users', user.uid, 'auditLogs', auditLog.id), {
            ownerId: user.uid,
            sequence: auditLog.sequence,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            summary: auditLog.summary,
            actorEmail: auditLog.actorEmail,
            previousHash: auditLog.previousHash,
            checksum: auditLog.checksum,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          contacts: [...(prev.contacts ?? []), item].sort((a, b) => a.name.localeCompare(b.name)),
          auditLogs: [...prev.auditLogs, auditLog],
        }));
      }
      return { ok: true };
    },
    [user, ownerId, makeNextAuditLog, commitLocal],
  );

  const updateContact = useCallback(
    async (input: {
      id: string;
      name: string;
      kind: ContactKind;
      phone?: string;
      email?: string;
      address?: string;
      paymentTerms?: string;
      notes?: string;
    }): Promise<StoreActionResult> => {
      const current = workspaceRef.current;
      const target = (current.contacts ?? []).find((c) => c.id === input.id);
      if (!target) return { ok: false, error: 'Contact not found.' };
      const cleanName = input.name.trim().slice(0, 100);
      if (!cleanName) return { ok: false, error: 'Contact name is required.' };
      const updated = {
        name: cleanName,
        kind: input.kind,
        phone: (input.phone ?? '').trim().slice(0, 40),
        email: (input.email ?? '').trim().slice(0, 160),
        address: (input.address ?? '').trim().slice(0, 200),
        paymentTerms: (input.paymentTerms ?? '').trim().slice(0, 60),
        notes: (input.notes ?? '').trim().slice(0, 200),
      };
      if (user) {
        const path = `users/${user.uid}/contacts/${target.id}`;
        try {
          await updateDoc(doc(db, 'users', user.uid, 'contacts', target.id), {
            ...updated,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          contacts: (prev.contacts ?? []).map((c) =>
            c.id === target.id ? { ...c, ...updated } : c,
          ),
        }));
      }
      return { ok: true };
    },
    [user, commitLocal],
  );

  const deleteContact = useCallback(
    async (id: string): Promise<void> => {
      if (user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'contacts', id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/contacts/${id}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          contacts: (prev.contacts ?? []).filter((c) => c.id !== id),
        }));
      }
    },
    [user, commitLocal],
  );

  // --- Quick Entry Templates ---
  const addEntryTemplate = useCallback(
    async (input: {
      name: string;
      mode: EntryTemplateMode;
      memo: string;
      amountCents: number;
      categoryAccountId: string;
      paymentAccountId: string;
      costCenterId?: string;
      reference?: string;
    }): Promise<StoreActionResult> => {
      const cleanName = input.name.trim().slice(0, 80);
      if (!cleanName) return { ok: false, error: 'Please enter a template name.' };
      const id = `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const item: EntryTemplate = {
        id,
        ownerId,
        name: cleanName,
        mode: input.mode,
        memo: input.memo.trim().slice(0, 240),
        amountCents: Math.max(0, Math.round(input.amountCents || 0)),
        categoryAccountId: input.categoryAccountId.slice(0, 128),
        paymentAccountId: input.paymentAccountId.slice(0, 128),
        costCenterId: (input.costCenterId ?? '').trim(),
        reference: (input.reference ?? '').trim().slice(0, 64),
        createdAt: new Date().toISOString(),
      };
      if (user) {
        const path = `users/${user.uid}/entryTemplates/${id}`;
        try {
          await setDoc(doc(db, 'users', user.uid, 'entryTemplates', id), {
            ownerId: user.uid,
            name: item.name,
            mode: item.mode,
            memo: item.memo,
            amountCents: item.amountCents,
            categoryAccountId: item.categoryAccountId,
            paymentAccountId: item.paymentAccountId,
            costCenterId: item.costCenterId ? toSafeFirestoreId(item.costCenterId, '') : '',
            reference: item.reference,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          entryTemplates: [...(prev.entryTemplates ?? []), item].sort((a, b) =>
            a.name.localeCompare(b.name),
          ),
        }));
      }
      return { ok: true, message: `Saved template "${cleanName}".` };
    },
    [user, ownerId, commitLocal],
  );

  const deleteEntryTemplate = useCallback(
    async (id: string): Promise<void> => {
      if (user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'entryTemplates', id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/entryTemplates/${id}`);
        }
      } else {
        commitLocal((prev) => ({
          ...prev,
          entryTemplates: (prev.entryTemplates ?? []).filter((t) => t.id !== id),
        }));
      }
    },
    [user, commitLocal],
  );

  return {
    authReady,
    user,
    cloudLoading,
    syncingLocal,
    clearingData,
    authError,
    cloudError,
    localSyncSummary,
    workspace,
    isPeriodClosed,
    createJournalEntry,
    updateJournalEntry,
    postDraftEntry,
    voidAndReverseEntry,
    addAccount,
    updateAccountName,
    toggleAccountActive,
    upsertBudget,
    deleteBudget,
    copyBudgetsFromPreviousPeriod,
    addRecurringBill,
    recordRecurringBill,
    deleteRecurringBill,
    runAutoReconcileAction,
    createAdjustmentForBankItem,
    importBankCsvLines,
    closeAccountingPeriod,
    recordReportExport,
    setCurrency,
    addFixedAsset,
    updateFixedAsset,
    sellOrDisposeFixedAsset,
    postMonthlyDepreciation,
    deleteFixedAsset,
    addInventoryItem,
    updateInventoryCount,
    sellOrUseInventoryItem,
    deleteInventoryItem,
    syncInventoryToLedger,
    addReceivable,
    recordReceivablePayment,
    recordSplitReceivablePayment,
    deleteReceivable,
    syncReceivablesToLedger,
    restoreVoidedReceivablePayments,
    addInstallmentPlan,
    postInstallmentDueToReceivables,
    toggleInstallmentPlanActive,
    deleteInstallmentPlan,
    addCostCenter,
    updateCostCenter,
    toggleCostCenterActive,
    deleteCostCenter,
    addPayable,
    recordPayablePayment,
    deletePayable,
    syncPayablesToLedger,
    restoreVoidedPayablePayments,
    addContact,
    updateContact,
    deleteContact,
    addEntryTemplate,
    deleteEntryTemplate,
    syncLocalDataToCloud,
    restoreWorkspaceBackup,
    loginWithGoogle,
    logout,
    clearAllData,
  };
}
