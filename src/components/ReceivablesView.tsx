import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Check,
  CheckCircle2,
  Copy,
  History,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  computeClientReceivableBalances,
  computeReceivableSummary,
  extractReceivableActivity,
  findUnappliedVoidedPaymentRollbacks,
  formatMoney,
  getDefaultDateForPeriod,
  isReceivableOverdue,
  parseMoneyToCents,
} from '../accounting/engine';
import {
  computeFifoPaymentAllocation,
  computeMonthlyReceivableDeficits,
  formatMonthLabel,
  getReceivableMonthKey,
} from '../accounting/receivableMonthly';
import { buildOverdueReminderMessage } from '../accounting/smartFeatures';
import { InstallmentsSection } from './InstallmentsSection';
import { MonthlyDeficitsSection } from './MonthlyDeficitsSection';
import type {
  Account,
  ContactItem,
  CurrencyCode,
  InstallmentPlan,
  JournalEntry,
  ReceivableActivityKind,
  ReceivableItem,
  TrialBalanceReport,
} from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';

interface ReceivablesViewProps {
  currency: CurrencyCode;
  activePeriod: string;
  accounts: Account[];
  journalEntries: JournalEntry[];
  trialBalance: TrialBalanceReport;
  receivables: ReceivableItem[];
  contacts?: ContactItem[];
  onAddReceivable: (input: {
    clientName: string;
    description: string;
    issueDate: string;
    dueDate?: string;
    amountCents: number;
    notes?: string;
    alsoPostEntry?: boolean;
    creditAccountId?: string;
  }) => Promise<StoreActionResult>;
  onRecordPayment: (input: {
    receivableId: string;
    date: string;
    paymentCents: number;
    depositAccountId: string;
    note?: string;
  }) => Promise<StoreActionResult>;
  onRecordSplitPayment?: (input: {
    clientKey: string;
    date: string;
    totalPaymentCents: number;
    depositAccountId: string;
    note?: string;
  }) => Promise<StoreActionResult>;
  onDeleteReceivable: (receivableId: string) => Promise<void>;
  onSyncReceivablesToLedger: (
    date: string,
    offsetAccountId: string,
    diffCents: number,
  ) => Promise<StoreActionResult>;
  onRestoreVoidedPayments?: () => Promise<StoreActionResult>;
  installmentPlans?: InstallmentPlan[];
  onAddInstallmentPlan?: (input: {
    clientName: string;
    itemName: string;
    startMonth: string;
    totalMonths: number;
    monthlyAmountCents: number;
    monthsPaidBeforeStart: number;
    dueDay: number;
    notes?: string;
  }) => Promise<StoreActionResult>;
  onPostInstallmentDue?: (
    planId: string,
    period: string,
    alsoPostEntry: boolean,
  ) => Promise<StoreActionResult>;
  onToggleInstallmentActive?: (planId: string) => Promise<void>;
  onDeleteInstallmentPlan?: (planId: string) => Promise<void>;
}

type StatusFilter = 'all' | 'open' | 'paid' | 'overdue';
type ReceivableEntryMode = 'lent' | 'invoice' | 'starting';
type HistoryKindFilter = 'all' | ReceivableActivityKind;

export const ReceivablesView: React.FC<ReceivablesViewProps> = ({
  currency,
  activePeriod,
  accounts,
  journalEntries,
  trialBalance,
  receivables,
  contacts = [],
  onAddReceivable,
  onRecordPayment,
  onRecordSplitPayment,
  onDeleteReceivable,
  onSyncReceivablesToLedger,
  onRestoreVoidedPayments,
  installmentPlans = [],
  onAddInstallmentPlan,
  onPostInstallmentDue,
  onToggleInstallmentActive,
  onDeleteInstallmentPlan,
}) => {
  const todayStr = getDefaultDateForPeriod(activePeriod);
  const realTodayStr = useMemo(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  const activeAccounts = useMemo(() => accounts.filter((a) => a.isActive), [accounts]);

  const cashAccounts = useMemo(
    () => activeAccounts.filter((a) => a.isCash),
    [activeAccounts],
  );

  const revenueAccounts = useMemo(
    () =>
      activeAccounts
        .filter((a) => a.type === 'revenue')
        .sort((a, b) => (a.code === '4020' ? -1 : b.code === '4020' ? 1 : a.code.localeCompare(b.code))),
    [activeAccounts],
  );

  const startingBalanceAccounts = useMemo(
    () =>
      activeAccounts
        .filter((a) => a.code === '3010' || a.type === 'equity')
        .sort((a, b) => (a.code === '3010' ? -1 : b.code === '3010' ? 1 : a.code.localeCompare(b.code))),
    [activeAccounts],
  );

  const syncOffsetAccounts = useMemo(
    () =>
      activeAccounts
        .filter((a) => a.code === '4020' || a.code === '3010' || a.type === 'revenue' || a.type === 'expense')
        .sort((a, b) => (a.code === '4020' ? -1 : b.code === '4020' ? 1 : a.code.localeCompare(b.code))),
    [activeAccounts],
  );

  const ledgerReceivableCents = useMemo(() => {
    const row = trialBalance.rows.find((r) => r.code === '1200');
    return row?.netBalanceCents ?? 0;
  }, [trialBalance]);

  const summary = useMemo(
    () => computeReceivableSummary(receivables, realTodayStr),
    [receivables, realTodayStr],
  );

  const clientBalances = useMemo(
    () => computeClientReceivableBalances(receivables, realTodayStr),
    [receivables, realTodayStr],
  );

  const activityRows = useMemo(
    () => extractReceivableActivity(journalEntries, accounts),
    [journalEntries, accounts],
  );

  const voidedRollbacks = useMemo(
    () =>
      findUnappliedVoidedPaymentRollbacks({
        entries: journalEntries,
        receivables,
        accounts,
      }),
    [journalEntries, receivables, accounts],
  );

  const voidedRestoreTotalCents = useMemo(
    () => voidedRollbacks.reduce((sum, r) => sum + r.rollbackCents, 0),
    [voidedRollbacks],
  );

  const diffCents = summary.totalOutstandingCents - ledgerReceivableCents;

  // Add receivable form state
  const [entryMode, setEntryMode] = useState<ReceivableEntryMode>('invoice');
  const [clientName, setClientName] = useState('');
  const [description, setDescription] = useState('');
  const [issueDate, setIssueDate] = useState(todayStr);
  const [dueDate, setDueDate] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [notes, setNotes] = useState('');
  const [alsoPostEntry, setAlsoPostEntry] = useState(true);
  const [creditAccountId, setCreditAccountId] = useState('');
  const [syncOffsetId, setSyncOffsetId] = useState(syncOffsetAccounts[0]?.id ?? '');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const customerContacts = useMemo(
    () => contacts.filter((c) => c.kind === 'customer' || c.kind === 'both'),
    [contacts],
  );

  const clientSuggestions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of customerContacts) {
      map.set(c.name.trim().toLowerCase(), c.name.trim());
    }
    for (const cb of clientBalances) {
      if (!map.has(cb.clientKey)) map.set(cb.clientKey, cb.clientName);
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b));
  }, [customerContacts, clientBalances]);

  const matchedContact = useMemo(() => {
    const key = clientName.trim().toLowerCase();
    if (!key) return null;
    return customerContacts.find((c) => c.name.trim().toLowerCase() === key) ?? null;
  }, [clientName, customerContacts]);

  const modeAccounts = useMemo(() => {
    if (entryMode === 'lent') return cashAccounts;
    if (entryMode === 'starting') return startingBalanceAccounts;
    return revenueAccounts;
  }, [entryMode, cashAccounts, startingBalanceAccounts, revenueAccounts]);

  const effectiveCreditAccountId = useMemo(() => {
    if (modeAccounts.some((a) => a.id === creditAccountId)) {
      return creditAccountId;
    }
    return modeAccounts[0]?.id ?? '';
  }, [modeAccounts, creditAccountId]);

  const handleModeChange = (nextMode: ReceivableEntryMode) => {
    setEntryMode(nextMode);
    if (nextMode === 'lent') {
      setCreditAccountId(cashAccounts[0]?.id ?? '');
    } else if (nextMode === 'starting') {
      setCreditAccountId(startingBalanceAccounts[0]?.id ?? '');
    } else {
      setCreditAccountId(revenueAccounts[0]?.id ?? '');
    }
  };

  // Sub-tabs & Filters
  const [recordsTab, setRecordsTab] = useState<'balances' | 'monthly' | 'installments' | 'history'>('balances');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [historyKindFilter, setHistoryKindFilter] = useState<HistoryKindFilter>('all');
  const [selectedClientKey, setSelectedClientKey] = useState<string | null>(null);
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(null);
  const [onlyDeficitMonths, setOnlyDeficitMonths] = useState(false);

  // Payment modal state
  const [paymentTarget, setPaymentTarget] = useState<ReceivableItem | null>(null);
  const [paymentMode, setPaymentMode] = useState<'split' | 'single'>('single');
  const [splitClientKey, setSplitClientKey] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayStr);
  const [paymentAmountInput, setPaymentAmountInput] = useState('');
  const [paymentDepositId, setPaymentDepositId] = useState(cashAccounts[0]?.id ?? '');
  const [paymentNote, setPaymentNote] = useState('');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [copiedReminderKey, setCopiedReminderKey] = useState<string | null>(null);

  const handleCopyReminder = async (
    key: string,
    params: { clientName: string; description: string; balanceCents: number; dueDate: string },
  ) => {
    const message = buildOverdueReminderMessage({
      ...params,
      currency,
      todayDate: realTodayStr,
    });
    try {
      await navigator.clipboard.writeText(message);
      setCopiedReminderKey(key);
      setFeedback({ ok: true, text: `Reminder copied for ${params.clientName}. Ready to paste in Messenger, Viber, SMS, or email.` });
      window.setTimeout(() => {
        setCopiedReminderKey((prev) => (prev === key ? null : prev));
      }, 2500);
    } catch {
      setFeedback({ ok: true, text: message });
    }
  };

  const openReceivables = useMemo(
    () =>
      receivables.filter(
        (item) => Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0)) > 0,
      ),
    [receivables],
  );

  const openClients = useMemo(
    () => clientBalances.filter((c) => c.remainingCents > 0),
    [clientBalances],
  );

  const monthlyDeficitRows = useMemo(
    () =>
      computeMonthlyReceivableDeficits(receivables, {
        clientKey: selectedClientKey,
        asOfDate: realTodayStr,
        onlyWithDeficit: onlyDeficitMonths,
      }),
    [receivables, selectedClientKey, realTodayStr, onlyDeficitMonths],
  );

  const filteredMonthlyRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return monthlyDeficitRows;
    return monthlyDeficitRows.filter((row) =>
      `${row.clientName} ${row.monthLabel} ${row.monthKey}`.toLowerCase().includes(q),
    );
  }, [monthlyDeficitRows, searchQuery]);

  const splitPreviewPlan = useMemo(() => {
    if (!paymentTarget || paymentMode !== 'split' || !splitClientKey) return null;
    const enteredCents = parseMoneyToCents(paymentAmountInput);
    return computeFifoPaymentAllocation(receivables, splitClientKey, enteredCents);
  }, [paymentTarget, paymentMode, splitClientKey, paymentAmountInput, receivables]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return receivables.filter((item) => {
      const remaining = Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0));
      const overdue = isReceivableOverdue(item, realTodayStr);

      if (selectedClientKey && item.clientName.trim().toLowerCase() !== selectedClientKey) {
        return false;
      }
      if (selectedMonthKey && getReceivableMonthKey(item) !== selectedMonthKey) {
        return false;
      }
      if (statusFilter === 'open' && remaining <= 0) return false;
      if (statusFilter === 'paid' && remaining > 0) return false;
      if (statusFilter === 'overdue' && !overdue) return false;

      if (q) {
        const hay = `${item.clientName} ${item.description} ${item.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [receivables, selectedClientKey, selectedMonthKey, statusFilter, searchQuery, realTodayStr]);

  const filteredActivity = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activityRows.filter((row) => {
      if (selectedClientKey) {
        const matchClient =
          row.clientLabel.toLowerCase() === selectedClientKey ||
          row.memo.toLowerCase().includes(selectedClientKey);
        if (!matchClient) return false;
      }
      if (historyKindFilter !== 'all' && row.kind !== historyKindFilter) {
        return false;
      }
      if (q) {
        const hay = `${row.entryNumber} ${row.clientLabel} ${row.memo} ${row.counterAccountLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activityRows, selectedClientKey, historyKindFilter, searchQuery]);

  const selectedClientDisplayName = useMemo(() => {
    if (!selectedClientKey) return null;
    return clientBalances.find((c) => c.clientKey === selectedClientKey)?.clientName ?? selectedClientKey;
  }, [selectedClientKey, clientBalances]);

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const amountCents = parseMoneyToCents(amountInput);
    const res = await onAddReceivable({
      clientName,
      description,
      issueDate,
      dueDate,
      amountCents,
      notes,
      alsoPostEntry,
      creditAccountId: effectiveCreditAccountId,
    });
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error ?? 'Could not add receivable.' });
      return;
    }
    setClientName('');
    setDescription('');
    setAmountInput('');
    setDueDate('');
    setNotes('');
    setFeedback({
      ok: true,
      text:
        entryMode === 'lent'
          ? 'Recorded money lent and added to receivables.'
          : 'Receivable balance added.',
    });
  };

  const openPaymentModal = (item: ReceivableItem, preferredMode: 'single' | 'split' = 'single') => {
    const remaining = Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0));
    const clientKey = item.clientName.trim().toLowerCase();
    setPaymentTarget(item);
    setPaymentMode(onRecordSplitPayment ? preferredMode : 'single');
    setSplitClientKey(clientKey);
    setPaymentDate(todayStr);
    setPaymentAmountInput((remaining / 100).toFixed(2));
    setPaymentDepositId(cashAccounts[0]?.id ?? '');
    setPaymentNote('');
    setPaymentError(null);
  };

  const openQuickPaymentForClient = (clientKey?: string | null, suggestedCents?: number) => {
    const normalizedKey = clientKey ? clientKey.trim().toLowerCase() : null;
    const clientOpenItems = normalizedKey
      ? openReceivables.filter((item) => item.clientName.trim().toLowerCase() === normalizedKey)
      : [];
    const target = clientOpenItems[0] ?? openReceivables[0];
    if (!target) return;

    const targetClientKey = target.clientName.trim().toLowerCase();
    const targetClientOpenItems = openReceivables.filter(
      (item) => item.clientName.trim().toLowerCase() === targetClientKey,
    );
    const totalClientOpenCents = targetClientOpenItems.reduce(
      (sum, item) => sum + Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0)),
      0,
    );
    const shouldDefaultSplit = Boolean(onRecordSplitPayment) && targetClientOpenItems.length > 1;
    const defaultCents =
      suggestedCents && suggestedCents > 0
        ? Math.min(suggestedCents, totalClientOpenCents)
        : shouldDefaultSplit
        ? totalClientOpenCents
        : Math.max(0, (target.amountCents ?? 0) - (target.paidCents ?? 0));

    setPaymentTarget(target);
    setPaymentMode(shouldDefaultSplit ? 'split' : 'single');
    setSplitClientKey(targetClientKey);
    setPaymentDate(todayStr);
    setPaymentAmountInput((defaultCents / 100).toFixed(2));
    setPaymentDepositId(cashAccounts[0]?.id ?? '');
    setPaymentNote('');
    setPaymentError(null);
  };

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentTarget) return;
    setPaymentError(null);
    const paymentCents = parseMoneyToCents(paymentAmountInput);
    if (paymentCents <= 0) {
      setPaymentError('Please enter a payment amount greater than zero.');
      return;
    }
    setPaymentSaving(true);
    try {
      if (paymentMode === 'split' && onRecordSplitPayment) {
        const res = await onRecordSplitPayment({
          clientKey: splitClientKey,
          date: paymentDate,
          totalPaymentCents: paymentCents,
          depositAccountId: paymentDepositId || cashAccounts[0]?.id || '',
          note: paymentNote,
        });
        if (!res.ok) {
          setPaymentError(res.error ?? 'Could not record split payment.');
          return;
        }
        setPaymentTarget(null);
        setFeedback({ ok: true, text: res.message ?? 'Payment split and books updated.' });
        return;
      }

      const res = await onRecordPayment({
        receivableId: paymentTarget.id,
        date: paymentDate,
        paymentCents,
        depositAccountId: paymentDepositId || cashAccounts[0]?.id || '',
        note: paymentNote,
      });
      if (!res.ok) {
        setPaymentError(res.error ?? 'Could not record payment.');
        return;
      }
      setPaymentTarget(null);
      setFeedback({ ok: true, text: res.message ?? 'Payment recorded and books updated.' });
    } finally {
      setPaymentSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
            Receivables (Who Owes You)
          </h2>
          <p className="text-xs text-[#8B949E] mt-0.5">
            Track money you lent out or unpaid invoices per person, record partial or full payments, and view complete payment history.
          </p>
        </div>

        {openReceivables.length > 0 && (
          <button
            type="button"
            onClick={() => openQuickPaymentForClient(selectedClientKey)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors whitespace-nowrap"
          >
            <Banknote className="w-3.5 h-3.5" />
            Record Payment
          </button>
        )}
      </div>

      {/* Top Summary Cards */}
      <section aria-label="Receivables summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Total Owed to You</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-400 mt-1.5">
            {formatMoney(summary.totalOutstandingCents, currency)}
          </div>
          <div className="text-xs font-mono tabular-nums mt-1 text-[#6E7681]">
            {summary.openCount} open ·{' '}
            <span className={summary.overdueCount > 0 ? 'text-amber-400' : 'text-[#6E7681]'}>
              {summary.overdueCount} overdue
            </span>
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Collected So Far</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1.5">
            {formatMoney(summary.totalPaidCents, currency)}
          </div>
          <div className="text-xs text-[#6E7681] font-mono tabular-nums mt-1">
            Out of {formatMoney(summary.totalBilledCents, currency)} total
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">People / Clients</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1.5">
            {summary.clientCount}
          </div>
          <div className="text-xs text-[#6E7681] mt-1">
            With unpaid balances
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">In Books (1200)</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1.5">
            {formatMoney(ledgerReceivableCents, currency)}
          </div>
          <div
            className={`text-xs font-mono tabular-nums mt-1 ${
              diffCents === 0 ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            {diffCents === 0
              ? 'Matches List'
              : `Diff ${formatMoney(diffCents, currency, true)}`}
          </div>
        </div>
      </section>

      {/* Reconciliation Strip */}
      {(receivables.length > 0 || ledgerReceivableCents !== 0) && (
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            {diffCents === 0 ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <span className="text-[#E6EDF3]">
              Receivables List vs. Account 1200:{' '}
              <span className={`font-mono font-medium ${diffCents === 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                {diffCents === 0
                  ? 'Matches Books'
                  : `Difference of ${formatMoney(Math.abs(diffCents), currency)}`}
              </span>
            </span>
          </div>

          {diffCents !== 0 && (syncOffsetAccounts.length > 0 || voidedRollbacks.length > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              {voidedRollbacks.length > 0 && onRestoreVoidedPayments && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await onRestoreVoidedPayments();
                    setFeedback(
                      res.ok
                        ? { ok: true, text: res.message ?? 'Voided payment returned to client balance.' }
                        : { ok: false, text: res.error ?? 'Could not restore voided payment.' },
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-200 bg-amber-950/60 hover:bg-amber-900/60 border border-amber-700/70 rounded whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Restore Voided Payment ({formatMoney(voidedRestoreTotalCents, currency, true)})
                </button>
              )}
              {syncOffsetAccounts.length > 0 && (
                <>
                  <select
                    aria-label="Account for receivables sync adjustment"
                    value={syncOffsetId || syncOffsetAccounts[0]?.id || ''}
                    onChange={(e) => setSyncOffsetId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  >
                    {syncOffsetAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.code} · {acc.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await onSyncReceivablesToLedger(
                        todayStr,
                        syncOffsetId || syncOffsetAccounts[0]?.id || '',
                        diffCents,
                      );
                      setFeedback(
                        res.ok
                          ? { ok: true, text: 'Books updated to match your receivables list.' }
                          : { ok: false, text: res.error ?? 'Could not sync books.' },
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Sync Books to Match List
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {feedback && (
        <div
          role={feedback.ok ? 'status' : 'alert'}
          className={`px-4 py-2.5 text-xs rounded border flex items-center justify-between gap-2 ${
            feedback.ok
              ? 'text-emerald-300 bg-emerald-950/40 border-emerald-800/60'
              : 'text-red-300 bg-red-950/40 border-red-800/60'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[#8B949E] hover:text-[#E6EDF3]"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Add Receivable Form */}
        <form
          onSubmit={handleAddSubmit}
          className="xl:col-span-4 bg-[#11161F] border border-[#1E2736] rounded-lg p-5 space-y-3.5 h-fit"
        >
          <h3 className="text-sm font-semibold text-[#E6EDF3] font-display">
            Add Who Owes You
          </h3>

          <div>
            <span className="block text-xs text-[#8B949E] mb-1.5">What Happened?</span>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => handleModeChange('lent')}
                aria-pressed={entryMode === 'lent'}
                className={`px-2 py-1.5 text-[11px] font-medium rounded border transition-colors ${
                  entryMode === 'lent'
                    ? 'bg-amber-950/40 border-amber-700/70 text-amber-300'
                    : 'bg-[#0A0E14] border-[#242E3F] text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                Lent Money
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('invoice')}
                aria-pressed={entryMode === 'invoice'}
                className={`px-2 py-1.5 text-[11px] font-medium rounded border transition-colors ${
                  entryMode === 'invoice'
                    ? 'bg-emerald-950/40 border-emerald-700/70 text-emerald-300'
                    : 'bg-[#0A0E14] border-[#242E3F] text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                Unpaid Sale
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('starting')}
                aria-pressed={entryMode === 'starting'}
                className={`px-2 py-1.5 text-[11px] font-medium rounded border transition-colors ${
                  entryMode === 'starting'
                    ? 'bg-[#161F2D] border-[#38465E] text-[#E6EDF3]'
                    : 'bg-[#0A0E14] border-[#242E3F] text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                Prior Balance
              </button>
            </div>
          </div>

          <datalist id="receivable-client-suggestions">
            {clientSuggestions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>

          <div>
            <label htmlFor="ar-client" className="block text-xs text-[#8B949E] mb-1">
              Person / Client Name
            </label>
            <input
              id="ar-client"
              type="text"
              required
              maxLength={100}
              list="receivable-client-suggestions"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="e.g. Maria Santos"
              className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
            />
            {matchedContact && (matchedContact.phone || matchedContact.paymentTerms) && (
              <div className="text-[11px] text-[#6E7681] mt-1 font-mono">
                Saved contact
                {matchedContact.paymentTerms ? ` · ${matchedContact.paymentTerms}` : ''}
                {matchedContact.phone ? ` · ${matchedContact.phone}` : ''}
              </div>
            )}
          </div>

          <div>
            <label htmlFor="ar-desc" className="block text-xs text-[#8B949E] mb-1">
              What It's For
            </label>
            <input
              id="ar-desc"
              type="text"
              required
              maxLength={160}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                entryMode === 'lent'
                  ? 'e.g. Cash borrowed / personal loan'
                  : entryMode === 'starting'
                  ? 'e.g. Balance owed before starting GitBooks'
                  : 'e.g. Website invoice #104'
              }
              className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ar-date" className="block text-xs text-[#8B949E] mb-1">
                Date
              </label>
              <input
                id="ar-date"
                type="date"
                required
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="ar-due" className="block text-xs text-[#8B949E] mb-1">
                Due Date (Optional)
              </label>
              <input
                id="ar-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ar-amount" className="block text-xs text-[#8B949E] mb-1">
              {entryMode === 'lent' ? 'Amount Lent' : 'Amount Owed'}
            </label>
            <input
              id="ar-amount"
              type="number"
              step="0.01"
              min="0.01"
              required
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="0.00"
              className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label htmlFor="ar-notes" className="block text-xs text-[#8B949E] mb-1">
              Notes (Optional)
            </label>
            <input
              id="ar-notes"
              type="text"
              maxLength={200}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Contact info or repayment terms"
              className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="pt-1 border-t border-[#1E2736] space-y-2.5">
            <label className="flex items-center gap-2 text-xs text-[#E6EDF3] cursor-pointer">
              <input
                type="checkbox"
                checked={alsoPostEntry}
                onChange={(e) => setAlsoPostEntry(e.target.checked)}
                className="rounded border-[#242E3F] bg-[#0A0E14] text-emerald-500 focus:ring-emerald-500"
              />
              <span>Also record in books (1200 Money Owed to You)</span>
            </label>

            {alsoPostEntry && (
              <div className="space-y-1">
                <label htmlFor="ar-credit" className="block text-xs text-[#8B949E]">
                  {entryMode === 'lent'
                    ? 'Paid Out From (Cash / Bank)'
                    : entryMode === 'starting'
                    ? 'Offset Account'
                    : 'Income Account'}
                </label>
                <select
                  id="ar-credit"
                  value={effectiveCreditAccountId}
                  onChange={(e) => setCreditAccountId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                >
                  {modeAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} · {acc.name}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#6E7681]">
                  {entryMode === 'lent'
                    ? 'Takes money from this Cash/Bank account and adds it to Money Owed to You (not counted as income).'
                    : entryMode === 'starting'
                    ? 'Adds an existing balance owed to you without changing this month’s income.'
                    : 'Records income and adds the unpaid amount to Money Owed to You.'}
                </p>
              </div>
            )}
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            {entryMode === 'lent' ? 'Save Money Lent' : 'Save Receivable'}
          </button>
        </form>

        {/* Right Side: Per-Client Balances + Records / Payment History */}
        <div className="xl:col-span-8 space-y-5">
          {/* Grouped Per-Client / Person Balances */}
          <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-400 shrink-0" />
                <h3 className="text-sm font-semibold text-[#E6EDF3] font-display">
                  Balance by Person / Client
                </h3>
              </div>
              {(selectedClientKey || selectedMonthKey) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClientKey(null);
                    setSelectedMonthKey(null);
                  }}
                  className="text-xs text-emerald-400 hover:text-emerald-300"
                >
                  Show All People
                </button>
              )}
            </div>

            {clientBalances.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#6E7681]">
                No people or clients added yet. Add a loan or unpaid invoice on the left to see per-person balances here.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                      <th className="py-2 pr-3">Person / Client</th>
                      <th className="py-2 pr-3">Open</th>
                      <th className="py-2 pr-3 text-right">Billed / Lent</th>
                      <th className="py-2 pr-3 text-right">Paid</th>
                      <th className="py-2 pr-3 text-right">Remaining</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A2230] text-xs">
                    {clientBalances.map((client) => {
                      const isSelected = selectedClientKey === client.clientKey;
                      return (
                        <tr
                          key={client.clientKey}
                          className={isSelected ? 'bg-[#161F2D]' : 'hover:bg-[#151C28]'}
                        >
                          <td className="py-2.5 pr-3">
                            <div className="text-[#E6EDF3] font-medium">{client.clientName}</div>
                            <div className="text-[11px] text-[#6E7681] font-mono">
                              {client.itemCount} {client.itemCount === 1 ? 'record' : 'records'}
                              {client.overdueCount > 0 && (
                                <span className="text-amber-400"> · {client.overdueCount} overdue</span>
                              )}
                              {client.earliestDueDate && (
                                <span className="whitespace-nowrap"> · Due {client.earliestDueDate}</span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-[#8B949E]">
                            {client.openCount}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#8B949E]">
                            {formatMoney(client.totalBilledCents, currency)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#8B949E]">
                            {formatMoney(client.totalPaidCents, currency)}
                          </td>
                          <td
                            className={`py-2.5 pr-3 text-right font-mono tabular-nums font-medium ${
                              client.remainingCents > 0 ? 'text-emerald-400' : 'text-[#6E7681]'
                            }`}
                          >
                            {formatMoney(client.remainingCents, currency)}
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {client.overdueCount > 0 && client.remainingCents > 0 && (
                                <button
                                  type="button"
                                  aria-label={`Copy reminder for ${client.clientName}`}
                                  onClick={() =>
                                    handleCopyReminder(`client-${client.clientKey}`, {
                                      clientName: client.clientName,
                                      description:
                                        client.openCount === 1
                                          ? 'your open balance'
                                          : `${client.openCount} open items`,
                                      balanceCents: client.remainingCents,
                                      dueDate: client.earliestDueDate,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-amber-300 border border-amber-800/60 bg-amber-950/30 hover:bg-amber-900/40 rounded transition-colors"
                                >
                                  {copiedReminderKey === `client-${client.clientKey}` ? (
                                    <>
                                      <Check className="w-3 h-3" />
                                      Copied!
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" />
                                      Remind
                                    </>
                                  )}
                                </button>
                              )}
                              {client.remainingCents > 0 && (
                                <button
                                  type="button"
                                  aria-label={`Record payment for ${client.clientName}`}
                                  onClick={() => openQuickPaymentForClient(client.clientKey)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-300 border border-emerald-800/60 bg-emerald-950/30 hover:bg-emerald-900/40 rounded transition-colors"
                                >
                                  <Banknote className="w-3 h-3" />
                                  Pay
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedMonthKey(null);
                                  setSelectedClientKey(isSelected ? null : client.clientKey);
                                }}
                                className={`px-2.5 py-1 text-[11px] border rounded transition-colors ${
                                  isSelected
                                    ? 'text-emerald-300 border-emerald-700 bg-emerald-950/40'
                                    : 'text-[#8B949E] hover:text-[#E6EDF3] border-[#242E3F]'
                                }`}
                              >
                                {isSelected ? 'Showing' : 'View'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Receivables Records OR Payment & Loan History */}
          <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2736] pb-3">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setRecordsTab('balances')}
                  className={`px-2 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                    recordsTab === 'balances'
                      ? 'bg-[#161F2D] border-[#2C3A52] text-emerald-400'
                      : 'border-transparent text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  Records ({filteredItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRecordsTab('monthly')}
                  className={`px-2 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                    recordsTab === 'monthly'
                      ? 'bg-[#161F2D] border-[#2C3A52] text-emerald-400'
                      : 'border-transparent text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  Monthly Deficits ({filteredMonthlyRows.length})
                </button>
                {onAddInstallmentPlan && onPostInstallmentDue && onToggleInstallmentActive && onDeleteInstallmentPlan && (
                  <button
                    type="button"
                    onClick={() => setRecordsTab('installments')}
                    className={`px-2 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                      recordsTab === 'installments'
                        ? 'bg-[#161F2D] border-[#2C3A52] text-emerald-400'
                        : 'border-transparent text-[#8B949E] hover:text-[#E6EDF3]'
                    }`}
                  >
                    Installments ({installmentPlans.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRecordsTab('history')}
                  className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                    recordsTab === 'history'
                      ? 'bg-[#161F2D] border-[#2C3A52] text-emerald-400'
                      : 'border-transparent text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  History ({filteredActivity.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6E7681] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    aria-label="Search receivables"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500 w-36"
                  />
                </div>

                {recordsTab === 'balances' ? (
                  <select
                    aria-label="Filter by receivable status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                    className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  >
                    <option value="all">All Status</option>
                    <option value="open">Unpaid &amp; Partial</option>
                    <option value="overdue">Overdue</option>
                    <option value="paid">Paid</option>
                  </select>
                ) : recordsTab === 'history' ? (
                  <select
                    aria-label="Filter payment and loan activity"
                    value={historyKindFilter}
                    onChange={(e) => setHistoryKindFilter(e.target.value as HistoryKindFilter)}
                    className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  >
                    <option value="all">All Activity</option>
                    <option value="payment">Payments Received</option>
                    <option value="loan">Money Lent</option>
                    <option value="charge">Invoices / Added</option>
                  </select>
                ) : null}
              </div>
            </div>

            {(selectedClientDisplayName || selectedMonthKey) && (
              <div className="text-xs text-[#8B949E] flex items-center justify-between gap-2">
                <span>
                  Filtered to{' '}
                  {selectedClientDisplayName && (
                    <span className="text-[#E6EDF3] font-medium">{selectedClientDisplayName}</span>
                  )}
                  {selectedClientDisplayName && selectedMonthKey && ' · '}
                  {selectedMonthKey && (
                    <span className="text-[#E6EDF3] font-mono">
                      {formatMonthLabel(selectedMonthKey)}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClientKey(null);
                    setSelectedMonthKey(null);
                  }}
                  className="text-emerald-400 hover:text-emerald-300"
                >
                  Clear filter
                </button>
              </div>
            )}

            {recordsTab === 'installments' &&
            onAddInstallmentPlan &&
            onPostInstallmentDue &&
            onToggleInstallmentActive &&
            onDeleteInstallmentPlan ? (
              <InstallmentsSection
                currency={currency}
                activePeriod={activePeriod}
                plans={installmentPlans}
                receivables={receivables}
                selectedClientKey={selectedClientKey}
                selectedClientName={selectedClientDisplayName}
                clientSuggestions={clientSuggestions}
                searchQuery={searchQuery}
                onAddPlan={onAddInstallmentPlan}
                onPostDue={onPostInstallmentDue}
                onToggleActive={onToggleInstallmentActive}
                onDeletePlan={onDeleteInstallmentPlan}
                onFeedback={setFeedback}
              />
            ) : recordsTab === 'monthly' ? (
              <MonthlyDeficitsSection
                rows={filteredMonthlyRows}
                currency={currency}
                showClientColumn={!selectedClientKey}
                onlyDeficits={onlyDeficitMonths}
                onToggleOnlyDeficits={setOnlyDeficitMonths}
                copiedReminderKey={copiedReminderKey}
                onCopyReminder={handleCopyReminder}
                onPayClient={(clientKey, suggestedCents) =>
                  openQuickPaymentForClient(clientKey, suggestedCents)
                }
                onViewMonthRecords={(clientKey, monthKey) => {
                  setSelectedClientKey(clientKey);
                  setSelectedMonthKey(monthKey);
                  setRecordsTab('balances');
                }}
              />
            ) : recordsTab === 'balances' ? (
              filteredItems.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#6E7681]">
                  {receivables.length === 0
                    ? 'No receivable records yet.'
                    : 'No records match your current search or filter.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                        <th className="py-2 pr-2.5">Person &amp; Item</th>
                        <th className="py-2 pr-2.5">Status</th>
                        <th className="py-2 pr-2.5 text-right">Amount</th>
                        <th className="py-2 pr-2.5 text-right">Paid</th>
                        <th className="py-2 pr-2.5 text-right">Balance</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2230] text-xs">
                      {filteredItems.map((item) => {
                        const safeAmount = item.amountCents ?? 0;
                        const safePaid = item.paidCents ?? 0;
                        const remaining = Math.max(0, safeAmount - safePaid);
                        const overdue = isReceivableOverdue(item, realTodayStr);
                        const statusLabel =
                          remaining <= 0 || item.status === 'paid'
                            ? 'Paid'
                            : overdue
                            ? 'Overdue'
                            : safePaid > 0
                            ? 'Partial'
                            : 'Unpaid';
                        const statusClass =
                          statusLabel === 'Paid'
                            ? 'text-emerald-400'
                            : statusLabel === 'Overdue'
                            ? 'text-red-400'
                            : statusLabel === 'Partial'
                            ? 'text-amber-400'
                            : 'text-[#8B949E]';

                        return (
                          <tr key={item.id} className="hover:bg-[#151C28]">
                            <td className="py-2.5 pr-2.5 min-w-[120px]">
                              <div className="text-[#E6EDF3] font-medium">{item.clientName}</div>
                              <div className="text-[#8B949E] text-[11px]">{item.description}</div>
                              <div className="text-[11px] font-mono text-[#6E7681] mt-0.5">
                                {item.issueDate}
                                {item.dueDate && (
                                  <span className={overdue ? 'text-red-400' : 'text-[#6E7681]'}>
                                    {' '}· Due {item.dueDate}
                                  </span>
                                )}
                              </div>
                              {item.notes && (
                                <div className="text-[11px] text-[#6E7681] truncate max-w-[200px]">
                                  {item.notes}
                                </div>
                              )}
                            </td>
                            <td className={`py-2.5 pr-2.5 font-mono whitespace-nowrap ${statusClass}`}>
                              {statusLabel}
                            </td>
                            <td className="py-2.5 pr-2.5 text-right font-mono tabular-nums text-[#8B949E] whitespace-nowrap">
                              {formatMoney(safeAmount, currency)}
                            </td>
                            <td className="py-2.5 pr-2.5 text-right font-mono tabular-nums text-[#8B949E] whitespace-nowrap">
                              {formatMoney(safePaid, currency)}
                            </td>
                            <td
                              className={`py-2.5 pr-2.5 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                                remaining > 0 ? 'text-emerald-400' : 'text-[#6E7681]'
                              }`}
                            >
                              {formatMoney(remaining, currency)}
                            </td>
                            <td className="py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {safePaid > 0 && (
                                  <button
                                    type="button"
                                    aria-label={`View payments for ${item.clientName} - ${item.description}`}
                                    onClick={() => {
                                      setSelectedClientKey(item.clientName.trim().toLowerCase());
                                      setHistoryKindFilter('payment');
                                      setRecordsTab('history');
                                    }}
                                    className="px-2 py-1 text-[11px] text-[#8B949E] hover:text-[#E6EDF3] border border-[#242E3F] rounded transition-colors"
                                  >
                                    History
                                  </button>
                                )}
                                {overdue && remaining > 0 && (
                                  <button
                                    type="button"
                                    aria-label={`Copy overdue reminder for ${item.clientName} - ${item.description}`}
                                    onClick={() =>
                                      handleCopyReminder(`item-${item.id}`, {
                                        clientName: item.clientName,
                                        description: item.description,
                                        balanceCents: remaining,
                                        dueDate: item.dueDate,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-amber-300 border border-amber-800/60 bg-amber-950/30 hover:bg-amber-900/40 rounded transition-colors"
                                  >
                                    {copiedReminderKey === `item-${item.id}` ? (
                                      <>
                                        <Check className="w-3 h-3" />
                                        Copied!
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        Copy Reminder
                                      </>
                                    )}
                                  </button>
                                )}
                                {remaining > 0 && (
                                  <button
                                    type="button"
                                    aria-label={`Record payment for ${item.clientName} - ${item.description}`}
                                    onClick={() => openPaymentModal(item)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-300 border border-emerald-800/60 bg-emerald-950/30 hover:bg-emerald-900/40 rounded transition-colors"
                                  >
                                    <Banknote className="w-3 h-3" />
                                    Pay
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label={`Delete ${item.clientName} - ${item.description}`}
                                  onClick={() => onDeleteReceivable(item.id)}
                                  className="p-1 text-[#6E7681] hover:text-red-400 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            ) : filteredActivity.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#6E7681]">
                No payments or loans recorded in your books yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Entry</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Person &amp; Note</th>
                      <th className="py-2 pr-3">Account</th>
                      <th className="py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A2230] text-xs">
                    {filteredActivity.map((row) => {
                      const typeLabel =
                        row.kind === 'payment'
                          ? 'Payment Received'
                          : row.kind === 'loan'
                          ? 'Money Lent'
                          : 'Balance Added';
                      const typeClass =
                        row.kind === 'payment'
                          ? 'text-emerald-400'
                          : row.kind === 'loan'
                          ? 'text-amber-400'
                          : 'text-[#8B949E]';

                      return (
                        <tr key={row.entryId} className="hover:bg-[#151C28]">
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-[#8B949E] whitespace-nowrap">
                            {row.date}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[#6E7681] whitespace-nowrap">
                            {row.entryNumber}
                          </td>
                          <td className={`py-2.5 pr-3 font-mono whitespace-nowrap ${typeClass}`}>
                            {typeLabel}
                          </td>
                          <td className="py-2.5 pr-3 text-[#E6EDF3]">
                            {row.memo}
                          </td>
                          <td className="py-2.5 pr-3 text-[#8B949E] whitespace-nowrap">
                            {row.counterAccountLabel}
                          </td>
                          <td
                            className={`py-2.5 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                              row.kind === 'payment' ? 'text-emerald-400' : 'text-[#E6EDF3]'
                            }`}
                          >
                            {row.kind === 'payment'
                              ? formatMoney(row.amountCents, currency, true)
                              : formatMoney(row.amountCents, currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Record Payment Modal */}
      {paymentTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="record-payment-title"
        >
          <div className="w-full max-w-md bg-[#11161F] border border-[#242E3F] rounded-lg shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0D1219] border-b border-[#1E2736] flex items-center justify-between">
              <h3 id="record-payment-title" className="text-sm font-semibold text-[#E6EDF3] font-display">
                Record Payment Received
              </h3>
              <button
                type="button"
                aria-label="Close payment modal"
                onClick={() => setPaymentTarget(null)}
                className="p-1 text-[#8B949E] hover:text-[#E6EDF3]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePaymentSubmit} className="p-5 space-y-4">
              {onRecordSplitPayment && (
                <div className="grid grid-cols-2 gap-1.5 bg-[#0A0E14] border border-[#1E2736] rounded p-1">
                  <button
                    type="button"
                    onClick={() => {
                      const nextKey = splitClientKey || paymentTarget.clientName.trim().toLowerCase();
                      setPaymentMode('split');
                      setSplitClientKey(nextKey);
                      setPaymentError(null);
                    }}
                    className={`px-2.5 py-1.5 text-[11px] font-medium rounded transition-colors ${
                      paymentMode === 'split'
                        ? 'bg-[#161F2D] text-emerald-400 border border-[#2C3A52]'
                        : 'text-[#8B949E] hover:text-[#E6EDF3] border border-transparent'
                    }`}
                  >
                    Auto-Split (Oldest First)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const rem = Math.max(0, (paymentTarget.amountCents ?? 0) - (paymentTarget.paidCents ?? 0));
                      setPaymentMode('single');
                      setPaymentAmountInput((rem / 100).toFixed(2));
                      setPaymentError(null);
                    }}
                    className={`px-2.5 py-1.5 text-[11px] font-medium rounded transition-colors ${
                      paymentMode === 'single'
                        ? 'bg-[#161F2D] text-emerald-400 border border-[#2C3A52]'
                        : 'text-[#8B949E] hover:text-[#E6EDF3] border border-transparent'
                    }`}
                  >
                    Single Item
                  </button>
                </div>
              )}

              {paymentMode === 'split' && onRecordSplitPayment ? (
                <>
                  <div>
                    <label htmlFor="pay-split-client" className="block text-xs text-[#8B949E] mb-1">
                      Applying Payment To (Oldest Month First)
                    </label>
                    <select
                      id="pay-split-client"
                      value={splitClientKey}
                      onChange={(e) => {
                        const nextKey = e.target.value;
                        setSplitClientKey(nextKey);
                        const match = openClients.find((c) => c.clientKey === nextKey);
                        const nextTarget = openReceivables.find(
                          (r) => r.clientName.trim().toLowerCase() === nextKey,
                        );
                        if (nextTarget) setPaymentTarget(nextTarget);
                        if (match) {
                          setPaymentAmountInput((match.remainingCents / 100).toFixed(2));
                        }
                        setPaymentError(null);
                      }}
                      className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                    >
                      {openClients.map((client) => (
                        <option key={client.clientKey} value={client.clientKey}>
                          {client.clientName} — {client.openCount} open ({formatMoney(client.remainingCents, currency)} total)
                        </option>
                      ))}
                    </select>
                  </div>

                  {splitPreviewPlan && (
                    <div className="bg-[#0A0E14] border border-[#1E2736] rounded p-3 text-xs space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#8B949E]">
                          Total open for{' '}
                          <span className="text-[#E6EDF3] font-medium">
                            {splitPreviewPlan.clientName}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPaymentAmountInput((splitPreviewPlan.totalOpenCents / 100).toFixed(2))
                          }
                          className="text-[11px] text-emerald-400 hover:text-emerald-300 font-mono tabular-nums"
                        >
                          Fill {formatMoney(splitPreviewPlan.totalOpenCents, currency)}
                        </button>
                      </div>

                      {splitPreviewPlan.allocations.length > 0 && (
                        <div className="border-t border-[#1E2736] pt-2 max-h-40 overflow-y-auto">
                          <table className="w-full text-left border-collapse text-[11px]">
                            <thead>
                              <tr className="text-[#6E7681]">
                                <th className="pb-1 pr-2 font-medium">Month / Item</th>
                                <th className="pb-1 pr-2 text-right font-medium">Apply</th>
                                <th className="pb-1 text-right font-medium">After</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#1A2230] font-mono tabular-nums">
                              {splitPreviewPlan.allocations.map((alloc) => (
                                <tr key={alloc.receivableId}>
                                  <td className="py-1.5 pr-2 font-sans text-[#E6EDF3]">
                                    <span className="font-mono text-[#8B949E]">{alloc.monthLabel}</span>
                                    {' · '}
                                    {alloc.description}
                                  </td>
                                  <td className="py-1.5 pr-2 text-right text-emerald-400 whitespace-nowrap">
                                    {formatMoney(alloc.appliedCents, currency)}
                                  </td>
                                  <td className="py-1.5 text-right whitespace-nowrap">
                                    {alloc.nextStatus === 'paid' ? (
                                      <span className="text-emerald-400">Paid</span>
                                    ) : (
                                      <span className="text-amber-400">
                                        {formatMoney(alloc.afterRemainingCents, currency)} left
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {splitPreviewPlan.unappliedCents > 0 && (
                        <div className="text-[11px] text-red-300 border-t border-red-900/50 pt-1.5">
                          Exceeds total owed by{' '}
                          <span className="font-mono tabular-nums">
                            {formatMoney(splitPreviewPlan.unappliedCents, currency)}
                          </span>
                          . Enter {formatMoney(splitPreviewPlan.totalOpenCents, currency)} or less.
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {openReceivables.length > 1 && (
                    <div>
                      <label htmlFor="pay-target" className="block text-xs text-[#8B949E] mb-1">
                        Applying Payment To
                      </label>
                      <select
                        id="pay-target"
                        value={paymentTarget.id}
                        onChange={(e) => {
                          const next = openReceivables.find((r) => r.id === e.target.value);
                          if (next) {
                            const rem = Math.max(0, (next.amountCents ?? 0) - (next.paidCents ?? 0));
                            setPaymentTarget(next);
                            setSplitClientKey(next.clientName.trim().toLowerCase());
                            setPaymentAmountInput((rem / 100).toFixed(2));
                          }
                        }}
                        className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                      >
                        {openReceivables.map((item) => {
                          const rem = Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0));
                          return (
                            <option key={item.id} value={item.id}>
                              {item.clientName} — {item.description} ({formatMoney(rem, currency)} left)
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  )}

                  <div className="bg-[#0A0E14] border border-[#1E2736] rounded p-3 text-xs space-y-1">
                    <div className="text-[#E6EDF3] font-medium">{paymentTarget.clientName}</div>
                    <div className="text-[#8B949E]">{paymentTarget.description}</div>
                    <div className="flex items-center justify-between pt-1 font-mono tabular-nums text-[11px]">
                      <span className="text-[#6E7681]">
                        Original: {formatMoney(paymentTarget.amountCents ?? 0, currency)}
                      </span>
                      <span className="text-emerald-400">
                        Remaining: {formatMoney(Math.max(0, (paymentTarget.amountCents ?? 0) - (paymentTarget.paidCents ?? 0)), currency)}
                      </span>
                    </div>
                  </div>
                </>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pay-date" className="block text-xs text-[#8B949E] mb-1">
                    Payment Date
                  </label>
                  <input
                    id="pay-date"
                    type="date"
                    required
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="pay-amount" className="block text-xs text-[#8B949E] mb-1">
                    Amount Received
                  </label>
                  <input
                    id="pay-amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={paymentAmountInput}
                    onChange={(e) => setPaymentAmountInput(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="pay-deposit" className="block text-xs text-[#8B949E] mb-1">
                  Deposit Into
                </label>
                <select
                  id="pay-deposit"
                  value={paymentDepositId || cashAccounts[0]?.id || ''}
                  onChange={(e) => setPaymentDepositId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                >
                  {cashAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} · {acc.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="pay-note" className="block text-xs text-[#8B949E] mb-1">
                  Note (Optional)
                </label>
                <input
                  id="pay-note"
                  type="text"
                  maxLength={120}
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  placeholder="e.g. GCash transfer or half payment"
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="text-[11px] text-[#6E7681]">
                {paymentMode === 'split'
                  ? 'Posts one balanced entry per affected record (Cash/Bank up, Money Owed to You 1200 down) so each month stays separate and voidable.'
                  : 'Automatically posts a balanced transaction (Cash/Bank up, Money Owed to You 1200 down).'}
              </div>

              {paymentError && (
                <div role="alert" className="text-xs text-red-300 bg-red-950/40 border border-red-800/60 rounded px-3 py-2">
                  {paymentError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1E2736]">
                <button
                  type="button"
                  onClick={() => setPaymentTarget(null)}
                  className="px-3 py-1.5 text-xs text-[#8B949E] hover:text-[#E6EDF3] border border-[#242E3F] rounded"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    paymentSaving ||
                    (paymentMode === 'split' && Boolean(splitPreviewPlan && splitPreviewPlan.unappliedCents > 0))
                  }
                  className="px-4 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded disabled:opacity-50"
                >
                  {paymentSaving
                    ? 'Saving...'
                    : paymentMode === 'split'
                    ? 'Confirm Split Payment'
                    : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
