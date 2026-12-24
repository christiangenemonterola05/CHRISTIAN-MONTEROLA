import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  Cloud,
  CloudOff,
  Download,
  FileSpreadsheet,
  FolderKanban,
  Keyboard,
  LayoutDashboard,
  ListTree,
  LogIn,
  LogOut,
  Menu,
  Package,
  PieChart,
  Plus,
  Receipt,
  RotateCcw,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  buildRollingPeriods,
  computeBalanceSheet,
  computeBudgetProgress,
  computeCashFlowStatement,
  computeIncomeStatement,
  computeMonthlyTrends,
  computeRealTimeCashOutflowCents,
  computeTrialBalance,
  formatPeriodLabel,
  getCurrentPeriod,
} from './accounting/engine';
import { getRecentAccountIds } from './accounting/accountSearch';
import { buildWorkspaceBackupPayload } from './accounting/syncHelpers';
import type { CurrencyCode, JournalEntry } from './accounting/types';
import { AssetsInventoryView } from './components/AssetsInventoryView';
import { BudgetsView } from './components/BudgetsView';
import { ChartOfAccountsView } from './components/ChartOfAccountsView';
import { DirectoryCostCentersView } from './components/DirectoryCostCentersView';
import { LedgerView } from './components/LedgerView';
import { NewEntryModal } from './components/NewEntryModal';
import { OverviewView, type WorkspaceTab } from './components/OverviewView';
import { PayablesView } from './components/PayablesView';
import { ReceivablesView } from './components/ReceivablesView';
import { ReconciliationView } from './components/ReconciliationView';
import { StatementsView } from './components/StatementsView';
import { useLedgerStore } from './state/useLedgerStore';
import { downloadJsonReport } from './utils/exportReports';

const CURRENCY_OPTIONS: { code: CurrencyCode; label: string }[] = [
  { code: 'PHP', label: 'PHP (₱)' },
  { code: 'USD', label: 'USD ($)' },
  { code: 'EUR', label: 'EUR (€)' },
  { code: 'GBP', label: 'GBP (£)' },
  { code: 'CAD', label: 'CAD (C$)' },
  { code: 'AUD', label: 'AUD (A$)' },
];

const NAV_ITEMS: { id: WorkspaceTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'ledger', label: 'Transactions', icon: BookOpen },
  { id: 'accounts', label: 'Chart of Accounts', icon: ListTree },
  { id: 'assets', label: 'Assets & Inventory', icon: Package },
  { id: 'receivables', label: 'Receivables', icon: Users },
  { id: 'payables', label: 'Payables', icon: Receipt },
  { id: 'budgets', label: 'Budgets', icon: PieChart },
  { id: 'reconciliation', label: 'Reconciliation', icon: CheckSquare },
  { id: 'statements', label: 'Reports', icon: FileSpreadsheet },
  { id: 'directory', label: 'Contacts & Cost Centers', icon: FolderKanban },
];

export default function App() {
  const {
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
  } = useLedgerStore();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [activePeriod, setActivePeriod] = useState<string>(() => getCurrentPeriod());
  const [ledgerAccountFilter, setLedgerAccountFilter] = useState<string | null>(null);
  const [budgetCostCenterFilter, setBudgetCostCenterFilter] = useState<string>('');
  const [cashOutflowOnly, setCashOutflowOnly] = useState(false);
  const [newEntryOpen, setNewEntryOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<JournalEntry | null>(null);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const gChordTimerRef = useRef<number | null>(null);
  const gChordActiveRef = useRef(false);

  useEffect(() => {
    const clearChord = () => {
      gChordActiveRef.current = false;
      if (gChordTimerRef.current !== null) {
        window.clearTimeout(gChordTimerRef.current);
        gChordTimerRef.current = null;
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearChord();
        if (shortcutsHelpOpen) {
          setShortcutsHelpOpen(false);
          return;
        }
        if (newEntryOpen) {
          setNewEntryOpen(false);
          setEditingEntry(null);
          return;
        }
        if (mobileMenuOpen) {
          setMobileMenuOpen(false);
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        clearChord();
        setShortcutsHelpOpen((prev) => !prev);
        return;
      }

      const lower = e.key.toLowerCase();

      if (gChordActiveRef.current) {
        clearChord();
        const tabMap: Record<string, WorkspaceTab> = {
          o: 'overview',
          t: 'ledger',
          a: 'accounts',
          r: 'receivables',
          p: 'payables',
          b: 'budgets',
          s: 'statements',
          c: 'directory',
        };
        const nextTab = tabMap[lower];
        if (nextTab) {
          e.preventDefault();
          setActiveTab(nextTab);
          setMobileMenuOpen(false);
        }
        return;
      }

      if (lower === 'g') {
        e.preventDefault();
        gChordActiveRef.current = true;
        gChordTimerRef.current = window.setTimeout(clearChord, 1000);
        return;
      }

      if (lower === 'n') {
        e.preventDefault();
        setEditingEntry(null);
        setNewEntryOpen(true);
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        setActiveTab('ledger');
        setMobileMenuOpen(false);
        window.setTimeout(() => {
          const el = document.getElementById('ledger-search-input');
          if (el instanceof HTMLInputElement) {
            el.focus();
            el.select();
          }
        }, 0);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearChord();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [newEntryOpen, shortcutsHelpOpen, mobileMenuOpen]);

  const handleDownloadBackup = () => {
    const payload = buildWorkspaceBackupPayload(workspace);
    const today = new Date().toISOString().slice(0, 10);
    downloadJsonReport(`GitBooks_Backup_${today}.json`, payload);
    setBackupFeedback({ ok: true, text: `Downloaded backup (${today}).` });
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = await restoreWorkspaceBackup(text);
      if (!res.ok) {
        setBackupFeedback({ ok: false, text: res.error ?? 'Could not restore backup file.' });
      } else {
        setBackupFeedback({ ok: true, text: res.message ?? 'Workspace restored from backup.' });
      }
    } catch {
      setBackupFeedback({ ok: false, text: 'Could not read the selected backup file.' });
    }
  };

  const availablePeriods = useMemo(() => {
    const set = new Set<string>(buildRollingPeriods());
    set.add('2026-09');
    for (const e of workspace.journalEntries) set.add(e.period);
    for (const b of workspace.budgets) set.add(b.period);
    for (const r of workspace.reconciliationItems) set.add(r.period);
    for (const c of workspace.closedPeriods) set.add(c.period);
    for (const ar of workspace.receivables ?? []) {
      if (/^\d{4}-\d{2}/.test(ar.issueDate)) set.add(ar.issueDate.slice(0, 7));
    }
    for (const ap of workspace.payables ?? []) {
      if (/^\d{4}-\d{2}/.test(ap.issueDate)) set.add(ap.issueDate.slice(0, 7));
    }
    set.add(activePeriod);
    return Array.from(set).sort();
  }, [
    workspace.journalEntries,
    workspace.budgets,
    workspace.reconciliationItems,
    workspace.closedPeriods,
    workspace.receivables,
    workspace.payables,
    activePeriod,
  ]);

  const pnl = useMemo(
    () => computeIncomeStatement(workspace.accounts, workspace.journalEntries, activePeriod),
    [workspace.accounts, workspace.journalEntries, activePeriod],
  );

  const balanceSheet = useMemo(
    () => computeBalanceSheet(workspace.accounts, workspace.journalEntries, activePeriod),
    [workspace.accounts, workspace.journalEntries, activePeriod],
  );

  const trialBalance = useMemo(
    () =>
      computeTrialBalance(workspace.accounts, workspace.journalEntries, {
        upToPeriod: activePeriod,
      }),
    [workspace.accounts, workspace.journalEntries, activePeriod],
  );

  const cashFlow = useMemo(
    () => computeCashFlowStatement(workspace.accounts, workspace.journalEntries, activePeriod),
    [workspace.accounts, workspace.journalEntries, activePeriod],
  );

  const trends = useMemo(
    () => computeMonthlyTrends(workspace.accounts, workspace.journalEntries, availablePeriods),
    [workspace.accounts, workspace.journalEntries, availablePeriods],
  );

  const recentAccountIds = useMemo(
    () => getRecentAccountIds(workspace.journalEntries, 6),
    [workspace.journalEntries],
  );

  const realTimeCashOutflowCents = useMemo(
    () =>
      computeRealTimeCashOutflowCents(
        workspace.accounts,
        workspace.journalEntries,
        activePeriod,
      ),
    [workspace.accounts, workspace.journalEntries, activePeriod],
  );

  const budgets = useMemo(
    () =>
      computeBudgetProgress(
        workspace.budgets,
        workspace.accounts,
        workspace.journalEntries,
        activePeriod,
        {
          cashOutflowOnly,
          costCenterId: budgetCostCenterFilter || undefined,
        },
      ),
    [
      workspace.budgets,
      workspace.accounts,
      workspace.journalEntries,
      activePeriod,
      cashOutflowOnly,
      budgetCostCenterFilter,
    ],
  );

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];
  const periodClosed = isPeriodClosed(activePeriod);

  const handleNavigate = (tab: WorkspaceTab, filterAccountId?: string) => {
    setActiveTab(tab);
    setLedgerAccountFilter(filterAccountId ?? null);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#0A0E14] text-[#E6EDF3] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:sticky lg:top-0 lg:h-screen w-64 shrink-0 flex-col bg-[#0D1219] border-r border-[#1E2736]">
        <div className="h-14 px-5 flex items-center border-b border-[#1E2736]">
          <span className="text-base font-bold tracking-tight font-display text-[#E6EDF3] whitespace-nowrap">
            GitBooks
          </span>
        </div>

        <nav aria-label="Primary workspace navigation" className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#161E2B] text-emerald-400 border border-[#242E3F]'
                    : 'text-[#8B949E] hover:text-[#E6EDF3] hover:bg-[#131924] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Auth & Cloud Sync Panel */}
        <div className="p-4 border-t border-[#1E2736] space-y-3">
          {user ? (
            <div className="space-y-2.5">
              <div className="text-xs">
                <div className="text-[#E6EDF3] font-medium truncate">
                  {user.displayName || 'Account Holder'}
                </div>
                <div className="text-[11px] font-mono text-[#6E7681] truncate">{user.email}</div>
                <div className="text-[11px] font-mono text-emerald-400 mt-1">
                  {cloudLoading ? 'Syncing online...' : 'Saved Online'}
                </div>
              </div>
              <button
                type="button"
                onClick={logout}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#8B949E] hover:text-[#E6EDF3] border border-[#242E3F] hover:bg-[#161E2B] rounded transition-colors whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="text-xs">
                <div className="text-[#E6EDF3] font-medium">Saved on This Device</div>
                <div className="text-[11px] text-[#6E7681] mt-0.5">
                  Sign in with Google to save your data online across devices.
                </div>
              </div>
              <button
                type="button"
                onClick={loginWithGoogle}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#2B374B] rounded transition-colors whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign in with Google
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[#1E2736]">
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded transition-colors whitespace-nowrap"
            >
              <Download className="w-3 h-3" />
              Backup
            </button>
            <button
              type="button"
              disabled={clearingData}
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Upload className="w-3 h-3" />
              Restore
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShortcutsHelpOpen(true)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11px] text-[#8B949E] hover:text-[#E6EDF3] bg-[#11161F] border border-[#1E2736] hover:border-[#242E3F] rounded transition-colors whitespace-nowrap"
          >
            <Keyboard className="w-3 h-3" />
            Shortcuts (?)
          </button>

          {!confirmClear ? (
            <button
              type="button"
              disabled={clearingData}
              onClick={() => setConfirmClear(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11px] text-[#6E7681] hover:text-red-300 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <RotateCcw className="w-3 h-3" />
              {clearingData ? 'Clearing Data...' : 'Clear All Data'}
            </button>
          ) : (
            <div className="space-y-1.5">
              <div className="text-[11px] text-[#8B949E]">
                Delete all entries, budgets, receivables, assets, and stock?
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={clearingData}
                  onClick={async () => {
                    await clearAllData();
                    setConfirmClear(false);
                  }}
                  className="flex-1 px-2 py-1 text-[11px] font-medium text-red-300 bg-red-950/50 border border-red-800/60 hover:bg-red-900/50 rounded disabled:opacity-50"
                >
                  {clearingData ? 'Clearing...' : 'Confirm Clear'}
                </button>
                <button
                  type="button"
                  disabled={clearingData}
                  onClick={() => setConfirmClear(false)}
                  className="px-2 py-1 text-[11px] text-[#8B949E] border border-[#242E3F] rounded hover:text-[#E6EDF3] disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {authError && (
            <div role="alert" className="text-[11px] text-red-400 break-words">
              {authError}
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] bg-[#0D1219] border-r border-[#1E2736] flex flex-col">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#1E2736]">
              <span className="text-base font-bold font-display text-[#E6EDF3]">
                GitBooks
              </span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-[#8B949E] hover:text-[#E6EDF3]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav aria-label="Mobile workspace navigation" className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-xs font-medium rounded-md ${
                      isActive
                        ? 'bg-[#161E2B] text-emerald-400 border border-[#242E3F]'
                        : 'text-[#8B949E] hover:text-[#E6EDF3]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-[#1E2736] space-y-2.5">
              {user ? (
                <>
                  <div className="text-xs">
                    <div className="text-[#E6EDF3] font-medium truncate">
                      {user.displayName || 'Account Holder'}
                    </div>
                    <div className="text-[11px] font-mono text-[#6E7681] truncate">{user.email}</div>
                    <div className="text-[11px] font-mono text-emerald-400 mt-0.5">
                      {cloudLoading ? 'Syncing online...' : 'Saved Online'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={logout}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#8B949E] border border-[#242E3F] rounded"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </>
              ) : (
                <>
                  <div className="text-[11px] text-[#6E7681]">
                    Saved on this browser only. Sign in to view your data on your phone and other browsers.
                  </div>
                  <button
                    type="button"
                    onClick={loginWithGoogle}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6EDF3] bg-[#18202C] border border-[#2B374B] rounded"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    Sign in with Google
                  </button>
                </>
              )}
              <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[#1E2736]">
                <button
                  type="button"
                  onClick={handleDownloadBackup}
                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[#E6EDF3] bg-[#18202C] border border-[#242E3F] rounded whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  Backup
                </button>
                <button
                  type="button"
                  disabled={clearingData}
                  onClick={() => restoreInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[#E6EDF3] bg-[#18202C] border border-[#242E3F] rounded whitespace-nowrap disabled:opacity-50"
                >
                  <Upload className="w-3 h-3" />
                  Restore
                </button>
              </div>
              {!confirmClear ? (
                <button
                  type="button"
                  disabled={clearingData}
                  onClick={() => setConfirmClear(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11px] text-[#6E7681] hover:text-red-300 transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  {clearingData ? 'Clearing Data...' : 'Clear All Data'}
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={clearingData}
                    onClick={async () => {
                      await clearAllData();
                      setConfirmClear(false);
                    }}
                    className="flex-1 px-2 py-1 text-[11px] font-medium text-red-300 bg-red-950/50 border border-red-800/60 rounded disabled:opacity-50"
                  >
                    {clearingData ? 'Clearing...' : 'Confirm Clear'}
                  </button>
                  <button
                    type="button"
                    disabled={clearingData}
                    onClick={() => setConfirmClear(false)}
                    className="px-2 py-1 text-[11px] text-[#8B949E] border border-[#242E3F] rounded"
                  >
                    Cancel
                  </button>
                </div>
              )}
              {(authError || cloudError) && (
                <div role="alert" className="text-[11px] text-red-400 break-words">
                  {authError || cloudError}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 px-3 sm:px-6 bg-[#0D1219] border-b border-[#1E2736] flex items-center justify-between gap-2 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 -ml-1 text-[#8B949E] hover:text-[#E6EDF3] shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
              <span className="text-[#6E7681] hidden sm:inline whitespace-nowrap">
                GitBooks
              </span>
              <span className="text-[#6E7681] hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold font-display text-[#E6EDF3] truncate">
                {activeNavMeta.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {user ? (
              <span
                title={`Signed in as ${user.email || 'Google user'}`}
                className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 text-xs font-mono text-emerald-400 bg-[#0A0E14] border border-[#1E2736] rounded whitespace-nowrap"
              >
                <Cloud className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">
                  {cloudLoading ? 'Syncing...' : 'Synced'}
                </span>
              </span>
            ) : (
              <button
                type="button"
                onClick={loginWithGoogle}
                aria-label="Sign In"
                title="Data is saved on this browser only. Sign in with Google to sync across your phone and other browsers."
                className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 text-xs font-medium text-amber-300 bg-[#0A0E14] hover:bg-[#161E2B] border border-amber-800/60 rounded transition-colors whitespace-nowrap shrink-0"
              >
                <CloudOff className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">Device Only · Sign In</span>
                <span className="hidden sm:inline md:hidden">Sign In</span>
              </button>
            )}

            <select
              aria-label="Select month"
              value={activePeriod}
              onChange={(e) => setActivePeriod(e.target.value)}
              className="px-2 sm:px-2.5 py-1.5 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
            >
              {availablePeriods.map((p) => (
                <option key={p} value={p}>
                  {formatPeriodLabel(p)}
                </option>
              ))}
            </select>

            <select
              aria-label="Currency"
              value={workspace.baseCurrency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="hidden sm:block px-2.5 py-1.5 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
            >
              {CURRENCY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setNewEntryOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 sm:px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
              <span className="hidden sm:inline">Entry</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-4">
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleRestoreFile}
            className="hidden"
            aria-label="Restore backup JSON file"
          />

          {backupFeedback && (
            <div
              role={backupFeedback.ok ? 'status' : 'alert'}
              className={`px-4 py-2.5 text-xs rounded-lg border flex items-center justify-between gap-2 ${
                backupFeedback.ok
                  ? 'text-emerald-200 bg-emerald-950/40 border-emerald-800/60'
                  : 'text-red-200 bg-red-950/50 border-red-800/70'
              }`}
            >
              <span>{backupFeedback.text}</span>
              <button
                type="button"
                onClick={() => setBackupFeedback(null)}
                className="text-xs text-[#8B949E] hover:text-[#E6EDF3]"
              >
                Dismiss
              </button>
            </div>
          )}

          {(authError || cloudError) && (
            <div
              role="alert"
              className="px-4 py-3 text-xs text-red-200 bg-red-950/50 border border-red-800/70 rounded-lg flex flex-wrap items-center justify-between gap-2"
            >
              <span>{authError || cloudError}</span>
            </div>
          )}

          {!user && localSyncSummary.totalCount > 0 && (
            <div className="px-4 py-3 text-xs bg-[#11161F] border border-amber-800/60 rounded-lg flex flex-wrap items-center justify-between gap-3">
              <div className="text-[#E6EDF3]">
                <span className="font-medium text-amber-300">Saved on this browser only:</span>{' '}
                You have {localSyncSummary.totalCount} item{localSyncSummary.totalCount === 1 ? '' : 's'} on this device. Sign in with Google to view and sync your data on your phone and other browsers.
              </div>
              <button
                type="button"
                onClick={loginWithGoogle}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign in with Google
              </button>
            </div>
          )}

          {user && localSyncSummary.totalCount > 0 && (
            <div className="px-4 py-3 text-xs bg-[#11161F] border border-emerald-800/60 rounded-lg flex flex-wrap items-center justify-between gap-3">
              <div className="text-[#E6EDF3]">
                You have{' '}
                <span className="font-mono font-semibold text-emerald-400">
                  {localSyncSummary.totalCount}
                </span>{' '}
                item{localSyncSummary.totalCount === 1 ? '' : 's'} saved on this browser from before signing in. Upload them to your online account?
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={syncingLocal}
                  onClick={() => syncLocalDataToCloud('merge')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded whitespace-nowrap disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {syncingLocal ? 'Uploading...' : 'Upload to Online Account'}
                </button>
                <button
                  type="button"
                  disabled={syncingLocal}
                  onClick={() => syncLocalDataToCloud('discard')}
                  className="px-3 py-1.5 text-xs text-[#8B949E] hover:text-[#E6EDF3] border border-[#242E3F] rounded whitespace-nowrap disabled:opacity-50"
                >
                  Discard Local Copy
                </button>
              </div>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              period={activePeriod}
              currency={workspace.baseCurrency}
              isPeriodClosed={periodClosed}
              accounts={workspace.accounts}
              pnl={pnl}
              balanceSheet={balanceSheet}
              cashFlow={cashFlow}
              trialBalance={trialBalance}
              trends={trends}
              budgets={budgets}
              realTimeCashOutflowCents={realTimeCashOutflowCents}
              entries={workspace.journalEntries}
              reconciliationItems={workspace.reconciliationItems}
              receivables={workspace.receivables ?? []}
              payables={workspace.payables ?? []}
              recurringBills={workspace.recurringBills ?? []}
              onNavigate={handleNavigate}
              onSelectPeriod={setActivePeriod}
              onOpenNewEntry={() => setNewEntryOpen(true)}
            />
          )}

          {activeTab === 'ledger' && (
            <LedgerView
              entries={workspace.journalEntries}
              accounts={workspace.accounts}
              costCenters={workspace.costCenters ?? []}
              currency={workspace.baseCurrency}
              activePeriod={activePeriod}
              isPeriodClosed={isPeriodClosed}
              initialAccountFilter={ledgerAccountFilter}
              onClearAccountFilter={() => setLedgerAccountFilter(null)}
              onPostDraft={postDraftEntry}
              onVoidAndReverse={voidAndReverseEntry}
              onEditEntry={(entry) => {
                setEditingEntry(entry);
                setNewEntryOpen(true);
              }}
              onOpenNewEntry={() => {
                setEditingEntry(null);
                setNewEntryOpen(true);
              }}
              onRecordExport={recordReportExport}
            />
          )}

          {activeTab === 'accounts' && (
            <ChartOfAccountsView
              accounts={workspace.accounts}
              trialBalance={trialBalance}
              currency={workspace.baseCurrency}
              onAddAccount={addAccount}
              onUpdateAccountName={updateAccountName}
              onToggleActive={toggleAccountActive}
            />
          )}

          {activeTab === 'assets' && (
            <AssetsInventoryView
              currency={workspace.baseCurrency}
              activePeriod={activePeriod}
              accounts={workspace.accounts}
              trialBalance={trialBalance}
              fixedAssets={workspace.fixedAssets}
              inventoryItems={workspace.inventoryItems}
              onAddFixedAsset={addFixedAsset}
              onUpdateFixedAsset={updateFixedAsset}
              onSellOrDisposeFixedAsset={sellOrDisposeFixedAsset}
              onPostMonthlyDepreciation={postMonthlyDepreciation}
              onDeleteFixedAsset={deleteFixedAsset}
              onAddInventoryItem={addInventoryItem}
              onUpdateInventoryCount={updateInventoryCount}
              onSellOrUseInventoryItem={sellOrUseInventoryItem}
              onDeleteInventoryItem={deleteInventoryItem}
              onSyncInventoryToLedger={syncInventoryToLedger}
            />
          )}

          {activeTab === 'receivables' && (
            <ReceivablesView
              currency={workspace.baseCurrency}
              activePeriod={activePeriod}
              accounts={workspace.accounts}
              journalEntries={workspace.journalEntries}
              trialBalance={trialBalance}
              receivables={workspace.receivables ?? []}
              contacts={workspace.contacts ?? []}
              onAddReceivable={addReceivable}
              onRecordPayment={recordReceivablePayment}
              onRecordSplitPayment={recordSplitReceivablePayment}
              onDeleteReceivable={deleteReceivable}
              onSyncReceivablesToLedger={syncReceivablesToLedger}
              onRestoreVoidedPayments={restoreVoidedReceivablePayments}
              installmentPlans={workspace.installmentPlans ?? []}
              onAddInstallmentPlan={addInstallmentPlan}
              onPostInstallmentDue={postInstallmentDueToReceivables}
              onToggleInstallmentActive={toggleInstallmentPlanActive}
              onDeleteInstallmentPlan={deleteInstallmentPlan}
            />
          )}

          {activeTab === 'payables' && (
            <PayablesView
              currency={workspace.baseCurrency}
              activePeriod={activePeriod}
              accounts={workspace.accounts}
              journalEntries={workspace.journalEntries}
              trialBalance={trialBalance}
              payables={workspace.payables ?? []}
              contacts={workspace.contacts ?? []}
              costCenters={workspace.costCenters ?? []}
              onAddPayable={addPayable}
              onRecordPayment={recordPayablePayment}
              onDeletePayable={deletePayable}
              onSyncPayablesToLedger={syncPayablesToLedger}
              onRestoreVoidedPayments={restoreVoidedPayablePayments}
            />
          )}

          {activeTab === 'budgets' && (
            <BudgetsView
              period={activePeriod}
              currency={workspace.baseCurrency}
              accounts={workspace.accounts}
              costCenters={workspace.costCenters ?? []}
              costCenterFilter={budgetCostCenterFilter}
              onCostCenterFilterChange={setBudgetCostCenterFilter}
              budgets={budgets}
              recurringBills={workspace.recurringBills ?? []}
              realTimeCashOutflowCents={realTimeCashOutflowCents}
              cashOutflowOnly={cashOutflowOnly}
              onToggleCashOutflowOnly={setCashOutflowOnly}
              onUpsertBudget={upsertBudget}
              onDeleteBudget={deleteBudget}
              onCopyFromPreviousMonth={copyBudgetsFromPreviousPeriod}
              onAddRecurringBill={addRecurringBill}
              onRecordRecurringBill={recordRecurringBill}
              onDeleteRecurringBill={deleteRecurringBill}
            />
          )}

          {activeTab === 'reconciliation' && (
            <ReconciliationView
              period={activePeriod}
              currency={workspace.baseCurrency}
              accounts={workspace.accounts}
              entries={workspace.journalEntries}
              items={workspace.reconciliationItems}
              onRunAutoReconcile={runAutoReconcileAction}
              onCreateAdjustment={createAdjustmentForBankItem}
              onImportCsv={importBankCsvLines}
            />
          )}

          {activeTab === 'statements' && (
            <StatementsView
              period={activePeriod}
              currency={workspace.baseCurrency}
              isPeriodClosed={periodClosed}
              accounts={workspace.accounts}
              entries={workspace.journalEntries}
              costCenters={workspace.costCenters ?? []}
              receivables={workspace.receivables ?? []}
              payables={workspace.payables ?? []}
              pnl={pnl}
              balanceSheet={balanceSheet}
              trialBalance={trialBalance}
              cashFlow={cashFlow}
              onClosePeriod={closeAccountingPeriod}
              onRecordExport={recordReportExport}
            />
          )}

          {activeTab === 'directory' && (
            <DirectoryCostCentersView
              costCenters={workspace.costCenters ?? []}
              contacts={workspace.contacts ?? []}
              onAddCostCenter={addCostCenter}
              onUpdateCostCenter={updateCostCenter}
              onToggleCostCenterActive={toggleCostCenterActive}
              onDeleteCostCenter={deleteCostCenter}
              onAddContact={addContact}
              onUpdateContact={updateContact}
              onDeleteContact={deleteContact}
            />
          )}
        </main>
      </div>

      <NewEntryModal
        open={newEntryOpen}
        onClose={() => {
          setNewEntryOpen(false);
          setEditingEntry(null);
        }}
        accounts={workspace.accounts}
        costCenters={workspace.costCenters ?? []}
        entryTemplates={workspace.entryTemplates ?? []}
        entries={workspace.journalEntries}
        recentAccountIds={recentAccountIds}
        currency={workspace.baseCurrency}
        defaultPeriod={activePeriod}
        editingEntry={editingEntry}
        onSubmit={createJournalEntry}
        onUpdate={updateJournalEntry}
        onSaveTemplate={addEntryTemplate}
        onDeleteTemplate={deleteEntryTemplate}
      />

      {shortcutsHelpOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setShortcutsHelpOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard shortcuts"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#11161F] border border-[#242E3F] rounded-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[#1E2736] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-emerald-400" />
                <h2 className="text-sm font-semibold font-display text-[#E6EDF3]">
                  Keyboard Shortcuts
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close shortcuts help"
                onClick={() => setShortcutsHelpOpen(false)}
                className="p-1 text-[#8B949E] hover:text-[#E6EDF3]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="space-y-2">
                <div className="text-[11px] font-medium uppercase tracking-wider text-[#6E7681]">
                  Quick Actions
                </div>
                {[
                  ['N', 'New transaction entry'],
                  ['/', 'Search Transactions'],
                  ['?', 'Toggle this shortcuts help'],
                  ['Esc', 'Close open dialog or drawer'],
                ].map(([key, desc]) => (
                  <div key={key} className="flex items-center justify-between py-1 border-b border-[#1A2230] last:border-b-0">
                    <span className="text-[#C9D1D9]">{desc}</span>
                    <kbd className="px-2 py-0.5 font-mono text-[11px] text-emerald-300 bg-[#0A0E14] border border-[#242E3F] rounded">
                      {key}
                    </kbd>
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <div className="text-[11px] font-medium uppercase tracking-wider text-[#6E7681]">
                  Navigation (press G, then key)
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  {[
                    ['G O', 'Overview'],
                    ['G T', 'Transactions'],
                    ['G R', 'Receivables'],
                    ['G P', 'Payables'],
                    ['G B', 'Budgets'],
                    ['G S', 'Reports'],
                    ['G A', 'Accounts'],
                    ['G C', 'Contacts & CC'],
                  ].map(([key, desc]) => (
                    <div key={key} className="flex items-center justify-between gap-2">
                      <span className="text-[#8B949E] truncate">{desc}</span>
                      <kbd className="px-1.5 py-0.5 font-mono text-[10px] text-[#E6EDF3] bg-[#0A0E14] border border-[#242E3F] rounded shrink-0">
                        {key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
