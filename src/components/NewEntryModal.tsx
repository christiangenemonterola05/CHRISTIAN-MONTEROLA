import React, { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, Plus, Trash2, X } from 'lucide-react';
import {
  formatMoney,
  getDefaultDateForPeriod,
  parseMoneyToCents,
  validateJournalEntryLines,
} from '../accounting/engine';
import type {
  Account,
  CostCenter,
  CurrencyCode,
  EntryTemplate,
  EntryTemplateMode,
  JournalEntry,
  JournalLine,
  JournalStatus,
} from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';

interface NewEntryModalProps {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  costCenters?: CostCenter[];
  entryTemplates?: EntryTemplate[];
  currency: CurrencyCode;
  defaultPeriod: string;
  editingEntry?: JournalEntry | null;
  onSubmit: (input: {
    date: string;
    memo: string;
    reference: string;
    receiptNote?: string;
    costCenterId?: string;
    source: JournalEntry['source'];
    status: JournalStatus;
    lines: JournalLine[];
  }) => Promise<StoreActionResult>;
  onUpdate?: (input: {
    entryId: string;
    date: string;
    memo: string;
    reference: string;
    receiptNote?: string;
    costCenterId?: string;
    lines: JournalLine[];
  }) => Promise<StoreActionResult>;
  onSaveTemplate?: (input: {
    name: string;
    mode: EntryTemplateMode;
    memo: string;
    amountCents: number;
    categoryAccountId: string;
    paymentAccountId: string;
    costCenterId?: string;
    reference?: string;
  }) => Promise<StoreActionResult>;
  onDeleteTemplate?: (id: string) => Promise<void>;
}

interface DraftLine {
  key: string;
  accountId: string;
  debitInput: string;
  creditInput: string;
  memo: string;
  costCenterId?: string;
}

export const NewEntryModal: React.FC<NewEntryModalProps> = ({
  open,
  onClose,
  accounts,
  costCenters = [],
  entryTemplates = [],
  currency,
  defaultPeriod,
  editingEntry,
  onSubmit,
  onUpdate,
  onSaveTemplate,
  onDeleteTemplate,
}) => {
  const activeAccounts = useMemo(() => accounts.filter((a) => a.isActive), [accounts]);
  const activeCostCenters = useMemo(() => costCenters.filter((c) => c.isActive), [costCenters]);
  const expenseAccounts = useMemo(
    () => activeAccounts.filter((a) => a.type === 'expense'),
    [activeAccounts],
  );
  const revenueAccounts = useMemo(
    () => activeAccounts.filter((a) => a.type === 'revenue'),
    [activeAccounts],
  );
  const fundingAccounts = useMemo(
    () => activeAccounts.filter((a) => a.isCash || a.type === 'liability'),
    [activeAccounts],
  );
  const payableAccounts = useMemo(
    () => activeAccounts.filter((a) => a.type === 'liability'),
    [activeAccounts],
  );
  const cashAccounts = useMemo(
    () => activeAccounts.filter((a) => a.isCash),
    [activeAccounts],
  );

  const isEditing = Boolean(editingEntry);

  const [mode, setMode] = useState<'quick_expense' | 'quick_income' | 'payable_payment' | 'double_entry'>('quick_expense');
  const [date, setDate] = useState(() => getDefaultDateForPeriod(defaultPeriod));
  const [memo, setMemo] = useState('');
  const [reference, setReference] = useState('');
  const [receiptNote, setReceiptNote] = useState('');
  const [costCenterId, setCostCenterId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [categoryAccountId, setCategoryAccountId] = useState(expenseAccounts[0]?.id ?? '');
  const [paymentAccountId, setPaymentAccountId] = useState(fundingAccounts[0]?.id ?? '');
  const [savingTplOpen, setSavingTplOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplMessage, setTplMessage] = useState<string | null>(null);

  const [lines, setLines] = useState<DraftLine[]>([
    {
      key: 'l1',
      accountId: expenseAccounts[0]?.id ?? activeAccounts[0]?.id ?? '',
      debitInput: '',
      creditInput: '',
      memo: '',
    },
    {
      key: 'l2',
      accountId: cashAccounts[0]?.id ?? activeAccounts[1]?.id ?? '',
      debitInput: '',
      creditInput: '',
      memo: '',
    },
  ]);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setSavingTplOpen(false);
    setTplName('');
    setTplMessage(null);
    if (editingEntry) {
      setDate(editingEntry.date);
      setMemo(editingEntry.memo);
      setReference(editingEntry.reference);
      setReceiptNote(editingEntry.receiptNote ?? '');
      setCostCenterId(editingEntry.costCenterId ?? '');

      const twoLines = editingEntry.lines.length === 2;
      const drLine = editingEntry.lines.find((l) => l.debitCents > 0);
      const crLine = editingEntry.lines.find((l) => l.creditCents > 0);
      const activeIds = new Set(activeAccounts.map((a) => a.id));

      if (
        twoLines &&
        drLine &&
        crLine &&
        editingEntry.source === 'quick_expense' &&
        expenseAccounts.some((a) => a.id === drLine.accountId) &&
        fundingAccounts.some((a) => a.id === crLine.accountId)
      ) {
        setMode('quick_expense');
        setAmountInput((drLine.debitCents / 100).toFixed(2));
        setCategoryAccountId(drLine.accountId);
        setPaymentAccountId(crLine.accountId);
      } else if (
        twoLines &&
        drLine &&
        crLine &&
        editingEntry.source === 'quick_income' &&
        revenueAccounts.some((a) => a.id === crLine.accountId) &&
        cashAccounts.some((a) => a.id === drLine.accountId)
      ) {
        setMode('quick_income');
        setAmountInput((crLine.creditCents / 100).toFixed(2));
        setCategoryAccountId(crLine.accountId);
        setPaymentAccountId(drLine.accountId);
      } else if (
        twoLines &&
        drLine &&
        crLine &&
        editingEntry.source === 'payable_payment' &&
        payableAccounts.some((a) => a.id === drLine.accountId) &&
        cashAccounts.some((a) => a.id === crLine.accountId)
      ) {
        setMode('payable_payment');
        setAmountInput((drLine.debitCents / 100).toFixed(2));
        setCategoryAccountId(drLine.accountId);
        setPaymentAccountId(crLine.accountId);
      } else {
        setMode('double_entry');
        setLines(
          editingEntry.lines.map((l, idx) => ({
            key: `edit-${idx}-${Date.now()}`,
            accountId: activeIds.has(l.accountId) ? l.accountId : (activeAccounts[0]?.id ?? l.accountId),
            debitInput: l.debitCents > 0 ? (l.debitCents / 100).toFixed(2) : '',
            creditInput: l.creditCents > 0 ? (l.creditCents / 100).toFixed(2) : '',
            memo: l.memo ?? '',
            costCenterId: l.costCenterId ?? '',
          })),
        );
      }
      return;
    }

    setMode('quick_expense');
    setDate(getDefaultDateForPeriod(defaultPeriod));
    setMemo('');
    setReference('');
    setReceiptNote('');
    setCostCenterId('');
    setAmountInput('');
    setCategoryAccountId(expenseAccounts[0]?.id ?? '');
    setPaymentAccountId(fundingAccounts[0]?.id ?? '');
    setLines([
      {
        key: 'l1',
        accountId: expenseAccounts[0]?.id ?? activeAccounts[0]?.id ?? '',
        debitInput: '',
        creditInput: '',
        memo: '',
      },
      {
        key: 'l2',
        accountId: cashAccounts[0]?.id ?? activeAccounts[1]?.id ?? '',
        debitInput: '',
        creditInput: '',
        memo: '',
      },
    ]);
  }, [
    open,
    editingEntry,
    defaultPeriod,
    activeAccounts,
    expenseAccounts,
    revenueAccounts,
    fundingAccounts,
    payableAccounts,
    cashAccounts,
  ]);

  if (!open) return null;

  const builtLines: JournalLine[] = (() => {
    const accMap = new Map(activeAccounts.map((a) => [a.id, a]));
    if (mode === 'quick_expense') {
      const cents = parseMoneyToCents(amountInput);
      const expAcc = accMap.get(categoryAccountId || expenseAccounts[0]?.id || '');
      const payAcc = accMap.get(paymentAccountId || fundingAccounts[0]?.id || '');
      if (!expAcc || !payAcc) return [];
      return [
        {
          accountId: expAcc.id,
          accountCode: expAcc.code,
          accountName: expAcc.name,
          debitCents: cents,
          creditCents: 0,
          memo: memo.trim(),
        },
        {
          accountId: payAcc.id,
          accountCode: payAcc.code,
          accountName: payAcc.name,
          debitCents: 0,
          creditCents: cents,
          memo: `Paid via ${payAcc.name}`,
        },
      ];
    }
    if (mode === 'quick_income') {
      const cents = parseMoneyToCents(amountInput);
      const revAcc = accMap.get(categoryAccountId || revenueAccounts[0]?.id || '');
      const destAcc = accMap.get(paymentAccountId || cashAccounts[0]?.id || '');
      if (!revAcc || !destAcc) return [];
      return [
        {
          accountId: destAcc.id,
          accountCode: destAcc.code,
          accountName: destAcc.name,
          debitCents: cents,
          creditCents: 0,
          memo: `Deposited to ${destAcc.name}`,
        },
        {
          accountId: revAcc.id,
          accountCode: revAcc.code,
          accountName: revAcc.name,
          debitCents: 0,
          creditCents: cents,
          memo: memo.trim(),
        },
      ];
    }

    if (mode === 'payable_payment') {
      const cents = parseMoneyToCents(amountInput);
      const debtAcc = accMap.get(categoryAccountId || payableAccounts[0]?.id || '');
      const payAcc = accMap.get(paymentAccountId || cashAccounts[0]?.id || '');
      if (!debtAcc || !payAcc) return [];
      return [
        {
          accountId: debtAcc.id,
          accountCode: debtAcc.code,
          accountName: debtAcc.name,
          debitCents: cents,
          creditCents: 0,
          memo: memo.trim(),
        },
        {
          accountId: payAcc.id,
          accountCode: payAcc.code,
          accountName: payAcc.name,
          debitCents: 0,
          creditCents: cents,
          memo: `Paid from ${payAcc.name}`,
        },
      ];
    }

    return lines.map((l) => {
      const acc = accMap.get(l.accountId);
      return {
        accountId: l.accountId,
        accountCode: acc?.code ?? '',
        accountName: acc?.name ?? '',
        debitCents: parseMoneyToCents(l.debitInput),
        creditCents: parseMoneyToCents(l.creditInput),
        memo: l.memo.trim(),
        ...(l.costCenterId ? { costCenterId: l.costCenterId } : {}),
      };
    });
  })();

  const validation = validateJournalEntryLines(builtLines, activeAccounts, currency);

  const handleModeSwitch = (next: 'quick_expense' | 'quick_income' | 'payable_payment' | 'double_entry') => {
    setMode(next);
    setErrorMsg(null);
    if (next === 'quick_expense') {
      setCategoryAccountId(expenseAccounts[0]?.id ?? '');
      setPaymentAccountId(fundingAccounts[0]?.id ?? '');
    } else if (next === 'quick_income') {
      setCategoryAccountId(revenueAccounts[0]?.id ?? '');
      setPaymentAccountId(cashAccounts[0]?.id ?? '');
    } else if (next === 'payable_payment') {
      setCategoryAccountId(payableAccounts[0]?.id ?? '');
      setPaymentAccountId(cashAccounts[0]?.id ?? '');
    }
  };

  const handleAddLine = () => {
    if (lines.length >= 20) return;
    setLines((prev) => [
      ...prev,
      {
        key: `l-${Date.now()}-${prev.length}`,
        accountId: activeAccounts[0]?.id ?? '',
        debitInput: '',
        creditInput: '',
        memo: '',
      },
    ]);
  };

  const handleRemoveLine = (key: string) => {
    if (lines.length <= 2) return;
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const handleSave = async (status: JournalStatus) => {
    setErrorMsg(null);
    if (!memo.trim()) {
      setErrorMsg('Please enter a short note or description.');
      return;
    }
    if (!validation.valid) {
      setErrorMsg(validation.error ?? 'Debits and credits must match.');
      return;
    }

    setSubmitting(true);
    const result =
      editingEntry && onUpdate
        ? await onUpdate({
            entryId: editingEntry.id,
            date,
            memo: memo.trim(),
            reference: reference.trim(),
            receiptNote: receiptNote.trim(),
            costCenterId: costCenterId || undefined,
            lines: builtLines,
          })
        : await onSubmit({
            date,
            memo: memo.trim(),
            reference: reference.trim(),
            receiptNote: receiptNote.trim(),
            costCenterId: costCenterId || undefined,
            source: mode === 'double_entry' ? 'manual' : mode,
            status,
            lines: builtLines,
          });
    setSubmitting(false);

    if (!result.ok) {
      setErrorMsg(result.error ?? 'Could not save entry.');
      return;
    }

    setMemo('');
    setReference('');
    setReceiptNote('');
    setAmountInput('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-entry-modal-title"
    >
      <div className="bg-[#11161F] border border-[#242E3F] rounded-lg w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#1E2736]">
          <div>
            <h2 id="new-entry-modal-title" className="text-base font-semibold text-[#E6EDF3] font-display">
              {isEditing ? `Edit Entry (${editingEntry?.entryNumber})` : 'Add Entry'}
            </h2>
            <p className="text-xs text-[#8B949E] mt-0.5">
              Every entry keeps your debits and credits balanced automatically
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close entry dialog"
            className="p-2 text-[#8B949E] hover:text-[#E6EDF3] rounded hover:bg-[#18202C] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-1 bg-[#0A0E14] border border-[#1E2736] rounded-md gap-1">
              <button
                type="button"
                onClick={() => handleModeSwitch('quick_expense')}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  mode === 'quick_expense'
                    ? 'bg-[#18202C] text-emerald-400'
                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                Expense
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('quick_income')}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  mode === 'quick_income'
                    ? 'bg-[#18202C] text-emerald-400'
                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                Income
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('payable_payment')}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  mode === 'payable_payment'
                    ? 'bg-[#18202C] text-emerald-400'
                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                Pay Bill / Loan
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('double_entry')}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  mode === 'double_entry'
                    ? 'bg-[#18202C] text-emerald-400'
                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                Journal Entry
              </button>
            </div>

            {!isEditing && mode !== 'double_entry' && onSaveTemplate && (
              <button
                type="button"
                onClick={() => {
                  setSavingTplOpen((prev) => !prev);
                  if (!tplName && memo.trim()) setTplName(memo.trim().slice(0, 40));
                  setTplMessage(null);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-[#8B949E] hover:text-emerald-300 border border-[#242E3F] hover:border-emerald-800/60 rounded transition-colors"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Save as Template
              </button>
            )}
          </div>

          {!isEditing && entryTemplates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#6E7681] mr-1">Quick Templates:</span>
              {entryTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="inline-flex items-center bg-[#0A0E14] border border-[#242E3F] rounded overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMode(tpl.mode);
                      setMemo(tpl.memo);
                      setReference(tpl.reference);
                      setAmountInput(tpl.amountCents > 0 ? (tpl.amountCents / 100).toFixed(2) : '');
                      setCategoryAccountId(tpl.categoryAccountId);
                      setPaymentAccountId(tpl.paymentAccountId);
                      setCostCenterId(tpl.costCenterId ?? '');
                      setErrorMsg(null);
                    }}
                    className="px-2.5 py-1 text-[11px] text-[#E6EDF3] hover:text-emerald-300 hover:bg-[#161F2D] transition-colors"
                  >
                    {tpl.name}
                  </button>
                  {onDeleteTemplate && (
                    <button
                      type="button"
                      aria-label={`Delete template ${tpl.name}`}
                      onClick={() => onDeleteTemplate(tpl.id)}
                      className="px-1.5 py-1 text-[#6E7681] hover:text-red-400 border-l border-[#1E2736]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {savingTplOpen && onSaveTemplate && mode !== 'double_entry' && (
            <div className="flex flex-wrap items-center gap-2 p-2.5 bg-[#0A0E14] border border-[#242E3F] rounded">
              <input
                type="text"
                aria-label="Template name"
                maxLength={80}
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="Template name (e.g. Monthly Internet)"
                className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await onSaveTemplate({
                    name: tplName,
                    mode,
                    memo,
                    amountCents: parseMoneyToCents(amountInput),
                    categoryAccountId,
                    paymentAccountId,
                    costCenterId,
                    reference,
                  });
                  if (!res.ok) {
                    setErrorMsg(res.error ?? 'Could not save template.');
                    return;
                  }
                  setTplName('');
                  setSavingTplOpen(false);
                  setTplMessage(res.message ?? 'Template saved.');
                }}
                className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded"
              >
                Save Template
              </button>
            </div>
          )}

          {tplMessage && (
            <div role="status" className="text-[11px] text-emerald-400">
              {tplMessage}
            </div>
          )}
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="entry-date" className="block text-xs font-medium text-[#8B949E] mb-1">
                Date
              </label>
              <input
                id="entry-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="entry-memo" className="block text-xs font-medium text-[#8B949E] mb-1">
                Note / Description
              </label>
              <input
                id="entry-memo"
                type="text"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="e.g. Grocery run or Electric bill"
                className="w-full px-3 py-2 text-sm bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] placeholder:text-[#485263] focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {mode !== 'double_entry' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="quick-amount" className="block text-xs font-medium text-[#8B949E] mb-1">
                    Amount ({currency})
                  </label>
                  <input
                    id="quick-amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] placeholder:text-[#485263] focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="quick-category" className="block text-xs font-medium text-[#8B949E] mb-1">
                    {mode === 'quick_expense'
                      ? 'Expense Category (Debit)'
                      : mode === 'quick_income'
                      ? 'Income Source (Credit)'
                      : 'Payable / Loan (Debit)'}
                  </label>
                  <select
                    id="quick-category"
                    value={categoryAccountId}
                    onChange={(e) => setCategoryAccountId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  >
                    {(mode === 'quick_expense'
                      ? expenseAccounts
                      : mode === 'quick_income'
                      ? revenueAccounts
                      : payableAccounts
                    ).map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.code} · {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="quick-funding" className="block text-xs font-medium text-[#8B949E] mb-1">
                    {mode === 'quick_income' ? 'Put Into (Debit)' : 'Paid From (Credit)'}
                  </label>
                  <select
                    id="quick-funding"
                    value={paymentAccountId}
                    onChange={(e) => setPaymentAccountId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  >
                    {(mode === 'quick_expense' ? fundingAccounts : cashAccounts).map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.code} · {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="bg-[#0A0E14] border border-[#1E2736] rounded p-3">
                <div className="text-xs font-medium text-[#8B949E] mb-2">
                  Double-Entry Preview
                </div>
                <div className="space-y-1.5 text-xs font-mono tabular-nums">
                  {builtLines.map((line, i) => {
                    const isDebit = line.debitCents > 0 || (line.debitCents === 0 && line.creditCents === 0 && i === 0);
                    const amt = isDebit ? line.debitCents : line.creditCents;
                    return (
                      <div key={i} className="flex items-center justify-between text-[#E6EDF3]">
                        <span>
                          {line.accountCode} {line.accountName}
                        </span>
                        <span>
                          {isDebit ? 'DR' : 'CR'} {formatMoney(amt, currency)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-12 gap-2 text-xs font-medium text-[#8B949E] px-1">
                <div className="col-span-5">Account</div>
                <div className="col-span-3 text-right">Debit</div>
                <div className="col-span-3 text-right">Credit</div>
                <div className="col-span-1" />
              </div>

              {lines.map((line, idx) => (
                <div key={line.key} className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-5">
                    <select
                      aria-label={`Line ${idx + 1} account`}
                      value={line.accountId}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((p) => (p.key === line.key ? { ...p, accountId: e.target.value } : p)),
                        )
                      }
                      className="w-full px-2.5 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                    >
                      {activeAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} · {acc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-3">
                    <input
                      aria-label={`Line ${idx + 1} debit`}
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={line.debitInput}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((p) =>
                            p.key === line.key
                              ? { ...p, debitInput: e.target.value, creditInput: e.target.value ? '' : p.creditInput }
                              : p,
                          ),
                        )
                      }
                      className="w-full px-2.5 py-2 text-xs text-right font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="col-span-3">
                    <input
                      aria-label={`Line ${idx + 1} credit`}
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={line.creditInput}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((p) =>
                            p.key === line.key
                              ? { ...p, creditInput: e.target.value, debitInput: e.target.value ? '' : p.debitInput }
                              : p,
                          ),
                        )
                      }
                      className="w-full px-2.5 py-2 text-xs text-right font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleRemoveLine(line.key)}
                      disabled={lines.length <= 2}
                      aria-label={`Remove line ${idx + 1}`}
                      className="p-1.5 text-[#6E7681] hover:text-red-400 disabled:opacity-30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-between pt-2 border-t border-[#1E2736]">
                <button
                  type="button"
                  onClick={handleAddLine}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Split Line
                </button>
                <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                  <span className="text-[#8B949E]">
                    DR {formatMoney(validation.totalDebitCents, currency)}
                  </span>
                  <span className="text-[#8B949E]">
                    CR {formatMoney(validation.totalCreditCents, currency)}
                  </span>
                  <span
                    className={
                      validation.valid ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'
                    }
                  >
                    {validation.valid
                      ? 'Balanced'
                      : `Diff ${formatMoney(Math.abs(validation.totalDebitCents - validation.totalCreditCents), currency)}`}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="entry-ref" className="block text-xs font-medium text-[#8B949E] mb-1">
                Receipt / Reference # (Optional)
              </label>
              <input
                id="entry-ref"
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="e.g. OR-1042"
                className="w-full px-3 py-2 text-sm font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] placeholder:text-[#485263] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="entry-receipt-note" className="block text-xs font-medium text-[#8B949E] mb-1">
                Receipt Link or Note (Optional)
              </label>
              <input
                id="entry-receipt-note"
                type="text"
                maxLength={300}
                value={receiptNote}
                onChange={(e) => setReceiptNote(e.target.value)}
                placeholder="e.g. Drive link or Folder 2"
                className="w-full px-3 py-2 text-sm bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] placeholder:text-[#485263] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="entry-cost-center" className="block text-xs font-medium text-[#8B949E] mb-1">
                Cost Center (Optional)
              </label>
              <select
                id="entry-cost-center"
                value={costCenterId}
                onChange={(e) => setCostCenterId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              >
                <option value="">None (Unassigned)</option>
                {activeCostCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} · {cc.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="px-3 py-2 text-xs text-red-300 bg-red-950/40 border border-red-900/60 rounded"
            >
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[#1E2736] bg-[#0D1219]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#8B949E] hover:text-[#E6EDF3] rounded border border-[#242E3F] hover:bg-[#18202C] transition-colors whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          {isEditing ? (
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSave(editingEntry?.status ?? 'posted')}
              className="px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Changes'}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSave('draft')}
                className="px-4 py-2 text-xs font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#2B374B] rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSave('posted')}
                className="px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Save & Post'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
