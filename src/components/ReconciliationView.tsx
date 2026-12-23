import React, { useMemo, useRef, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Sparkles, Upload } from 'lucide-react';
import { formatMoney, formatPeriodLabel } from '../accounting/engine';
import {
  parseBankCsvSmart,
  suggestCategoryForBankLine,
  toCanonicalCsv,
  type BankCsvColumnMapping,
} from '../accounting/smartFeatures';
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
  const revenueAccounts = useMemo(() => accounts.filter((a) => a.type === 'revenue' && a.isActive), [accounts]);
  const defaultFeeAccount =
    expenseAccounts.find((a) => a.code === '5060')?.id ?? expenseAccounts[0]?.id ?? '';
  const defaultRevenueAccount =
    revenueAccounts.find((a) => a.code === '4020')?.id ?? revenueAccounts[0]?.id ?? defaultFeeAccount;

  const [selectedOffsetMap, setSelectedOffsetMap] = useState<Record<string, string>>({});
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importBankId, setImportBankId] = useState(cashAccounts[0]?.id ?? '');
  const [csvText, setCsvText] = useState(
    `${period}-09,SALARY DEPOSIT,25000.00\n${period}-09,MERALCO ELECTRIC BILL,-2450.00`,
  );
  const [mappingOverride, setMappingOverride] = useState<Partial<BankCsvColumnMapping>>({});
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  const smartCsv = useMemo(
    () => parseBankCsvSmart(csvText, mappingOverride),
    [csvText, mappingOverride],
  );

  const periodItems = useMemo(
    () => items.filter((i) => i.period === period),
    [items, period],
  );
  const entryMap = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);

  const suggestionMap = useMemo(() => {
    const map = new Map<string, { accountId: string; accountLabel: string; source: 'history' | 'keyword' }>();
    for (const item of periodItems) {
      if (item.matchStatus !== 'unmatched') continue;
      const suggestion = suggestCategoryForBankLine(
        item.description,
        item.direction,
        entries,
        accounts,
      );
      if (suggestion) map.set(item.id, suggestion);
    }
    return map;
  }, [periodItems, entries, accounts]);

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
    const row = periodItems.find((i) => i.id === itemId);
    const fallback = row?.direction === 'inflow' ? defaultRevenueAccount : defaultFeeAccount;
    const offsetId =
      selectedOffsetMap[itemId] || suggestionMap.get(itemId)?.accountId || fallback;
    const res = await onCreateAdjustment(itemId, offsetId);
    if (!res.ok) {
      setStatusNote(res.error ?? 'Could not save entry.');
    } else {
      setStatusNote('Added entry and marked bank line as matched.');
    }
  };

  const handleCsvFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setCsvText(text);
      setMappingOverride({});
      setShowImport(true);
    } catch {
      setStatusNote('Could not read the selected CSV file.');
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (smartCsv.items.length === 0) {
      setStatusNote('No valid rows detected. Adjust the column mapping above and check the preview.');
      return;
    }
    const canonical = toCanonicalCsv(smartCsv.items);
    const res = await onImportCsv(canonical, importBankId || cashAccounts[0]?.id || '');
    if (!res.ok) {
      setStatusNote(res.error ?? 'Import failed.');
      return;
    }
    setStatusNote(`Imported ${res.count ?? smartCsv.items.length} bank statement line(s).`);
    setShowImport(false);
    setMappingOverride({});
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
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
                Smart Bank CSV Mapper
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={csvFileInputRef}
                type="file"
                accept=".csv,text/csv,.txt"
                onChange={handleCsvFileSelected}
                className="hidden"
                aria-label="Upload bank CSV file"
              />
              <button
                type="button"
                onClick={() => csvFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload CSV File
              </button>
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
          </div>
          <label htmlFor="csv-import-box" className="block text-xs text-[#8B949E]">
            Paste any bank CSV (signed amount or split Debit/Credit columns, MM/DD/YYYY or YYYY-MM-DD — columns auto-detect).
          </label>
          <textarea
            id="csv-import-box"
            rows={4}
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setMappingOverride({});
            }}
            className="w-full p-3 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
          />

          {smartCsv.headers.length > 0 && (
            <div className="bg-[#0A0E14] border border-[#1E2736] rounded p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-emerald-400 font-medium">
                  Detected {smartCsv.items.length} valid row{smartCsv.items.length === 1 ? '' : 's'}
                  {smartCsv.skippedRows > 0 ? ` · ${smartCsv.skippedRows} skipped` : ''}
                  {smartCsv.mapping.hasHeader ? ' · Header detected' : ''}
                </span>
                <span className="text-[#6E7681] font-mono">
                  Delimiter: {smartCsv.delimiter === '\t' ? 'TAB' : smartCsv.delimiter === ';' ? ';' : ','}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                <label className="space-y-1">
                  <span className="text-[#8B949E]">Date Col</span>
                  <select
                    aria-label="CSV Date Column"
                    value={smartCsv.mapping.dateCol}
                    onChange={(e) =>
                      setMappingOverride((p) => ({ ...p, dateCol: Number(e.target.value) }))
                    }
                    className="w-full px-2 py-1 bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3]"
                  >
                    {smartCsv.headers.map((h, i) => (
                      <option key={`d-${i}`} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[#8B949E]">Description Col</span>
                  <select
                    aria-label="CSV Description Column"
                    value={smartCsv.mapping.descCol}
                    onChange={(e) =>
                      setMappingOverride((p) => ({ ...p, descCol: Number(e.target.value) }))
                    }
                    className="w-full px-2 py-1 bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3]"
                  >
                    {smartCsv.headers.map((h, i) => (
                      <option key={`desc-${i}`} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[#8B949E]">Amount Col</span>
                  <select
                    aria-label="CSV Amount Column"
                    value={smartCsv.mapping.amountCol}
                    onChange={(e) =>
                      setMappingOverride((p) => ({ ...p, amountCol: Number(e.target.value) }))
                    }
                    className="w-full px-2 py-1 bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3]"
                  >
                    <option value={-1}>None (Split DR/CR)</option>
                    {smartCsv.headers.map((h, i) => (
                      <option key={`a-${i}`} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[#8B949E]">Debit (Out) Col</span>
                  <select
                    aria-label="CSV Debit Column"
                    value={smartCsv.mapping.debitCol}
                    onChange={(e) =>
                      setMappingOverride((p) => ({ ...p, debitCol: Number(e.target.value) }))
                    }
                    className="w-full px-2 py-1 bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3]"
                  >
                    <option value={-1}>None</option>
                    {smartCsv.headers.map((h, i) => (
                      <option key={`dr-${i}`} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[#8B949E]">Credit (In) Col</span>
                  <select
                    aria-label="CSV Credit Column"
                    value={smartCsv.mapping.creditCol}
                    onChange={(e) =>
                      setMappingOverride((p) => ({ ...p, creditCol: Number(e.target.value) }))
                    }
                    className="w-full px-2 py-1 bg-[#11161F] border border-[#242E3F] rounded text-[#E6EDF3]"
                  >
                    <option value={-1}>None</option>
                    {smartCsv.headers.map((h, i) => (
                      <option key={`cr-${i}`} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {smartCsv.items.length > 0 && (
                <div className="pt-1 border-t border-[#1A2230] space-y-1 text-[11px] font-mono">
                  {smartCsv.items.slice(0, 3).map((row, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 text-[#C9D1D9]">
                      <span className="truncate">
                        {row.date} · {row.description}
                      </span>
                      <span
                        className={
                          row.direction === 'inflow' ? 'text-emerald-400 shrink-0' : 'text-[#E6EDF3] shrink-0'
                        }
                      >
                        {formatMoney(
                          row.direction === 'inflow' ? row.amountCents : -row.amountCents,
                          currency,
                          true,
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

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
              disabled={smartCsv.items.length === 0}
              className="px-4 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded disabled:opacity-50"
            >
              Import {smartCsv.items.length} Line{smartCsv.items.length === 1 ? '' : 's'}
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
                          <div className="space-y-1">
                            {suggestionMap.get(item.id) && (
                              <div className="text-[10px] font-mono text-emerald-400">
                                Suggested ({suggestionMap.get(item.id)!.source === 'history' ? 'learned' : 'keyword'}):{' '}
                                {suggestionMap.get(item.id)!.accountLabel}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                aria-label={`Offset account for ${item.description}`}
                                value={
                                  selectedOffsetMap[item.id] ??
                                  suggestionMap.get(item.id)?.accountId ??
                                  (item.direction === 'inflow' ? defaultRevenueAccount : defaultFeeAccount)
                                }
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
