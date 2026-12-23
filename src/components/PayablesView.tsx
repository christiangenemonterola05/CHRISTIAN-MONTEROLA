import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  History,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  computePayableSummary,
  computeVendorPayableBalances,
  extractPayableActivity,
  findUnappliedVoidedPayableRollbacks,
  formatMoney,
  getDefaultDateForPeriod,
  isPayableOverdue,
  parseMoneyToCents,
} from '../accounting/engine';
import type {
  Account,
  ContactItem,
  CostCenter,
  CurrencyCode,
  JournalEntry,
  PayableActivityKind,
  PayableItem,
  TrialBalanceReport,
} from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';

interface PayablesViewProps {
  currency: CurrencyCode;
  activePeriod: string;
  accounts: Account[];
  journalEntries: JournalEntry[];
  trialBalance: TrialBalanceReport;
  payables: PayableItem[];
  contacts?: ContactItem[];
  costCenters?: CostCenter[];
  onAddPayable: (input: {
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
  }) => Promise<StoreActionResult>;
  onRecordPayment: (input: {
    payableId: string;
    paymentDate: string;
    paymentCents: number;
    paymentAccountId: string;
    costCenterId?: string;
  }) => Promise<StoreActionResult>;
  onDeletePayable: (payableId: string) => Promise<void>;
  onSyncPayablesToLedger: (
    diffCents: number,
    period: string,
    liabilityCode?: '2100' | '2200',
  ) => Promise<StoreActionResult>;
  onRestoreVoidedPayments?: () => Promise<StoreActionResult>;
}

type StatusFilter = 'all' | 'open' | 'paid' | 'overdue';
type PayableEntryMode = 'bill' | 'loan' | 'starting';
type HistoryKindFilter = 'all' | PayableActivityKind;

export const PayablesView: React.FC<PayablesViewProps> = ({
  currency,
  activePeriod,
  accounts,
  journalEntries,
  trialBalance,
  payables,
  contacts = [],
  costCenters = [],
  onAddPayable,
  onRecordPayment,
  onDeletePayable,
  onSyncPayablesToLedger,
  onRestoreVoidedPayments,
}) => {
  const todayStr = getDefaultDateForPeriod(activePeriod);
  const realTodayStr = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  const activeAccounts = useMemo(() => accounts.filter((a) => a.isActive), [accounts]);
  const activeCostCenters = useMemo(() => costCenters.filter((c) => c.isActive), [costCenters]);
  const cashAccounts = useMemo(() => activeAccounts.filter((a) => a.isCash), [activeAccounts]);
  const expenseAccounts = useMemo(
    () =>
      activeAccounts
        .filter((a) => a.type === 'expense' || a.code === '1300' || a.code === '1500')
        .sort((a, b) => a.code.localeCompare(b.code)),
    [activeAccounts],
  );
  const startingAccounts = useMemo(
    () =>
      activeAccounts
        .filter((a) => a.code === '3010' || a.type === 'equity')
        .sort((a, b) => (a.code === '3010' ? -1 : b.code === '3010' ? 1 : a.code.localeCompare(b.code))),
    [activeAccounts],
  );

  const ledgerPayableCents = useMemo(() => {
    return trialBalance.rows
      .filter((r) => r.code === '2100' || r.code === '2200')
      .reduce((sum, r) => sum + (r.netBalanceCents ?? 0), 0);
  }, [trialBalance]);

  const summary = useMemo(() => computePayableSummary(payables, realTodayStr), [payables, realTodayStr]);
  const vendorBalances = useMemo(
    () => computeVendorPayableBalances(payables, realTodayStr),
    [payables, realTodayStr],
  );
  const activityRows = useMemo(
    () => extractPayableActivity(journalEntries, accounts),
    [journalEntries, accounts],
  );
  const voidedRollbacks = useMemo(
    () => findUnappliedVoidedPayableRollbacks({ entries: journalEntries, payables, accounts }),
    [journalEntries, payables, accounts],
  );
  const voidedRestoreTotalCents = useMemo(
    () => voidedRollbacks.reduce((sum, r) => sum + r.rollbackCents, 0),
    [voidedRollbacks],
  );

  const diffCents = summary.totalOutstandingCents - ledgerPayableCents;

  // Contacts eligible for payables (supplier or both)
  const supplierContacts = useMemo(
    () => contacts.filter((c) => c.kind === 'supplier' || c.kind === 'both'),
    [contacts],
  );

  const vendorSuggestions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of supplierContacts) {
      map.set(c.name.trim().toLowerCase(), c.name.trim());
    }
    for (const v of vendorBalances) {
      if (!map.has(v.vendorKey)) map.set(v.vendorKey, v.vendorName);
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b));
  }, [supplierContacts, vendorBalances]);

  // Form state
  const [entryMode, setEntryMode] = useState<PayableEntryMode>('bill');
  const [vendorName, setVendorName] = useState('');
  const [description, setDescription] = useState('');
  const [issueDate, setIssueDate] = useState(todayStr);
  const [dueDate, setDueDate] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [notes, setNotes] = useState('');
  const [costCenterId, setCostCenterId] = useState('');
  const [alsoPostEntry, setAlsoPostEntry] = useState(true);
  const [debitAccountId, setDebitAccountId] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const matchedContact = useMemo(() => {
    const key = vendorName.trim().toLowerCase();
    if (!key) return null;
    return supplierContacts.find((c) => c.name.trim().toLowerCase() === key) ?? null;
  }, [vendorName, supplierContacts]);

  const modeAccounts = useMemo(() => {
    if (entryMode === 'loan') return cashAccounts;
    if (entryMode === 'starting') return startingAccounts;
    return expenseAccounts;
  }, [entryMode, cashAccounts, startingAccounts, expenseAccounts]);

  const effectiveDebitAccountId = useMemo(() => {
    if (modeAccounts.some((a) => a.id === debitAccountId)) return debitAccountId;
    return modeAccounts[0]?.id ?? '';
  }, [modeAccounts, debitAccountId]);

  const handleModeChange = (nextMode: PayableEntryMode) => {
    setEntryMode(nextMode);
    if (nextMode === 'loan') setDebitAccountId(cashAccounts[0]?.id ?? '');
    else if (nextMode === 'starting') setDebitAccountId(startingAccounts[0]?.id ?? '');
    else setDebitAccountId(expenseAccounts[0]?.id ?? '');
  };

  // Sub-tabs & filters
  const [recordsTab, setRecordsTab] = useState<'balances' | 'history'>('balances');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [historyKindFilter, setHistoryKindFilter] = useState<HistoryKindFilter>('all');
  const [selectedVendorKey, setSelectedVendorKey] = useState<string | null>(null);

  // Payment modal state
  const [paymentTarget, setPaymentTarget] = useState<PayableItem | null>(null);
  const [paymentDate, setPaymentDate] = useState(todayStr);
  const [paymentAmountInput, setPaymentAmountInput] = useState('');
  const [paymentAccountId, setPaymentAccountId] = useState(cashAccounts[0]?.id ?? '');
  const [paymentCostCenterId, setPaymentCostCenterId] = useState('');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSaving, setPaymentSaving] = useState(false);

  const openPayables = useMemo(
    () =>
      payables.filter(
        (item) => Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0)) > 0,
      ),
    [payables],
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return payables.filter((item) => {
      const remaining = Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0));
      const overdue = isPayableOverdue(item, realTodayStr);
      if (selectedVendorKey && item.vendorName.trim().toLowerCase() !== selectedVendorKey) {
        return false;
      }
      if (statusFilter === 'open' && remaining <= 0) return false;
      if (statusFilter === 'paid' && remaining > 0) return false;
      if (statusFilter === 'overdue' && !overdue) return false;
      if (q) {
        const hay = `${item.vendorName} ${item.description} ${item.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [payables, selectedVendorKey, statusFilter, searchQuery, realTodayStr]);

  const filteredActivity = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activityRows.filter((row) => {
      if (selectedVendorKey) {
        const match =
          row.vendorLabel.toLowerCase() === selectedVendorKey ||
          row.memo.toLowerCase().includes(selectedVendorKey);
        if (!match) return false;
      }
      if (historyKindFilter !== 'all' && row.kind !== historyKindFilter) return false;
      if (q) {
        const hay = `${row.entryNumber} ${row.vendorLabel} ${row.memo} ${row.counterAccountLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activityRows, selectedVendorKey, historyKindFilter, searchQuery]);

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const amountCents = parseMoneyToCents(amountInput);
    const liabilityAccountCode: '2100' | '2200' = entryMode === 'loan' ? '2200' : '2100';
    const res = await onAddPayable({
      vendorName,
      description,
      issueDate,
      dueDate,
      amountCents,
      notes,
      alsoPostEntry,
      debitAccountId: effectiveDebitAccountId,
      liabilityAccountCode,
      costCenterId: costCenterId || undefined,
    });
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error ?? 'Could not save payable.' });
      return;
    }
    setVendorName('');
    setDescription('');
    setAmountInput('');
    setDueDate('');
    setNotes('');
    setFeedback({
      ok: true,
      text:
        entryMode === 'loan'
          ? 'Recorded borrowed money and added to payables.'
          : 'Payable bill added.',
    });
  };

  const openPaymentModal = (item: PayableItem) => {
    const remaining = Math.max(0, (item.amountCents ?? 0) - (item.paidCents ?? 0));
    setPaymentTarget(item);
    setPaymentDate(todayStr);
    setPaymentAmountInput((remaining / 100).toFixed(2));
    setPaymentAccountId(cashAccounts[0]?.id ?? '');
    setPaymentCostCenterId('');
    setPaymentError(null);
  };

  const openQuickPaymentForVendor = (vendorKey?: string | null) => {
    const match = vendorKey
      ? openPayables.find((item) => item.vendorName.trim().toLowerCase() === vendorKey)
      : undefined;
    const target = match ?? openPayables[0];
    if (target) openPaymentModal(target);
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
      const res = await onRecordPayment({
        payableId: paymentTarget.id,
        paymentDate,
        paymentCents,
        paymentAccountId: paymentAccountId || cashAccounts[0]?.id || '',
        costCenterId: paymentCostCenterId || undefined,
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
            Payables (Who You Owe)
          </h2>
          <p className="text-xs text-[#8B949E] mt-0.5">
            Track unpaid supplier bills and borrowed loans, record partial or full payments, and keep balances synced to 2100 &amp; 2200.
          </p>
        </div>

        {openPayables.length > 0 && (
          <button
            type="button"
            onClick={() => openQuickPaymentForVendor(selectedVendorKey)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors whitespace-nowrap"
          >
            <Banknote className="w-3.5 h-3.5" />
            Record Payment
          </button>
        )}
      </div>

      {/* Summary Cards */}
      <section aria-label="Payables summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Total You Owe</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-amber-400 mt-1.5">
            {formatMoney(summary.totalOutstandingCents, currency)}
          </div>
          <div className="text-xs font-mono tabular-nums mt-1 text-[#6E7681]">
            {summary.openCount} open ·{' '}
            <span className={summary.overdueCount > 0 ? 'text-red-400' : 'text-[#6E7681]'}>
              {summary.overdueCount} overdue
            </span>
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Paid So Far</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1.5">
            {formatMoney(summary.totalPaidCents, currency)}
          </div>
          <div className="text-xs text-[#6E7681] font-mono tabular-nums mt-1">
            Out of {formatMoney(summary.totalBilledCents, currency)} total
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Suppliers / Lenders</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1.5">
            {summary.vendorCount}
          </div>
          <div className="text-xs text-[#6E7681] mt-1">With unpaid balances</div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">In Books (2100 + 2200)</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1.5">
            {formatMoney(ledgerPayableCents, currency)}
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
      {(payables.length > 0 || ledgerPayableCents !== 0) && (
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            {diffCents === 0 ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <span className="text-[#E6EDF3]">
              Payables List vs. Books (2100 + 2200):{' '}
              <span className={`font-mono font-medium ${diffCents === 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                {diffCents === 0
                  ? 'Matches Books'
                  : `Difference of ${formatMoney(Math.abs(diffCents), currency)}`}
              </span>
            </span>
          </div>

          {diffCents !== 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {voidedRollbacks.length > 0 && onRestoreVoidedPayments && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await onRestoreVoidedPayments();
                    setFeedback(
                      res.ok
                        ? { ok: true, text: res.message ?? 'Voided payment restored.' }
                        : { ok: false, text: res.error ?? 'Could not restore voided payment.' },
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-200 bg-amber-950/60 hover:bg-amber-900/60 border border-amber-700/70 rounded whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Restore Voided Payment ({formatMoney(voidedRestoreTotalCents, currency, true)})
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const res = await onSyncPayablesToLedger(diffCents, activePeriod, '2100');
                  setFeedback(
                    res.ok
                      ? { ok: true, text: 'Books updated to match your payables list.' }
                      : { ok: false, text: res.error ?? 'Could not sync books.' },
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Sync Books to Match List
              </button>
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
          <button type="button" onClick={() => setFeedback(null)} className="text-[#8B949E] hover:text-[#E6EDF3]">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Add Payable Form */}
        <form
          onSubmit={handleAddSubmit}
          className="xl:col-span-4 bg-[#11161F] border border-[#1E2736] rounded-lg p-5 space-y-3.5 h-fit"
        >
          <h3 className="text-sm font-semibold text-[#E6EDF3] font-display">Add Who You Owe</h3>

          <div>
            <span className="block text-xs text-[#8B949E] mb-1.5">What Happened?</span>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => handleModeChange('bill')}
                aria-pressed={entryMode === 'bill'}
                className={`px-2 py-1.5 text-[11px] font-medium rounded border transition-colors ${
                  entryMode === 'bill'
                    ? 'bg-emerald-950/40 border-emerald-700/70 text-emerald-300'
                    : 'bg-[#0A0E14] border-[#242E3F] text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                Unpaid Bill
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('loan')}
                aria-pressed={entryMode === 'loan'}
                className={`px-2 py-1.5 text-[11px] font-medium rounded border transition-colors ${
                  entryMode === 'loan'
                    ? 'bg-amber-950/40 border-amber-700/70 text-amber-300'
                    : 'bg-[#0A0E14] border-[#242E3F] text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                Borrowed Money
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

          <datalist id="payable-vendor-suggestions">
            {vendorSuggestions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>

          <div>
            <label htmlFor="ap-vendor" className="block text-xs text-[#8B949E] mb-1">
              Supplier / Lender Name
            </label>
            <input
              id="ap-vendor"
              type="text"
              required
              maxLength={100}
              list="payable-vendor-suggestions"
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              placeholder="e.g. Meralco or Metro Supply"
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
            <label htmlFor="ap-desc" className="block text-xs text-[#8B949E] mb-1">
              What It&apos;s For
            </label>
            <input
              id="ap-desc"
              type="text"
              required
              maxLength={160}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                entryMode === 'loan'
                  ? 'e.g. Working capital loan'
                  : entryMode === 'starting'
                  ? 'e.g. Unpaid balance prior to GitBooks'
                  : 'e.g. Supplies invoice #502'
              }
              className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ap-date" className="block text-xs text-[#8B949E] mb-1">
                Date
              </label>
              <input
                id="ap-date"
                type="date"
                required
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="ap-due" className="block text-xs text-[#8B949E] mb-1">
                Due Date (Optional)
              </label>
              <input
                id="ap-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ap-amount" className="block text-xs text-[#8B949E] mb-1">
              {entryMode === 'loan' ? 'Amount Borrowed' : 'Amount Owed'}
            </label>
            <input
              id="ap-amount"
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

          {activeCostCenters.length > 0 && (
            <div>
              <label htmlFor="ap-cc" className="block text-xs text-[#8B949E] mb-1">
                Cost Center (Optional)
              </label>
              <select
                id="ap-cc"
                value={costCenterId}
                onChange={(e) => setCostCenterId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              >
                <option value="">None (Unassigned)</option>
                {activeCostCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} · {cc.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="ap-notes" className="block text-xs text-[#8B949E] mb-1">
              Notes (Optional)
            </label>
            <input
              id="ap-notes"
              type="text"
              maxLength={200}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Reference number or terms"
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
              <span>
                Also record in books ({entryMode === 'loan' ? '2200 Loans Payable' : '2100 Bills Payable'})
              </span>
            </label>

            {alsoPostEntry && (
              <div className="space-y-1">
                <label htmlFor="ap-debit" className="block text-xs text-[#8B949E]">
                  {entryMode === 'loan'
                    ? 'Deposited To (Cash / Bank)'
                    : entryMode === 'starting'
                    ? 'Offset Account'
                    : 'Expense / Asset Account'}
                </label>
                <select
                  id="ap-debit"
                  value={effectiveDebitAccountId}
                  onChange={(e) => setDebitAccountId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                >
                  {modeAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} · {acc.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            {entryMode === 'loan' ? 'Save Loan' : 'Save Payable'}
          </button>
        </form>

        {/* Right Side */}
        <div className="xl:col-span-8 space-y-5">
          {/* Grouped Per-Vendor Balances */}
          <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <h3 className="text-sm font-semibold text-[#E6EDF3] font-display">
                  Balance by Supplier / Lender
                </h3>
              </div>
              {selectedVendorKey && (
                <button
                  type="button"
                  onClick={() => setSelectedVendorKey(null)}
                  className="text-xs text-emerald-400 hover:text-emerald-300"
                >
                  Show All Suppliers
                </button>
              )}
            </div>

            {vendorBalances.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#6E7681]">
                No suppliers or unpaid bills yet. Add a bill or loan on the left to track per-vendor balances.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                      <th className="py-2 pr-3">Supplier / Lender</th>
                      <th className="py-2 pr-3">Open</th>
                      <th className="py-2 pr-3 text-right">Billed / Loan</th>
                      <th className="py-2 pr-3 text-right">Paid</th>
                      <th className="py-2 pr-3 text-right">Remaining</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A2230] text-xs">
                    {vendorBalances.map((vendor) => {
                      const isSelected = selectedVendorKey === vendor.vendorKey;
                      return (
                        <tr
                          key={vendor.vendorKey}
                          className={isSelected ? 'bg-[#161F2D]' : 'hover:bg-[#151C28]'}
                        >
                          <td className="py-2.5 pr-3">
                            <div className="text-[#E6EDF3] font-medium">{vendor.vendorName}</div>
                            <div className="text-[11px] text-[#6E7681] font-mono">
                              {vendor.itemCount} {vendor.itemCount === 1 ? 'record' : 'records'}
                              {vendor.overdueCount > 0 && (
                                <span className="text-red-400"> · {vendor.overdueCount} overdue</span>
                              )}
                              {vendor.earliestDueDate && <span> · Due {vendor.earliestDueDate}</span>}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-[#8B949E]">
                            {vendor.openCount}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#8B949E]">
                            {formatMoney(vendor.totalBilledCents, currency)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#8B949E]">
                            {formatMoney(vendor.totalPaidCents, currency)}
                          </td>
                          <td
                            className={`py-2.5 pr-3 text-right font-mono tabular-nums font-medium ${
                              vendor.remainingCents > 0 ? 'text-amber-400' : 'text-[#6E7681]'
                            }`}
                          >
                            {formatMoney(vendor.remainingCents, currency)}
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {vendor.remainingCents > 0 && (
                                <button
                                  type="button"
                                  aria-label={`Record payment for ${vendor.vendorName}`}
                                  onClick={() => openQuickPaymentForVendor(vendor.vendorKey)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-300 border border-emerald-800/60 bg-emerald-950/30 hover:bg-emerald-900/40 rounded transition-colors"
                                >
                                  <Banknote className="w-3 h-3" />
                                  Pay
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedVendorKey(isSelected ? null : vendor.vendorKey)}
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

          {/* Records / Payment History */}
          <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2736] pb-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRecordsTab('balances')}
                  className={`px-3 py-1.5 text-xs font-medium rounded border transition-colors ${
                    recordsTab === 'balances'
                      ? 'bg-[#161F2D] border-[#2C3A52] text-emerald-400'
                      : 'border-transparent text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  Payable Records ({filteredItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRecordsTab('history')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors ${
                    recordsTab === 'history'
                      ? 'bg-[#161F2D] border-[#2C3A52] text-emerald-400'
                      : 'border-transparent text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  Payment &amp; Loan History ({filteredActivity.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6E7681] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    aria-label="Search payables"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search supplier or bill..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500 w-44"
                  />
                </div>

                {recordsTab === 'balances' ? (
                  <select
                    aria-label="Filter by payable status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                    className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  >
                    <option value="all">All Status</option>
                    <option value="open">Unpaid &amp; Partial</option>
                    <option value="overdue">Overdue</option>
                    <option value="paid">Paid</option>
                  </select>
                ) : (
                  <select
                    aria-label="Filter payable activity"
                    value={historyKindFilter}
                    onChange={(e) => setHistoryKindFilter(e.target.value as HistoryKindFilter)}
                    className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  >
                    <option value="all">All Activity</option>
                    <option value="payment">Payments Made</option>
                    <option value="loan">Loans Borrowed</option>
                    <option value="bill">Unpaid Bills</option>
                  </select>
                )}
              </div>
            </div>

            {recordsTab === 'balances' ? (
              filteredItems.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#6E7681]">
                  {payables.length === 0
                    ? 'No payable records yet.'
                    : 'No records match your search or filter.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                        <th className="py-2 pr-2.5">Supplier &amp; Item</th>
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
                        const overdue = isPayableOverdue(item, realTodayStr);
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
                              <div className="text-[#E6EDF3] font-medium">{item.vendorName}</div>
                              <div className="text-[#8B949E] text-[11px]">
                                {item.description}
                                {item.liabilityAccountCode === '2200' && (
                                  <span className="ml-1.5 font-mono text-[10px] text-amber-300">2200 Loan</span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-[#6E7681] mt-0.5">
                                {item.issueDate}
                                {item.dueDate && (
                                  <span className={overdue ? 'text-red-400' : 'text-[#6E7681]'}>
                                    {' '}· Due {item.dueDate}
                                  </span>
                                )}
                              </div>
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
                                remaining > 0 ? 'text-amber-400' : 'text-[#6E7681]'
                              }`}
                            >
                              {formatMoney(remaining, currency)}
                            </td>
                            <td className="py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {safePaid > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedVendorKey(item.vendorName.trim().toLowerCase());
                                      setHistoryKindFilter('payment');
                                      setRecordsTab('history');
                                    }}
                                    className="px-2 py-1 text-[11px] text-[#8B949E] hover:text-[#E6EDF3] border border-[#242E3F] rounded transition-colors"
                                  >
                                    History
                                  </button>
                                )}
                                {remaining > 0 && (
                                  <button
                                    type="button"
                                    aria-label={`Record payment for ${item.vendorName} - ${item.description}`}
                                    onClick={() => openPaymentModal(item)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-300 border border-emerald-800/60 bg-emerald-950/30 hover:bg-emerald-900/40 rounded transition-colors"
                                  >
                                    <Banknote className="w-3 h-3" />
                                    Pay
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label={`Delete ${item.vendorName} - ${item.description}`}
                                  onClick={() => onDeletePayable(item.id)}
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
                No payable payments or loans recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Description</th>
                      <th className="py-2 pr-3">Account</th>
                      <th className="py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A2230] text-xs">
                    {filteredActivity.map((row) => (
                      <tr key={row.entryId} className="hover:bg-[#151C28]">
                        <td className="py-2.5 pr-3 font-mono text-[#8B949E] whitespace-nowrap">
                          {row.date}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <span
                            className={`text-[11px] font-mono ${
                              row.kind === 'payment'
                                ? 'text-emerald-400'
                                : row.kind === 'loan'
                                ? 'text-amber-400'
                                : 'text-[#8B949E]'
                            }`}
                          >
                            {row.kind === 'payment' ? 'Paid' : row.kind === 'loan' ? 'Loan' : 'Bill'}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-[#E6EDF3]">
                          <div>{row.memo}</div>
                          <div className="text-[11px] font-mono text-[#6E7681]">{row.entryNumber}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-[#8B949E] whitespace-nowrap">
                          {row.counterAccountLabel}
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                            row.kind === 'payment' ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {formatMoney(row.amountCents, currency)}
                        </td>
                      </tr>
                    ))}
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
          role="dialog"
          aria-modal="true"
          aria-labelledby="ap-pay-modal-title"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="bg-[#11161F] border border-[#242E3F] rounded-lg w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1E2736]">
              <h3 id="ap-pay-modal-title" className="text-sm font-semibold text-[#E6EDF3] font-display">
                Record Payable Payment
              </h3>
              <button
                type="button"
                aria-label="Close payment dialog"
                onClick={() => setPaymentTarget(null)}
                className="text-[#8B949E] hover:text-[#E6EDF3]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePaymentSubmit} className="p-5 space-y-4">
              {openPayables.length > 1 && (
                <div>
                  <label htmlFor="ap-pay-target" className="block text-xs text-[#8B949E] mb-1">
                    Applying Payment To
                  </label>
                  <select
                    id="ap-pay-target"
                    value={paymentTarget.id}
                    onChange={(e) => {
                      const next = openPayables.find((p) => p.id === e.target.value);
                      if (next) openPaymentModal(next);
                    }}
                    className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  >
                    {openPayables.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.vendorName} — {p.description} ({formatMoney(p.amountCents - p.paidCents, currency)} left)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="bg-[#0A0E14] border border-[#1E2736] rounded p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-[#8B949E]">Supplier:</span>
                  <span className="text-[#E6EDF3] font-medium">{paymentTarget.vendorName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#8B949E]">Remaining Balance:</span>
                  <span className="text-amber-400 font-mono font-medium">
                    {formatMoney(Math.max(0, paymentTarget.amountCents - paymentTarget.paidCents), currency)}
                  </span>
                </div>
              </div>

              {paymentError && (
                <div role="alert" className="px-3 py-2 text-xs text-red-300 bg-red-950/40 border border-red-800/60 rounded">
                  {paymentError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ap-pay-date" className="block text-xs text-[#8B949E] mb-1">
                    Payment Date
                  </label>
                  <input
                    id="ap-pay-date"
                    type="date"
                    required
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="ap-pay-amount" className="block text-xs text-[#8B949E] mb-1">
                    Amount Paid
                  </label>
                  <input
                    id="ap-pay-amount"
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
                <label htmlFor="ap-pay-account" className="block text-xs text-[#8B949E] mb-1">
                  Paid From (Cash / Bank)
                </label>
                <select
                  id="ap-pay-account"
                  value={paymentAccountId || cashAccounts[0]?.id || ''}
                  onChange={(e) => setPaymentAccountId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                >
                  {cashAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} · {acc.name}
                    </option>
                  ))}
                </select>
              </div>

              {activeCostCenters.length > 0 && (
                <div>
                  <label htmlFor="ap-pay-cc" className="block text-xs text-[#8B949E] mb-1">
                    Cost Center (Optional)
                  </label>
                  <select
                    id="ap-pay-cc"
                    value={paymentCostCenterId}
                    onChange={(e) => setPaymentCostCenterId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">None (Unassigned)</option>
                    {activeCostCenters.map((cc) => (
                      <option key={cc.id} value={cc.id}>
                        {cc.code} · {cc.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1E2736]">
                <button
                  type="button"
                  onClick={() => setPaymentTarget(null)}
                  className="px-3.5 py-2 text-xs text-[#8B949E] hover:text-[#E6EDF3]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={paymentSaving}
                  className="px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded"
                >
                  {paymentSaving ? 'Saving...' : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
