import React, { useMemo, useState } from 'react';
import { Check, Pencil, Plus, X } from 'lucide-react';
import { formatMoney } from '../accounting/engine';
import type { Account, AccountType, CurrencyCode, TrialBalanceReport } from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';

interface ChartOfAccountsViewProps {
  accounts: Account[];
  trialBalance: TrialBalanceReport;
  currency: CurrencyCode;
  onAddAccount: (input: {
    code: string;
    name: string;
    type: AccountType;
    subtype: string;
    isCash: boolean;
  }) => Promise<StoreActionResult>;
  onUpdateAccountName: (accountId: string, name: string, subtype?: string) => Promise<StoreActionResult>;
  onToggleActive: (accountId: string) => Promise<void>;
}

const ACCOUNT_TYPES: { value: 'all' | AccountType; label: string }[] = [
  { value: 'all', label: 'All Accounts' },
  { value: 'asset', label: 'Assets (1000)' },
  { value: 'liability', label: 'Liabilities (2000)' },
  { value: 'equity', label: 'Equity (3000)' },
  { value: 'revenue', label: 'Income (4000)' },
  { value: 'expense', label: 'Expenses (5000)' },
];

export const ChartOfAccountsView: React.FC<ChartOfAccountsViewProps> = ({
  accounts,
  trialBalance,
  currency,
  onAddAccount,
  onUpdateAccountName,
  onToggleActive,
}) => {
  const [typeFilter, setTypeFilter] = useState<'all' | AccountType>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('expense');
  const [subtype, setSubtype] = useState('Operations');
  const [isCash, setIsCash] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const balanceMap = useMemo(
    () => new Map(trialBalance.rows.map((r) => [r.accountId, r])),
    [trialBalance],
  );

  const filtered = useMemo(() => {
    return accounts
      .filter((a) => typeFilter === 'all' || a.type === typeFilter)
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [accounts, typeFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const res = await onAddAccount({ code, name, type, subtype, isCash });
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Failed to add account.');
      return;
    }
    setCode('');
    setName('');
    setShowCreate(false);
  };

  const handleSaveRename = async (accountId: string) => {
    setEditError(null);
    const res = await onUpdateAccountName(accountId, editName);
    if (!res.ok) {
      setEditError(res.error ?? 'Could not rename account.');
      return;
    }
    setEditingId(null);
  };

  return (
    <div className="space-y-4">
      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {ACCOUNT_TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => setTypeFilter(t.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                typeFilter === t.value
                  ? 'bg-[#18202C] text-emerald-400 border border-[#2B374B]'
                  : 'text-[#8B949E] hover:text-[#E6EDF3]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Account
        </button>
      </div>

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="bg-[#11161F] border border-[#242E3F] rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
              New Account
            </h2>
            <span className="text-xs text-[#6E7681]">
              Normal side (Debit or Credit) is set automatically by type
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label htmlFor="coa-code" className="block text-xs text-[#8B949E] mb-1">
                4-Digit Code
              </label>
              <input
                id="coa-code"
                type="text"
                maxLength={4}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="5070"
                className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="coa-name" className="block text-xs text-[#8B949E] mb-1">
                Account Name
              </label>
              <input
                id="coa-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Medical & Health"
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label htmlFor="coa-type" className="block text-xs text-[#8B949E] mb-1">
                Type
              </label>
              <select
                id="coa-type"
                value={type}
                onChange={(e) => setType(e.target.value as AccountType)}
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              >
                <option value="asset">Asset (Debit)</option>
                <option value="liability">Liability (Credit)</option>
                <option value="equity">Equity (Credit)</option>
                <option value="revenue">Income (Credit)</option>
                <option value="expense">Expense (Debit)</option>
              </select>
            </div>

            <div>
              <label htmlFor="coa-subtype" className="block text-xs text-[#8B949E] mb-1">
                Group
              </label>
              <input
                id="coa-subtype"
                type="text"
                value={subtype}
                onChange={(e) => setSubtype(e.target.value)}
                placeholder="Personal"
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {type === 'asset' && (
            <label className="inline-flex items-center gap-2 text-xs text-[#E6EDF3]">
              <input
                type="checkbox"
                checked={isCash}
                onChange={(e) => setIsCash(e.target.checked)}
                className="rounded border-[#242E3F] bg-[#0A0E14] text-emerald-500"
              />
              Count as Cash or Bank Account (included in cash totals &amp; bank matching)
            </label>
          )}

          {errorMsg && (
            <div role="alert" className="text-xs text-red-300 bg-red-950/40 border border-red-900/60 px-3 py-2 rounded">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-3.5 py-1.5 text-xs text-[#8B949E] hover:text-[#E6EDF3] border border-[#242E3F] rounded"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded"
            >
              Create Account
            </button>
          </div>
        </form>
      )}

      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2736] bg-[#0D1219] text-[11px] font-medium text-[#8B949E]">
                <th className="py-3 px-4">Code</th>
                <th className="py-3 px-4">Account Name</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Group</th>
                <th className="py-3 px-4">Normal Side</th>
                <th className="py-3 px-4 text-right">Balance</th>
                <th className="py-3 px-4 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2230] text-xs">
              {filtered.map((acc) => {
                const row = balanceMap.get(acc.id);
                const netCents = row?.netBalanceCents ?? 0;
                const isEditing = editingId === acc.id;
                return (
                  <tr key={acc.id} className="hover:bg-[#161D29] transition-colors">
                    <td className="py-3 px-4 font-mono text-emerald-400 whitespace-nowrap">
                      {acc.code}
                    </td>
                    <td className="py-3 px-4 text-[#E6EDF3] font-medium">
                      {isEditing ? (
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5">
                            <input
                              aria-label={`Edit account name for ${acc.code}`}
                              type="text"
                              value={editName}
                              maxLength={80}
                              onChange={(e) => setEditName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveRename(acc.id);
                                } else if (e.key === 'Escape') {
                                  setEditingId(null);
                                  setEditError(null);
                                }
                              }}
                              className="px-2.5 py-1 text-xs bg-[#0A0E14] border border-emerald-500 rounded text-[#E6EDF3] focus:outline-none w-56"
                            />
                            <button
                              type="button"
                              aria-label={`Save name for ${acc.code}`}
                              onClick={() => handleSaveRename(acc.id)}
                              className="p-1 text-emerald-400 hover:bg-emerald-950/50 rounded"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Cancel editing ${acc.code}`}
                              onClick={() => {
                                setEditingId(null);
                                setEditError(null);
                              }}
                              className="p-1 text-[#8B949E] hover:text-[#E6EDF3] rounded"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {editError && (
                            <div role="alert" className="text-[11px] text-red-400">
                              {editError}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-2">
                          <span>{acc.name}</span>
                          {acc.isCash && (
                            <span className="text-[11px] font-mono text-[#6E7681]">· Cash</span>
                          )}
                          <button
                            type="button"
                            aria-label={`Edit name for ${acc.name}`}
                            onClick={() => {
                              setEditingId(acc.id);
                              setEditName(acc.name);
                              setEditError(null);
                            }}
                            className="p-1 text-[#6E7681] hover:text-emerald-400 rounded transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 capitalize text-[#8B949E]">
                      {acc.type === 'revenue' ? 'Income' : acc.type}
                    </td>
                    <td className="py-3 px-4 text-[#8B949E]">{acc.subtype}</td>
                    <td className="py-3 px-4 font-mono uppercase text-[11px] text-[#6E7681]">
                      {acc.normalBalance}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#E6EDF3]">
                      {formatMoney(netCents, currency)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onToggleActive(acc.id)}
                        className={`text-xs font-mono hover:underline ${
                          acc.isActive ? 'text-emerald-400' : 'text-[#6E7681]'
                        }`}
                      >
                        {acc.isActive ? 'Active' : 'Hidden'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
