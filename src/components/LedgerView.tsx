import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, ExternalLink, Pencil, Plus, RotateCcw, Check } from 'lucide-react';
import { formatMoney } from '../accounting/engine';
import type { Account, CostCenter, CurrencyCode, JournalEntry, JournalStatus } from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';
import { downloadCsvReport } from '../utils/exportReports';

interface LedgerViewProps {
  entries: JournalEntry[];
  accounts: Account[];
  costCenters?: CostCenter[];
  currency: CurrencyCode;
  activePeriod: string;
  isPeriodClosed: (period: string) => boolean;
  initialAccountFilter?: string | null;
  onClearAccountFilter: () => void;
  onPostDraft: (entryId: string) => Promise<StoreActionResult>;
  onVoidAndReverse: (entryId: string) => Promise<StoreActionResult>;
  onEditEntry: (entry: JournalEntry) => void;
  onOpenNewEntry: () => void;
  onRecordExport: (reportName: string, format: string, period: string) => Promise<void>;
}

export const LedgerView: React.FC<LedgerViewProps> = ({
  entries,
  accounts,
  costCenters = [],
  currency,
  activePeriod,
  isPeriodClosed,
  initialAccountFilter,
  onClearAccountFilter,
  onPostDraft,
  onVoidAndReverse,
  onEditEntry,
  onOpenNewEntry,
  onRecordExport,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | JournalStatus>('all');
  const [periodScope, setPeriodScope] = useState<'selected' | 'all'>('selected');
  const [accountFilter, setAccountFilter] = useState<string>(initialAccountFilter ?? '');
  const [costCenterFilter, setCostCenterFilter] = useState<string>('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const effectiveAccountFilter = initialAccountFilter ?? accountFilter;
  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const costCenterMap = useMemo(() => new Map(costCenters.map((c) => [c.id, c])), [costCenters]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (periodScope === 'selected' && e.period !== activePeriod) return false;
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (effectiveAccountFilter && !e.lines.some((l) => l.accountId === effectiveAccountFilter)) {
        return false;
      }
      if (costCenterFilter === '__unassigned__') {
        const hasCc = Boolean(e.costCenterId) || e.lines.some((l) => Boolean(l.costCenterId));
        if (hasCc) return false;
      } else if (costCenterFilter) {
        const match =
          e.costCenterId === costCenterFilter ||
          e.lines.some((l) => (l.costCenterId || e.costCenterId || '') === costCenterFilter);
        if (!match) return false;
      }
      if (q) {
        const ccName = e.costCenterId ? costCenterMap.get(e.costCenterId)?.name ?? '' : '';
        const hay = `${e.entryNumber} ${e.memo} ${e.reference} ${e.receiptNote ?? ''} ${ccName} ${e.lines
          .map((l) => {
            const liveAcc = accountMap.get(l.accountId);
            return `${liveAcc?.code ?? l.accountCode} ${liveAcc?.name ?? l.accountName}`;
          })
          .join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, periodScope, activePeriod, statusFilter, effectiveAccountFilter, costCenterFilter, search, accountMap, costCenterMap]);

  const handleExportCsv = async () => {
    const headers = [
      'Entry Number',
      'Date',
      'Period',
      'Status',
      'Reconciled',
      'Memo',
      'Receipt Note',
      'Cost Center',
      'Account Code',
      'Account Name',
      'Debit',
      'Credit',
    ];
    const rows: (string | number)[][] = [];
    for (const entry of filtered) {
      for (const line of entry.lines) {
        const liveAcc = accountMap.get(line.accountId);
        const ccId = line.costCenterId || entry.costCenterId || '';
        const cc = ccId ? costCenterMap.get(ccId) : undefined;
        rows.push([
          entry.entryNumber,
          entry.date,
          entry.period,
          entry.status,
          entry.reconciled ? 'Yes' : 'No',
          entry.memo,
          entry.receiptNote ?? '',
          cc ? `${cc.code} ${cc.name}` : '',
          liveAcc?.code ?? line.accountCode,
          liveAcc?.name ?? line.accountName,
          (line.debitCents / 100).toFixed(2),
          (line.creditCents / 100).toFixed(2),
        ]);
      }
    }
    downloadCsvReport(`GitBooks_GeneralLedger_${activePeriod}.csv`, headers, rows);
    await onRecordExport('General Ledger', 'CSV', activePeriod);
  };

  const handlePost = async (id: string) => {
    const res = await onPostDraft(id);
    if (!res.ok) setFeedback({ ok: false, text: res.error ?? 'Failed to post entry.' });
    else setFeedback(null);
  };

  const handleVoid = async (id: string) => {
    const res = await onVoidAndReverse(id);
    if (!res.ok) setFeedback({ ok: false, text: res.error ?? 'Failed to void entry.' });
    else if (res.message) setFeedback({ ok: true, text: res.message });
    else setFeedback(null);
  };

  return (
    <div className="space-y-4">
      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
          <input
            id="ledger-search-input"
            type="search"
            aria-label="Search entries"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search note, number, or account..."
            className="px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] placeholder:text-[#485263] focus:outline-none focus:border-emerald-500 w-60"
          />

          <select
            aria-label="Filter by month"
            value={periodScope}
            onChange={(e) => setPeriodScope(e.target.value as 'selected' | 'all')}
            className="px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
          >
            <option value="selected">Month: {activePeriod}</option>
            <option value="all">All Months</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | JournalStatus)}
            className="px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Statuses</option>
            <option value="posted">Posted</option>
            <option value="draft">Draft</option>
            <option value="voided">Voided</option>
          </select>

          <select
            aria-label="Filter by account"
            value={effectiveAccountFilter}
            onChange={(e) => {
              onClearAccountFilter();
              setAccountFilter(e.target.value);
            }}
            className="px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500 max-w-[220px]"
          >
            <option value="">All Accounts</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.code} · {acc.name}
              </option>
            ))}
          </select>

          {costCenters.length > 0 && (
            <select
              aria-label="Filter by cost center"
              value={costCenterFilter}
              onChange={(e) => setCostCenterFilter(e.target.value)}
              className="px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500 max-w-[180px]"
            >
              <option value="">All Cost Centers</option>
              <option value="__unassigned__">Unassigned</option>
              {costCenters.map((cc) => (
                <option key={cc.id} value={cc.id}>
                  {cc.code} · {cc.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download CSV
          </button>
          <button
            type="button"
            onClick={onOpenNewEntry}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Entry
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.ok ? 'status' : 'alert'}
          className={`px-4 py-2.5 text-xs rounded border flex items-center justify-between gap-2 ${
            feedback.ok
              ? 'text-emerald-300 bg-emerald-950/40 border-emerald-800/60'
              : 'text-red-300 bg-red-950/40 border-red-900/60'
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

      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-14 text-center space-y-2">
            <p className="text-sm text-[#8B949E]">No entries found.</p>
            <p className="text-xs text-[#6E7681]">Click Add Entry to record your first income or expense.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2736] bg-[#0D1219] text-[11px] font-medium text-[#8B949E]">
                  <th className="py-3 pl-4 pr-2 w-8" />
                  <th className="py-3 pr-4">Entry #</th>
                  <th className="py-3 pr-4">Date</th>
                  <th className="py-3 pr-4">Note &amp; Receipt #</th>
                  <th className="py-3 pr-4">Accounts</th>
                  <th className="py-3 pr-4">Status</th>
                  <th className="py-3 pr-4 text-right">Amount</th>
                  <th className="py-3 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2230] text-xs">
                {filtered.map((entry) => {
                  const isOpen = expandedId === entry.id;
                  return (
                    <React.Fragment key={entry.id}>
                      <tr className="hover:bg-[#161D29] transition-colors">
                        <td className="py-3 pl-4 pr-2">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : entry.id)}
                            aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${entry.entryNumber}`}
                            className="p-1 text-[#6E7681] hover:text-[#E6EDF3]"
                          >
                            {isOpen ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </td>
                        <td className="py-3 pr-4 font-mono text-[#E6EDF3] whitespace-nowrap">
                          {entry.entryNumber}
                        </td>
                        <td className="py-3 pr-4 font-mono tabular-nums text-[#8B949E] whitespace-nowrap">
                          {entry.date}
                        </td>
                        <td className="py-3 pr-4">
                          <div className="text-[#E6EDF3] font-medium">{entry.memo}</div>
                          <div className="text-[11px] font-mono text-[#6E7681] flex flex-wrap items-center gap-x-2">
                            <span>
                              Ref: {entry.reference || '—'} · {entry.source.replace('_', ' ')}
                            </span>
                            {entry.costCenterId && costCenterMap.get(entry.costCenterId) && (
                              <span className="text-emerald-400">
                                · [{costCenterMap.get(entry.costCenterId)?.code}]
                              </span>
                            )}
                            {entry.receiptNote && entry.receiptNote.trim() && (
                              /^https?:\/\//i.test(entry.receiptNote.trim()) ? (
                                <a
                                  href={entry.receiptNote.trim()}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 hover:underline font-sans"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  Receipt Link
                                </a>
                              ) : (
                                <span className="text-[#8B949E] font-sans">
                                  Note: {entry.receiptNote.trim()}
                                </span>
                              )
                            )}
                          </div>
                        </td>
                        <td className="py-3 pr-4 text-[#8B949E] font-mono">
                          {entry.lines.map((l) => l.accountCode).join(' / ')}
                        </td>
                        <td className="py-3 pr-4 font-mono whitespace-nowrap">
                          <span
                            className={
                              entry.status === 'posted'
                                ? entry.reconciled
                                  ? 'text-emerald-400'
                                  : 'text-[#E6EDF3]'
                                : entry.status === 'draft'
                                ? 'text-amber-400'
                                : 'text-red-400'
                            }
                          >
                            {entry.status === 'posted'
                              ? entry.reconciled
                                ? 'Posted · Matched'
                                : 'Posted'
                              : entry.status === 'draft'
                              ? 'Draft'
                              : 'Voided'}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-[#E6EDF3] whitespace-nowrap">
                          {formatMoney(entry.totalCents, currency)}
                        </td>
                        <td className="py-3 pr-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {entry.status !== 'voided' &&
                              entry.source !== 'closing' &&
                              entry.source !== 'reversal' &&
                              !isPeriodClosed(entry.period) && (
                                <button
                                  type="button"
                                  onClick={() => onEditEntry(entry)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded transition-colors"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Edit
                                </button>
                              )}
                            {entry.status === 'draft' && !isPeriodClosed(entry.period) && (
                              <button
                                type="button"
                                onClick={() => handlePost(entry.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-300 bg-emerald-950/50 border border-emerald-800/60 hover:bg-emerald-900/50 rounded"
                              >
                                <Check className="w-3 h-3" />
                                Post
                              </button>
                            )}
                            {entry.status === 'posted' &&
                              entry.source !== 'closing' &&
                              entry.source !== 'reversal' &&
                              !isPeriodClosed(entry.period) && (
                                <button
                                  type="button"
                                  onClick={() => handleVoid(entry.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#8B949E] hover:text-red-300 border border-[#242E3F] hover:border-red-800/60 rounded transition-colors"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Void &amp; Undo
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="bg-[#0C1118]">
                          <td colSpan={8} className="px-10 py-3">
                            <div className="border border-[#1E2736] rounded overflow-hidden">
                              <table className="w-full text-xs">
                                <thead>
                                  <tr className="border-b border-[#1E2736] text-[11px] text-[#6E7681]">
                                    <th className="py-2 px-3 text-left">Account</th>
                                    <th className="py-2 px-3 text-left">Line Memo</th>
                                    <th className="py-2 px-3 text-right">Debit</th>
                                    <th className="py-2 px-3 text-right">Credit</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#1A2230] font-mono tabular-nums">
                                  {entry.lines.map((line, idx) => {
                                    const liveAcc = accountMap.get(line.accountId);
                                    return (
                                      <tr key={idx}>
                                        <td className="py-2 px-3 text-[#E6EDF3]">
                                          {liveAcc?.code ?? line.accountCode} · {liveAcc?.name ?? line.accountName}
                                        </td>
                                        <td className="py-2 px-3 text-[#8B949E] font-sans">
                                          {line.memo || '—'}
                                        </td>
                                        <td className="py-2 px-3 text-right text-[#E6EDF3]">
                                          {line.debitCents > 0 ? formatMoney(line.debitCents, currency) : '—'}
                                        </td>
                                        <td className="py-2 px-3 text-right text-[#E6EDF3]">
                                          {line.creditCents > 0 ? formatMoney(line.creditCents, currency) : '—'}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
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
