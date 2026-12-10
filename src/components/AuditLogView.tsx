import React, { useMemo, useState } from 'react';
import { Download, ShieldCheck, ShieldAlert } from 'lucide-react';
import { verifyAuditChain } from '../accounting/engine';
import type { AuditLogEntry } from '../accounting/types';
import { downloadCsvReport } from '../utils/exportReports';

interface AuditLogViewProps {
  logs: AuditLogEntry[];
  onRecordExport: (reportName: string, format: string, period: string) => Promise<void>;
  activePeriod: string;
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({
  logs,
  onRecordExport,
  activePeriod,
}) => {
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('all');

  const chainStatus = useMemo(() => verifyAuditChain(logs), [logs]);

  const actionTypes = useMemo(
    () => Array.from(new Set(logs.map((l) => l.action))).sort(),
    [logs],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...logs]
      .sort((a, b) => b.sequence - a.sequence)
      .filter((log) => {
        if (actionFilter !== 'all' && log.action !== actionFilter) return false;
        if (q) {
          const hay = `${log.action} ${log.entityType} ${log.entityId} ${log.summary} ${log.actorEmail}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [logs, search, actionFilter]);

  const handleExportAudit = async () => {
    downloadCsvReport(
      `LedgerTerminal_AuditLog_${activePeriod}.csv`,
      ['Sequence', 'Timestamp', 'Actor', 'Action', 'Entity Type', 'Entity ID', 'Summary', 'Previous Hash', 'Checksum'],
      filtered.map((l) => [
        l.sequence,
        l.createdAt,
        l.actorEmail,
        l.action,
        l.entityType,
        l.entityId,
        l.summary,
        l.previousHash,
        l.checksum,
      ]),
    );
    await onRecordExport('Security Audit Log', 'CSV', activePeriod);
  };

  return (
    <div className="space-y-4">
      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs">
          {chainStatus.valid ? (
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span className="text-[#E6EDF3] font-medium">
            Activity Log:{' '}
            <span
              className={`font-mono ${
                chainStatus.valid ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {logs.length === 0
                ? 'No actions recorded yet'
                : chainStatus.valid
                ? `Verified (${logs.length} ${logs.length === 1 ? 'action' : 'actions'})`
                : `Check failed at #${chainStatus.brokenAtSequence}`}
            </span>
          </span>
        </div>

        <button
          type="button"
          onClick={handleExportAudit}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#242E3F] rounded whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Download CSV
        </button>
      </div>

      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Search activity log"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search user, action, or details..."
          className="px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] placeholder:text-[#485263] focus:outline-none focus:border-emerald-500 w-72"
        />

        <select
          aria-label="Filter by action"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
        >
          <option value="all">All Actions</option>
          {actionTypes.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#6E7681]">
            No activity recorded yet. Everything you add or change shows up here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2736] bg-[#0D1219] text-[11px] font-medium text-[#8B949E]">
                  <th className="py-3 px-4">#</th>
                  <th className="py-3 px-4">Time</th>
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Details</th>
                  <th className="py-3 px-4 text-right">Code</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2230] text-xs">
                {filtered.map((log) => (
                  <tr key={log.id} className="hover:bg-[#161D29] transition-colors">
                    <td className="py-3 px-4 font-mono tabular-nums text-[#6E7681] whitespace-nowrap">
                      #{String(log.sequence).padStart(4, '0')}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[#8B949E] whitespace-nowrap">
                      {log.createdAt ? log.createdAt.replace('T', ' ').slice(0, 19) : 'Pending'}
                    </td>
                    <td className="py-3 px-4 font-mono text-[#8B949E] whitespace-nowrap">
                      {log.actorEmail}
                    </td>
                    <td className="py-3 px-4 font-mono text-emerald-400 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-3 px-4 text-[#E6EDF3] max-w-md">{log.summary}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#6E7681] whitespace-nowrap">
                      {log.checksum}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
