import React, { useMemo, useState } from 'react';
import { CheckCircle2, Sparkles, Upload } from 'lucide-react';
import { formatMoney, formatPeriodLabel } from '../accounting/engine';
import type {
  Account,
  CurrencyCode,
  JournalEntry,
  ReconciliationItem,
} from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';

interface ReconciliationViewProps {
  period: string;
  currency: CurrencyCode;
  accounts: Account[];
  entries: JournalEntry[];
  items: ReconciliationItem[];
  onRunAutoReconcile: (period: string) => Promise<{ matchedCount: number }>;
  onCreateAdjustment: (itemId: string, offsetAccountId: string) => Promise<StoreActionResult>;
  onImportCsv: (csvText: string, bankAccountId: string) => Promise<StoreActionResult & { count?: number }>;
}

export const ReconciliationView: React.FC<ReconciliationViewProps> = ({
  period,
  currency,
  accounts,
  entries,
  items,
  onRunAutoReconcile,
  onCreateAdjustment,
  onImportCsv,
}) => {
  const cashAccounts = useMemo(() => accounts.filter((a) => a.isCash && a.isActive), [accounts]);
  const expenseAccounts = useMemo(() => accounts.filter((a) => a.type === 'expense' && a.isActive), [accounts]);
  const defaultFeeAccount =
    expenseAccounts.find((a) => a.code === '5060')?.id ?? expenseAccounts[0]?.id ?? '';

  const [selectedOffsetMap, setSelectedOffsetMap] = useState<Record<string, string>>({});
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importBankId, setImportBankId] = useState(cashAccounts[0]?.id ?? '');
  const [csvText, setCsvText] = useState(
    `${period}-09,SALARY DEPOSIT,25000.00\n${period}-09,MERALCO ELECTRIC BILL,-2450.00`,
  );

  const periodItems = useMemo(
    () => items.filter((i) => i.period === period),
    [items, period],
  );
  const entryMap = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);

  const stats = useMemo(() => {
    const matched = periodItems.filter((i) => i.matchStatus === 'matched' || i.matchStatus === 'adjusted');
    const unmatched = periodItems.filter((i) => i.matchStatus === 'unmatched');
    const statementNet = periodItems.reduce(
      (sum, i) => sum + (i.direction === 'inflow' ? i.amountCents : -i.amountCents),
      0,
    );
    return {
      total: periodItems.length,
      matchedCount: matched.length,
      unmatchedCount: unmatched.length,
      statementNet,
    };
  }, [periodItems]);

  const handleAutoReconcile = async () => {
    const { matchedCount } = await onRunAutoReconcile(period);
    if (matchedCount > 0) {
      setStatusNote(
        `Matched ${matchedCount} bank line(s) to your entries.`,
      );
    } else {
      setStatusNote('No new matches found for the remaining bank lines.');
    }
  };

  const handlePostAdjustment = async (itemId: string) => {
    const offsetId = selectedOffsetMap[itemId] || defaultFeeAccount;
    const res = await onCreateAdjustment(itemId, offsetId);
    if (!res.ok) {
      setStatusNote(res.error ?? 'Could not save entry.');
    } else {
      setStatusNote('Added entry and marked bank line as matched.');
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onImportCsv(csvText, importBankId || cashAccounts[0]?.id || '');
    if (!res.ok) {
      setStatusNote(res.error ?? 'Import failed.');
      return;
    }
    setStatusNote(`Imported ${res.count ?? 0} bank statement line(s).`);
    setShowImport(false);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Bank Lines ({formatPeriodLabel(period)})</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1">
            {stats.total}
          </div>
        </div>
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Matched</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-emerald-400 mt-1">
            {stats.matchedCount}
          </div>
        </div>
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Not Matched</div>
          <div
            className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
              stats.unmatchedCount > 0 ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {stats.unmatchedCount}
          </div>
        </div>
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Bank Net Total</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1">
            {formatMoney(stats.statementNet, currency, true)}
          </div>
        </div>
      </div>

      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-[#8B949E]">
          Matches imported bank lines with your saved entries by bank account, amount, date, and note.
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Import Bank CSV
          </button>
          <button
            type="button"
            onClick={handleAutoReconcile}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Auto-Match Entries
          </button>
        </div>
      </div>

      {statusNote && (
        <div className="px-4 py-2.5 text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-800/50 rounded flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusNote}</span>
        </div>
      )}

      {showImport && (
        <form
          onSubmit={handleImportSubmit}
          className="bg-[#11161F] border border-[#242E3F] rounded-lg p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
              Import Bank CSV
            </h2>
            <select
              aria-label="Select bank account"
              value={importBankId}
              onChange={(e) => setImportBankId(e.target.value)}
              className="px-3 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
            >
              {cashAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.code} · {acc.name}
                </option>
              ))}
            </select>
          </div>
          <label htmlFor="csv-import-box" className="block text-xs text-[#8B949E]">
            One line per row: Date (YYYY-MM-DD), Description, Amount (+ for money in, - for money out)
          </label>
          <textarea
            id="csv-import-box"
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full p-3 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="px-3 py-1.5 text-xs text-[#8B949E] border border-[#242E3F] rounded"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded"
            >
              Import Lines
            </button>
          </div>
        </form>
      )}

      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg overflow-hidden">
        {periodItems.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#6E7681]">
            No bank items imported for {formatPeriodLabel(period)} yet. Click Import Bank CSV above to add your bank lines.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2736] bg-[#0D1219] text-[11px] font-medium text-[#8B949E]">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Bank Note</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Matched Entry / Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2230] text-xs">
                {periodItems.map((item) => {
                  const matchedEntry = item.matchedEntryId ? entryMap.get(item.matchedEntryId) : undefined;
                  const signedAmt =
                    item.direction === 'inflow' ? item.amountCents : -item.amountCents;

                  return (
                    <tr key={item.id} className="hover:bg-[#161D29] transition-colors">
                      <td className="py-3 px-4 font-mono tabular-nums text-[#8B949E] whitespace-nowrap">
                        {item.statementDate}
                      </td>
                      <td className="py-3 px-4 font-mono text-[#E6EDF3]">{item.description}</td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                          item.direction === 'inflow' ? 'text-emerald-400' : 'text-[#E6EDF3]'
                        }`}
                      >
                        {formatMoney(signedAmt, currency, true)}
                      </td>
                      <td className="py-3 px-4 font-mono whitespace-nowrap">
                        <span
                          className={
                            item.matchStatus === 'matched' || item.matchStatus === 'adjusted'
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }
                        >
                          {item.matchStatus === 'matched'
                            ? `Matched (${item.confidence}%)`
                            : item.matchStatus === 'adjusted'
                            ? 'Adjusted'
                            : 'Unmatched'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {matchedEntry ? (
                          <span className="font-mono text-[#8B949E]">
                            {matchedEntry.entryNumber} · {matchedEntry.memo}
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label={`Offset account for ${item.description}`}
                              value={selectedOffsetMap[item.id] ?? defaultFeeAccount}
                              onChange={(e) =>
                                setSelectedOffsetMap((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              className="px-2 py-1 text-[11px] bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                            >
                              {accounts
                                .filter((a) => !a.isCash && a.isActive)
                                .map((acc) => (
                                  <option key={acc.id} value={acc.id}>
                                    {acc.code} · {acc.name}
                                  </option>
                                ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => handlePostAdjustment(item.id)}
                              className="px-2.5 py-1 text-[11px] font-medium text-emerald-300 bg-emerald-950/50 border border-emerald-800/60 hover:bg-emerald-900/50 rounded whitespace-nowrap shrink-0"
                            >
                              Record Entry for Item
                            </button>
                          </div>
                        )}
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
  );
};
