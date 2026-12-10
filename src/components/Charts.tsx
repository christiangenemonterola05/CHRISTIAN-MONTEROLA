import React, { useState } from 'react';
import { formatMoney, getCurrencySymbol } from '../accounting/engine';
import type { CurrencyCode, MonthlyTrendPoint, StatementLine } from '../accounting/types';

function formatAxisTick(cents: number, currency: CurrencyCode): string {
  const sym = getCurrencySymbol(currency);
  if (cents === 0) return `${sym}0`;
  const units = cents / 100;
  if (units >= 1000) {
    const k = units / 1000;
    return `${sym}${k >= 10 || Number.isInteger(k) ? Math.round(k) : k.toFixed(1)}k`;
  }
  return `${sym}${Math.round(units)}`;
}

interface CashFlowTrendChartProps {
  data: MonthlyTrendPoint[];
  currency: CurrencyCode;
  activePeriod: string;
  onSelectPeriod?: (period: string) => void;
}

export const CashFlowTrendChart: React.FC<CashFlowTrendChartProps> = ({
  data,
  currency,
  activePeriod,
  onSelectPeriod,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const rawMax = Math.max(
    100000,
    ...data.flatMap((d) => [d.revenueCents, d.expenseCents, Math.abs(d.netCents)]),
  );
  const maxVal = Math.ceil(rawMax * 1.15);
  const chartHeight = 200;
  const chartWidth = 560;
  const padLeft = 56;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 34;
  const plotW = chartWidth - padLeft - padRight;
  const plotH = chartHeight - padTop - padBottom;

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const groupWidth = data.length > 0 ? plotW / data.length : plotW;
  const barWidth = Math.min(28, Math.max(16, groupWidth * 0.24));

  const hovered = hoveredIdx !== null ? data[hoveredIdx] : null;

  return (
    <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-5 h-full flex flex-col justify-between">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
            Income &amp; Expenses by Month
          </h2>
          <p className="text-xs text-[#8B949E] mt-0.5">
            Money coming in vs. money going out each month
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-[#8B949E]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" aria-hidden="true" />
            Money In
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-slate-500" aria-hidden="true" />
            Money Out
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-amber-400" aria-hidden="true" />
            Net Savings
          </span>
        </div>
      </div>

      <div className="relative w-full">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="w-full h-52 overflow-visible"
          role="img"
          aria-label="Monthly income, expenses, and net savings chart"
        >
          {yTicks.map((ratio) => {
            const y = padTop + plotH - ratio * plotH;
            const valCents = Math.round(maxVal * ratio);
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={chartWidth - padRight}
                  y2={y}
                  stroke="#1E2736"
                  strokeDasharray={ratio === 0 ? undefined : '3 3'}
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-[#6E7681] text-[10px] font-mono tabular-nums"
                >
                  {formatAxisTick(valCents, currency)}
                </text>
              </g>
            );
          })}

          {data.map((pt, idx) => {
            const centerX = padLeft + groupWidth * idx + groupWidth / 2;
            const revH = (pt.revenueCents / maxVal) * plotH;
            const expH = (pt.expenseCents / maxVal) * plotH;
            const isSelected = pt.period === activePeriod;
            const isHovered = hoveredIdx === idx;

            return (
              <g
                key={pt.period}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={() => onSelectPeriod?.(pt.period)}
              >
                <rect
                  x={padLeft + groupWidth * idx + 4}
                  y={padTop}
                  width={Math.max(0, groupWidth - 8)}
                  height={plotH}
                  rx={4}
                  fill={isHovered || isSelected ? 'rgba(30, 41, 59, 0.35)' : 'transparent'}
                />
                {pt.revenueCents > 0 && (
                  <rect
                    x={centerX - barWidth - 3}
                    y={padTop + plotH - revH}
                    width={barWidth}
                    height={Math.max(2, revH)}
                    rx={2}
                    className={isSelected ? 'fill-emerald-400' : 'fill-emerald-600/85'}
                  />
                )}
                {pt.expenseCents > 0 && (
                  <rect
                    x={centerX + 3}
                    y={padTop + plotH - expH}
                    width={barWidth}
                    height={Math.max(2, expH)}
                    rx={2}
                    className={isSelected ? 'fill-slate-400' : 'fill-slate-600/85'}
                  />
                )}
                <text
                  x={centerX}
                  y={chartHeight - 10}
                  textAnchor="middle"
                  className={`text-[11px] font-mono ${
                    isSelected ? 'fill-emerald-400 font-semibold' : 'fill-[#8B949E]'
                  }`}
                >
                  {pt.label}
                </text>
              </g>
            );
          })}

          {data.length > 1 && (
            <polyline
              fill="none"
              stroke="#F59E0B"
              strokeWidth={2}
              points={data
                .map((pt, idx) => {
                  const cx = padLeft + groupWidth * idx + groupWidth / 2;
                  const cy = padTop + plotH - (Math.max(0, pt.netCents) / maxVal) * plotH;
                  return `${cx},${cy}`;
                })
                .join(' ')}
            />
          )}

          {data.map((pt, idx) => {
            const cx = padLeft + groupWidth * idx + groupWidth / 2;
            const cy = padTop + plotH - (Math.max(0, pt.netCents) / maxVal) * plotH;
            return (
              <circle
                key={`dot-${pt.period}`}
                cx={cx}
                cy={cy}
                r={hoveredIdx === idx ? 4.5 : 3}
                fill="#F59E0B"
                stroke="#11161F"
                strokeWidth={1.5}
                className="pointer-events-none"
              />
            );
          })}
        </svg>

        <div className="mt-2 pt-2.5 border-t border-[#1E2736] flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums min-h-[28px]">
          {hovered ? (
            <>
              <span className="text-[#E6EDF3] font-medium">{hovered.label}</span>
              <div className="flex items-center gap-4">
                <span className="text-emerald-400">
                  In {formatMoney(hovered.revenueCents, currency)}
                </span>
                <span className="text-[#8B949E]">
                  Out {formatMoney(hovered.expenseCents, currency)}
                </span>
                <span className={hovered.netCents >= 0 ? 'text-amber-300' : 'text-red-400'}>
                  Net {formatMoney(hovered.netCents, currency, true)}
                </span>
              </div>
            </>
          ) : (
            <span className="text-[#6E7681]">
              Hover or click a month to see totals.
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

interface ExpenseAllocationChartProps {
  lines: StatementLine[];
  totalExpenseCents: number;
  currency: CurrencyCode;
  onSelectAccount?: (accountId: string) => void;
}

const SEGMENT_COLORS = [
  '#10B981',
  '#38BDF8',
  '#F59E0B',
  '#818CF8',
  '#FB7185',
  '#94A3B8',
];

export const ExpenseAllocationChart: React.FC<ExpenseAllocationChartProps> = ({
  lines,
  totalExpenseCents,
  currency,
  onSelectAccount,
}) => {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const sorted = [...lines].sort((a, b) => b.amountCents - a.amountCents);
  const radius = 56;
  const strokeWidth = 14;
  const circumference = 2 * Math.PI * radius;

  let cumulativeFraction = 0;
  const segments = sorted.map((line, idx) => {
    const fraction = totalExpenseCents > 0 ? line.amountCents / totalExpenseCents : 0;
    const dash = fraction * circumference;
    const offset = -cumulativeFraction * circumference;
    cumulativeFraction += fraction;
    return {
      line,
      fraction,
      dash,
      offset,
      color: SEGMENT_COLORS[idx % SEGMENT_COLORS.length],
    };
  });

  const activeSeg = activeIdx !== null ? segments[activeIdx] : null;

  return (
    <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-5 h-full flex flex-col justify-between">
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
          Spending by Category
        </h2>
        <p className="text-xs text-[#8B949E] mt-0.5">
          Click a category to see matching entries
        </p>
      </div>

      {sorted.length === 0 ? (
        <div className="flex-1 flex items-center justify-center py-10 text-xs text-[#6E7681]">
          No expenses recorded for this month yet.
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-6">
          <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 144 144" className="w-full h-full -rotate-90" role="img" aria-label="Expense allocation donut chart">
              <circle
                cx={72}
                cy={72}
                r={radius}
                fill="none"
                stroke="#1E2736"
                strokeWidth={strokeWidth}
              />
              {segments.map((seg, idx) => (
                <circle
                  key={seg.line.accountId}
                  cx={72}
                  cy={72}
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={activeIdx === idx ? strokeWidth + 3 : strokeWidth}
                  strokeDasharray={`${seg.dash} ${circumference}`}
                  strokeDashoffset={seg.offset}
                  className="cursor-pointer transition-all duration-150"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onMouseLeave={() => setActiveIdx(null)}
                  onClick={() => onSelectAccount?.(seg.line.accountId)}
                />
              ))}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
              <span className="text-[11px] text-[#8B949E] truncate max-w-[90px]">
                {activeSeg ? activeSeg.line.code : 'Total'}
              </span>
              <span className="text-sm font-semibold font-mono tabular-nums text-[#E6EDF3]">
                {formatMoney(activeSeg ? activeSeg.line.amountCents : totalExpenseCents, currency)}
              </span>
            </div>
          </div>

          <div className="flex-1 w-full space-y-2">
            {segments.map((seg, idx) => (
              <button
                key={seg.line.accountId}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onMouseLeave={() => setActiveIdx(null)}
                onClick={() => onSelectAccount?.(seg.line.accountId)}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left text-xs transition-colors ${
                  activeIdx === idx ? 'bg-[#18202C]' : 'hover:bg-[#18202C]/70'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-xs shrink-0"
                    style={{ backgroundColor: seg.color }}
                    aria-hidden="true"
                  />
                  <span className="font-mono text-[#6E7681] shrink-0">{seg.line.code}</span>
                  <span className="text-[#E6EDF3] truncate">{seg.line.name}</span>
                </span>
                <span className="font-mono tabular-nums text-[#8B949E] shrink-0">
                  {Math.round(seg.fraction * 100)}% · {formatMoney(seg.line.amountCents, currency)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
