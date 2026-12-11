import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  Banknote,
  CheckCircle2,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  computeFixedAssetSummary,
  computeInventorySummary,
  computeMonthlyDepreciationBatch,
  formatMoney,
  getDefaultDateForPeriod,
  parseMoneyToCents,
} from '../accounting/engine';
import type {
  Account,
  CurrencyCode,
  FixedAsset,
  FixedAssetStatus,
  InventoryItem,
  TrialBalanceReport,
} from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';

interface AssetsInventoryViewProps {
  currency: CurrencyCode;
  activePeriod: string;
  accounts: Account[];
  trialBalance: TrialBalanceReport;
  fixedAssets: FixedAsset[];
  inventoryItems: InventoryItem[];
  onAddFixedAsset: (input: {
    name: string;
    category: string;
    purchaseDate: string;
    costCents: number;
    usefulLifeMonths: number;
    salvageValueCents: number;
    notes: string;
    alsoPostEntry?: boolean;
    fundingAccountId?: string;
  }) => Promise<StoreActionResult>;
  onUpdateFixedAsset: (
    assetId: string,
    patch: { accumulatedDepCents?: number; status?: FixedAssetStatus; notes?: string },
  ) => Promise<void>;
  onSellOrDisposeFixedAsset: (input: {
    assetId: string;
    date: string;
    salePriceCents: number;
    depositAccountId?: string;
    gainAccountId?: string;
    lossAccountId?: string;
    note?: string;
  }) => Promise<StoreActionResult>;
  onPostMonthlyDepreciation: (input: {
    date: string;
    assetIds?: string[];
  }) => Promise<StoreActionResult>;
  onDeleteFixedAsset: (assetId: string) => Promise<void>;
  onAddInventoryItem: (input: {
    sku: string;
    name: string;
    unit: string;
    quantity: number;
    reorderLevel: number;
    unitCostCents: number;
    countedDate: string;
    alsoPostEntry?: boolean;
    fundingAccountId?: string;
  }) => Promise<StoreActionResult>;
  onUpdateInventoryCount: (
    itemId: string,
    newQuantity: number,
    countedDate: string,
    reason?: string,
  ) => Promise<StoreActionResult>;
  onSellOrUseInventoryItem: (input: {
    itemId: string;
    mode: 'sell' | 'use';
    quantity: number;
    date: string;
    saleTotalCents?: number;
    depositAccountId?: string;
    incomeAccountId?: string;
    expenseAccountId?: string;
    note?: string;
  }) => Promise<StoreActionResult>;
  onDeleteInventoryItem: (itemId: string) => Promise<void>;
  onSyncInventoryToLedger: (
    date: string,
    offsetAccountId: string,
    diffCents: number,
  ) => Promise<StoreActionResult>;
}

export const AssetsInventoryView: React.FC<AssetsInventoryViewProps> = ({
  currency,
  activePeriod,
  accounts,
  trialBalance,
  fixedAssets,
  inventoryItems,
  onAddFixedAsset,
  onUpdateFixedAsset,
  onSellOrDisposeFixedAsset,
  onPostMonthlyDepreciation,
  onDeleteFixedAsset,
  onAddInventoryItem,
  onUpdateInventoryCount,
  onSellOrUseInventoryItem,
  onDeleteInventoryItem,
  onSyncInventoryToLedger,
}) => {
  const [subTab, setSubTab] = useState<'inventory' | 'fixed_assets'>('inventory');
  const todayStr = getDefaultDateForPeriod(activePeriod);

  const activeAccounts = useMemo(() => accounts.filter((a) => a.isActive), [accounts]);
  const fundingAccounts = useMemo(
    () =>
      activeAccounts.filter(
        (a) => a.isCash || a.type === 'liability' || a.code === '3010',
      ),
    [activeAccounts],
  );
  const depositAccounts = useMemo(
    () => activeAccounts.filter((a) => a.isCash || a.code === '1200'),
    [activeAccounts],
  );
  const revenueAccounts = useMemo(
    () =>
      activeAccounts
        .filter((a) => a.type === 'revenue')
        .sort((a, b) => (a.code === '4020' ? -1 : b.code === '4020' ? 1 : a.code.localeCompare(b.code))),
    [activeAccounts],
  );
  const expenseAccounts = useMemo(
    () =>
      activeAccounts
        .filter((a) => a.type === 'expense')
        .sort((a, b) => (a.code === '5070' ? -1 : b.code === '5070' ? 1 : a.code.localeCompare(b.code))),
    [activeAccounts],
  );
  const syncOffsetAccounts = useMemo(
    () =>
      activeAccounts.filter(
        (a) => a.code === '5070' || a.code === '3010' || a.type === 'expense',
      ),
    [activeAccounts],
  );

  const ledgerInventoryCents = useMemo(() => {
    const row = trialBalance.rows.find((r) => r.code === '1300');
    return row?.netBalanceCents ?? 0;
  }, [trialBalance]);

  const ledgerFixedAssetCents = useMemo(() => {
    const row = trialBalance.rows.find((r) => r.code === '1500');
    return row?.netBalanceCents ?? 0;
  }, [trialBalance]);

  const assetSummary = useMemo(() => computeFixedAssetSummary(fixedAssets), [fixedAssets]);
  const invSummary = useMemo(() => computeInventorySummary(inventoryItems), [inventoryItems]);
  const pendingMonthlyDep = useMemo(
    () => computeMonthlyDepreciationBatch(fixedAssets),
    [fixedAssets],
  );

  const invDiffCents = invSummary.totalValueCents - ledgerInventoryCents;
  const assetDiffCents = assetSummary.totalBookValueCents - ledgerFixedAssetCents;

  // Inventory form state
  const [invSku, setInvSku] = useState('');
  const [invName, setInvName] = useState('');
  const [invUnit, setInvUnit] = useState('pcs');
  const [invQty, setInvQty] = useState('1');
  const [invUnitCost, setInvUnitCost] = useState('');
  const [invReorder, setInvReorder] = useState('2');
  const [invDate, setInvDate] = useState(todayStr);
  const [invAlsoPost, setInvAlsoPost] = useState(true);
  const [invFundingId, setInvFundingId] = useState(fundingAccounts[0]?.id ?? '');
  const [invSyncOffsetId, setInvSyncOffsetId] = useState(
    syncOffsetAccounts[0]?.id ?? '',
  );
  const [editingQtyId, setEditingQtyId] = useState<string | null>(null);
  const [editingQtyVal, setEditingQtyVal] = useState('');
  const [invFeedback, setInvFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Inventory Sell / Use modal state
  const [invActionTarget, setInvActionTarget] = useState<{
    item: InventoryItem;
    mode: 'sell' | 'use';
  } | null>(null);
  const [invActionQty, setInvActionQty] = useState('1');
  const [invActionDate, setInvActionDate] = useState(todayStr);
  const [invActionPrice, setInvActionPrice] = useState('');
  const [invActionDepositId, setInvActionDepositId] = useState(depositAccounts[0]?.id ?? '');
  const [invActionIncomeId, setInvActionIncomeId] = useState(revenueAccounts[0]?.id ?? '');
  const [invActionExpenseId, setInvActionExpenseId] = useState(expenseAccounts[0]?.id ?? '');
  const [invActionNote, setInvActionNote] = useState('');
  const [invActionError, setInvActionError] = useState<string | null>(null);
  const [invActionSaving, setInvActionSaving] = useState(false);

  // Fixed asset form state
  const [faName, setFaName] = useState('');
  const [faCategory, setFaCategory] = useState('Equipment');
  const [faDate, setFaDate] = useState(todayStr);
  const [faCost, setFaCost] = useState('');
  const [faLife, setFaLife] = useState('36');
  const [faSalvage, setFaSalvage] = useState('0.00');
  const [faNotes, setFaNotes] = useState('');
  const [faAlsoPost, setFaAlsoPost] = useState(true);
  const [faFundingId, setFaFundingId] = useState(fundingAccounts[0]?.id ?? '');
  const [faFeedback, setFaFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Fixed Asset Sell / Dispose modal state
  const [faDisposeTarget, setFaDisposeTarget] = useState<FixedAsset | null>(null);
  const [faDisposeDate, setFaDisposeDate] = useState(todayStr);
  const [faDisposePrice, setFaDisposePrice] = useState('0.00');
  const [faDisposeDepositId, setFaDisposeDepositId] = useState(depositAccounts[0]?.id ?? '');
  const [faDisposeGainId, setFaDisposeGainId] = useState(revenueAccounts[0]?.id ?? '');
  const [faDisposeLossId, setFaDisposeLossId] = useState(
    activeAccounts.find((a) => a.code === '5060')?.id ?? expenseAccounts[0]?.id ?? '',
  );
  const [faDisposeNote, setFaDisposeNote] = useState('');
  const [faDisposeError, setFaDisposeError] = useState<string | null>(null);
  const [faDisposeSaving, setFaDisposeSaving] = useState(false);

  const handleCreateInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    setInvFeedback(null);
    const qty = Number.parseFloat(invQty);
    const reorder = Number.parseFloat(invReorder) || 0;
    const unitCostCents = parseMoneyToCents(invUnitCost);
    const res = await onAddInventoryItem({
      sku: invSku,
      name: invName,
      unit: invUnit,
      quantity: Number.isFinite(qty) ? qty : 0,
      reorderLevel: Number.isFinite(reorder) ? reorder : 0,
      unitCostCents,
      countedDate: invDate,
      alsoPostEntry: invAlsoPost,
      fundingAccountId: invFundingId || fundingAccounts[0]?.id,
    });
    if (!res.ok) {
      setInvFeedback({ ok: false, text: res.error ?? 'Could not add inventory item.' });
      return;
    }
    setInvSku('');
    setInvName('');
    setInvQty('1');
    setInvUnitCost('');
    setInvFeedback({ ok: true, text: 'Inventory item added.' });
  };

  const handleSyncInventory = async () => {
    setInvFeedback(null);
    const offsetId = invSyncOffsetId || syncOffsetAccounts[0]?.id || '';
    const res = await onSyncInventoryToLedger(todayStr, offsetId, invDiffCents);
    if (!res.ok) {
      setInvFeedback({ ok: false, text: res.error ?? 'Could not sync inventory to books.' });
    } else {
      setInvFeedback({ ok: true, text: 'Inventory count synced with account 1300 in the books.' });
    }
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setFaFeedback(null);
    const costCents = parseMoneyToCents(faCost);
    const salvageValueCents = parseMoneyToCents(faSalvage);
    const usefulLifeMonths = Number.parseInt(faLife, 10) || 36;
    const res = await onAddFixedAsset({
      name: faName,
      category: faCategory,
      purchaseDate: faDate,
      costCents,
      usefulLifeMonths,
      salvageValueCents,
      notes: faNotes,
      alsoPostEntry: faAlsoPost,
      fundingAccountId: faFundingId || fundingAccounts[0]?.id,
    });
    if (!res.ok) {
      setFaFeedback({ ok: false, text: res.error ?? 'Could not add fixed asset.' });
      return;
    }
    setFaName('');
    setFaCost('');
    setFaNotes('');
    setFaFeedback({ ok: true, text: 'Fixed asset added.' });
  };

  const openInvAction = (item: InventoryItem, mode: 'sell' | 'use') => {
    setInvActionTarget({ item, mode });
    const defaultQty = item.quantity >= 1 ? 1 : item.quantity;
    setInvActionQty(String(defaultQty));
    setInvActionDate(todayStr);
    setInvActionPrice(mode === 'sell' && item.unitCostCents > 0 ? (item.unitCostCents / 100).toFixed(2) : '');
    setInvActionDepositId(depositAccounts[0]?.id ?? '');
    setInvActionIncomeId(revenueAccounts[0]?.id ?? '');
    setInvActionExpenseId(expenseAccounts[0]?.id ?? '');
    setInvActionNote('');
    setInvActionError(null);
  };

  const handleSubmitInvAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invActionTarget) return;
    setInvActionError(null);
    setInvActionSaving(true);
    const qty = Number.parseFloat(invActionQty);
    const saleTotalCents = parseMoneyToCents(invActionPrice);
    const res = await onSellOrUseInventoryItem({
      itemId: invActionTarget.item.id,
      mode: invActionTarget.mode,
      quantity: Number.isFinite(qty) ? qty : 0,
      date: invActionDate,
      saleTotalCents: invActionTarget.mode === 'sell' ? saleTotalCents : undefined,
      depositAccountId: invActionDepositId,
      incomeAccountId: invActionIncomeId,
      expenseAccountId: invActionExpenseId,
      note: invActionNote,
    });
    setInvActionSaving(false);
    if (!res.ok) {
      setInvActionError(res.error ?? 'Could not save action.');
      return;
    }
    const label =
      invActionTarget.mode === 'sell'
        ? `Recorded sale of ${qty} ${invActionTarget.item.unit} of ${invActionTarget.item.name} and updated books.`
        : `Recorded use of ${qty} ${invActionTarget.item.unit} of ${invActionTarget.item.name} and updated books.`;
    setInvActionTarget(null);
    setInvFeedback({ ok: true, text: label });
  };

  const openFaDispose = (asset: FixedAsset) => {
    const bookVal = Math.max(0, asset.costCents - asset.accumulatedDepCents);
    setFaDisposeTarget(asset);
    setFaDisposeDate(todayStr);
    setFaDisposePrice((bookVal / 100).toFixed(2));
    setFaDisposeDepositId(depositAccounts[0]?.id ?? '');
    setFaDisposeGainId(revenueAccounts[0]?.id ?? '');
    setFaDisposeLossId(
      activeAccounts.find((a) => a.code === '5060')?.id ?? expenseAccounts[0]?.id ?? '',
    );
    setFaDisposeNote('');
    setFaDisposeError(null);
  };

  const handleSubmitFaDispose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!faDisposeTarget) return;
    setFaDisposeError(null);
    setFaDisposeSaving(true);
    const salePriceCents = parseMoneyToCents(faDisposePrice);
    const res = await onSellOrDisposeFixedAsset({
      assetId: faDisposeTarget.id,
      date: faDisposeDate,
      salePriceCents,
      depositAccountId: faDisposeDepositId,
      gainAccountId: faDisposeGainId,
      lossAccountId: faDisposeLossId,
      note: faDisposeNote,
    });
    setFaDisposeSaving(false);
    if (!res.ok) {
      setFaDisposeError(res.error ?? 'Could not record sale/disposal.');
      return;
    }
    const msg =
      salePriceCents > 0
        ? `Sold "${faDisposeTarget.name}" for ${formatMoney(salePriceCents, currency)} and removed it from account 1500.`
        : `Disposed "${faDisposeTarget.name}" and removed its cost from account 1500.`;
    setFaDisposeTarget(null);
    setFaFeedback({ ok: true, text: msg });
  };

  return (
    <div className="space-y-5">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Inventory Value (Counted)</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1">
            {formatMoney(invSummary.totalValueCents, currency)}
          </div>
          <div className="text-xs font-mono text-[#6E7681] mt-1">
            {invSummary.itemCount} {invSummary.itemCount === 1 ? 'item' : 'items'} · {invSummary.totalUnits} total units
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Stock Alerts</div>
          <div
            className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
              invSummary.lowStockCount > 0 ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {invSummary.lowStockCount} Low Stock
          </div>
          <div className="text-xs font-mono text-[#6E7681] mt-1">
            Books (1300): {formatMoney(ledgerInventoryCents, currency)}
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Fixed Assets (Book Value)</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1">
            {formatMoney(assetSummary.totalBookValueCents, currency)}
          </div>
          <div className="text-xs font-mono text-[#6E7681] mt-1">
            {assetSummary.activeCount} active · Cost {formatMoney(assetSummary.totalCostCents, currency)}
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4">
          <div className="text-xs text-[#8B949E]">Fixed Assets in Books (1500)</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-[#E6EDF3] mt-1">
            {formatMoney(ledgerFixedAssetCents, currency)}
          </div>
          <div className="text-xs font-mono text-[#6E7681] mt-1">
            Est. monthly wear: {formatMoney(assetSummary.monthlyDepEstimateCents, currency)}
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="bg-[#11161F] border border-[#1E2736] rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('inventory')}
            className={`px-3.5 py-2 text-xs font-medium rounded whitespace-nowrap transition-colors ${
              subTab === 'inventory'
                ? 'bg-[#18202C] text-emerald-400 border border-[#2B374B]'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            Inventory Counts ({invSummary.itemCount})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('fixed_assets')}
            className={`px-3.5 py-2 text-xs font-medium rounded whitespace-nowrap transition-colors ${
              subTab === 'fixed_assets'
                ? 'bg-[#18202C] text-emerald-400 border border-[#2B374B]'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            Fixed Assets ({assetSummary.activeCount})
          </button>
        </div>

        <span className="text-xs text-[#6E7681]">
          Counts &amp; asset values can post directly to accounts 1300 &amp; 1500
        </span>
      </div>

      {subTab === 'inventory' ? (
        <div className="space-y-4">
          {/* Inventory vs Books Check */}
          <div className="bg-[#11161F] border border-[#1E2736] rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              {invDiffCents === 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <span className="text-[#E6EDF3]">
                Stock Count vs. Account 1300:{' '}
                <span
                  className={`font-mono font-medium ${
                    invDiffCents === 0 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {invDiffCents === 0
                    ? 'Matches Books'
                    : `Difference of ${formatMoney(invDiffCents, currency, true)}`}
                </span>
              </span>
            </div>

            {invDiffCents !== 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Sync offset account"
                  value={invSyncOffsetId}
                  onChange={(e) => setInvSyncOffsetId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                >
                  {syncOffsetAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} · {acc.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleSyncInventory}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Sync Count to Books
                </button>
              </div>
            )}
          </div>

          {/* Add Inventory Item Form */}
          <form
            onSubmit={handleCreateInventory}
            className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-[#E6EDF3] font-display">
              Add Inventory Item
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="lg:col-span-2">
                <label htmlFor="inv-name" className="block text-xs text-[#8B949E] mb-1">
                  Item Name
                </label>
                <input
                  id="inv-name"
                  type="text"
                  value={invName}
                  onChange={(e) => setInvName(e.target.value)}
                  placeholder="e.g. Coffee Beans 1kg"
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label htmlFor="inv-sku" className="block text-xs text-[#8B949E] mb-1">
                  Code / SKU
                </label>
                <input
                  id="inv-sku"
                  type="text"
                  value={invSku}
                  onChange={(e) => setInvSku(e.target.value)}
                  placeholder="CB-001"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label htmlFor="inv-qty" className="block text-xs text-[#8B949E] mb-1">
                  Starting Count
                </label>
                <input
                  id="inv-qty"
                  type="number"
                  step="any"
                  min="0"
                  value={invQty}
                  onChange={(e) => setInvQty(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label htmlFor="inv-unit" className="block text-xs text-[#8B949E] mb-1">
                  Unit
                </label>
                <input
                  id="inv-unit"
                  type="text"
                  value={invUnit}
                  onChange={(e) => setInvUnit(e.target.value)}
                  placeholder="pcs"
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label htmlFor="inv-cost" className="block text-xs text-[#8B949E] mb-1">
                  Cost per Unit ({currency})
                </label>
                <input
                  id="inv-cost"
                  type="number"
                  step="0.01"
                  min="0"
                  value={invUnitCost}
                  onChange={(e) => setInvUnitCost(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4">
                <div className="w-28">
                  <label htmlFor="inv-reorder" className="block text-xs text-[#8B949E] mb-1">
                    Low Stock At
                  </label>
                  <input
                    id="inv-reorder"
                    type="number"
                    step="any"
                    min="0"
                    value={invReorder}
                    onChange={(e) => setInvReorder(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                  />
                </div>

                <div className="w-36">
                  <label htmlFor="inv-date" className="block text-xs text-[#8B949E] mb-1">
                    Count Date
                  </label>
                  <input
                    id="inv-date"
                    type="date"
                    value={invDate}
                    onChange={(e) => setInvDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#E6EDF3] pt-4">
                  <input
                    type="checkbox"
                    checked={invAlsoPost}
                    onChange={(e) => setInvAlsoPost(e.target.checked)}
                    className="rounded border-[#242E3F] bg-[#0A0E14] text-emerald-500"
                  />
                  Record in books (1300) using
                </label>

                {invAlsoPost && (
                  <div className="pt-3">
                    <select
                      aria-label="Inventory funding account"
                      value={invFundingId}
                      onChange={(e) => setInvFundingId(e.target.value)}
                      className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                    >
                      {fundingAccounts.map((acc) => (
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
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Item
              </button>
            </div>
          </form>

          {invFeedback && (
            <div
              role={invFeedback.ok ? 'status' : 'alert'}
              className={`px-4 py-2.5 text-xs rounded border ${
                invFeedback.ok
                  ? 'text-emerald-300 bg-emerald-950/30 border-emerald-800/50'
                  : 'text-red-300 bg-red-950/40 border-red-900/60'
              }`}
            >
              {invFeedback.text}
            </div>
          )}

          {/* Inventory Table */}
          <div className="bg-[#11161F] border border-[#1E2736] rounded-lg overflow-hidden">
            {inventoryItems.length === 0 ? (
              <div className="py-12 text-center space-y-2 text-xs text-[#6E7681]">
                <Package className="w-6 h-6 mx-auto text-[#485263]" />
                <p>No inventory items yet. Add products, supplies, or stock above to track counts.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E2736] bg-[#0D1219] text-[11px] font-medium text-[#8B949E]">
                      <th className="py-3 px-4">Code</th>
                      <th className="py-3 px-4">Item</th>
                      <th className="py-3 px-4 text-right">Unit Cost</th>
                      <th className="py-3 px-4 text-center">Count on Hand</th>
                      <th className="py-3 px-4 text-right">Total Value</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Last Counted</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A2230] text-xs">
                    {inventoryItems.map((item) => {
                      const totalCents = Math.round(item.quantity * item.unitCostCents);
                      const isLow = item.quantity <= item.reorderLevel;
                      const isEditing = editingQtyId === item.id;
                      return (
                        <tr key={item.id} className="hover:bg-[#161D29] transition-colors">
                          <td className="py-3 px-4 font-mono text-[#8B949E]">
                            {item.sku || '—'}
                          </td>
                          <td className="py-3 px-4 text-[#E6EDF3] font-medium">
                            {item.name}{' '}
                            <span className="text-[#6E7681] font-normal">({item.unit})</span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-[#E6EDF3]">
                            {formatMoney(item.unitCostCents, currency)}
                          </td>
                          <td className="py-3 px-4">
                            {isEditing ? (
                              <div className="flex items-center justify-center gap-1">
                                <input
                                  aria-label={`Set count for ${item.name}`}
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={editingQtyVal}
                                  onChange={(e) => setEditingQtyVal(e.target.value)}
                                  className="w-20 px-2 py-1 text-xs text-center font-mono bg-[#0A0E14] border border-emerald-500 rounded text-[#E6EDF3]"
                                />
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const next = Number.parseFloat(editingQtyVal);
                                    if (Number.isFinite(next) && next >= 0) {
                                      await onUpdateInventoryCount(item.id, next, todayStr, 'Physical count');
                                    }
                                    setEditingQtyId(null);
                                  }}
                                  className="px-2 py-1 text-[11px] bg-emerald-600 text-white rounded"
                                >
                                  Save
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center justify-center gap-1.5 font-mono tabular-nums">
                                <button
                                  type="button"
                                  aria-label={`Decrease count for ${item.name}`}
                                  onClick={() =>
                                    onUpdateInventoryCount(
                                      item.id,
                                      Math.max(0, item.quantity - 1),
                                      todayStr,
                                      'Stock out',
                                    )
                                  }
                                  className="p-1 rounded bg-[#0A0E14] border border-[#242E3F] text-[#8B949E] hover:text-[#E6EDF3]"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingQtyId(item.id);
                                    setEditingQtyVal(String(item.quantity));
                                  }}
                                  className="min-w-[44px] px-2 py-0.5 text-center text-[#E6EDF3] hover:text-emerald-400 underline decoration-dotted underline-offset-4"
                                >
                                  {item.quantity}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Increase count for ${item.name}`}
                                  onClick={() =>
                                    onUpdateInventoryCount(
                                      item.id,
                                      item.quantity + 1,
                                      todayStr,
                                      'Restock',
                                    )
                                  }
                                  className="p-1 rounded bg-[#0A0E14] border border-[#242E3F] text-[#8B949E] hover:text-[#E6EDF3]"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-[#E6EDF3]">
                            {formatMoney(totalCents, currency)}
                          </td>
                          <td className="py-3 px-4 font-mono">
                            <span className={isLow ? 'text-amber-400' : 'text-emerald-400'}>
                              {isLow ? 'Low Stock' : 'In Stock'}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-[#8B949E]">
                            {item.lastCountedDate}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {item.quantity > 0 && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openInvAction(item, 'sell')}
                                    className="px-2 py-1 text-[11px] font-medium text-emerald-300 bg-emerald-950/40 hover:bg-emerald-900/50 border border-emerald-800/60 rounded whitespace-nowrap"
                                  >
                                    Sell
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openInvAction(item, 'use')}
                                    className="px-2 py-1 text-[11px] font-medium text-[#E6EDF3] bg-[#18202C] hover:bg-[#222C3C] border border-[#2B374B] rounded whitespace-nowrap"
                                  >
                                    Use
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                aria-label={`Delete ${item.name}`}
                                onClick={() => onDeleteInventoryItem(item.id)}
                                className="p-1.5 text-[#6E7681] hover:text-red-400 rounded"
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
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Fixed Asset vs Books Check */}
          <div className="bg-[#11161F] border border-[#1E2736] rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              {assetDiffCents === 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <span className="text-[#E6EDF3]">
                Fixed Asset Current Value vs. Account 1500:{' '}
                <span
                  className={`font-mono font-medium ${
                    assetDiffCents === 0 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {assetDiffCents === 0
                    ? 'Matches Books'
                    : `Difference of ${formatMoney(assetDiffCents, currency, true)}`}
                </span>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {pendingMonthlyDep.items.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    setFaFeedback(null);
                    const res = await onPostMonthlyDepreciation({ date: todayStr });
                    setFaFeedback({
                      ok: res.ok,
                      text:
                        res.message ??
                        res.error ??
                        'Posted monthly depreciation to your books.',
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-300 bg-emerald-950/50 hover:bg-emerald-900/50 border border-emerald-800/60 rounded transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Post Monthly Depreciation ({formatMoney(pendingMonthlyDep.totalChargeCents, currency)})
                </button>
              )}
              <span className="text-[#6E7681]">
                Track equipment, vehicles, computers, or furniture you own
              </span>
            </div>
          </div>

          {/* Add Fixed Asset Form */}
          <form
            onSubmit={handleCreateAsset}
            className="bg-[#11161F] border border-[#1E2736] rounded-lg p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-[#E6EDF3] font-display">
              Add Fixed Asset
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="lg:col-span-2">
                <label htmlFor="fa-name" className="block text-xs text-[#8B949E] mb-1">
                  Asset Name
                </label>
                <input
                  id="fa-name"
                  type="text"
                  value={faName}
                  onChange={(e) => setFaName(e.target.value)}
                  placeholder="e.g. Delivery Motorcycle or Laptop"
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label htmlFor="fa-cat" className="block text-xs text-[#8B949E] mb-1">
                  Category
                </label>
                <select
                  id="fa-cat"
                  value={faCategory}
                  onChange={(e) => setFaCategory(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                >
                  <option value="Equipment">Equipment</option>
                  <option value="Electronics">Electronics</option>
                  <option value="Vehicle">Vehicle</option>
                  <option value="Furniture">Furniture</option>
                  <option value="Tools">Tools</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <label htmlFor="fa-date" className="block text-xs text-[#8B949E] mb-1">
                  Purchase Date
                </label>
                <input
                  id="fa-date"
                  type="date"
                  value={faDate}
                  onChange={(e) => setFaDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                />
              </div>

              <div>
                <label htmlFor="fa-cost" className="block text-xs text-[#8B949E] mb-1">
                  Purchase Cost ({currency})
                </label>
                <input
                  id="fa-cost"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={faCost}
                  onChange={(e) => setFaCost(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                />
              </div>

              <div>
                <label htmlFor="fa-life" className="block text-xs text-[#8B949E] mb-1">
                  Useful Life (Months)
                </label>
                <input
                  id="fa-life"
                  type="number"
                  min="1"
                  max="600"
                  value={faLife}
                  onChange={(e) => setFaLife(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4">
                <div className="w-32">
                  <label htmlFor="fa-salvage" className="block text-xs text-[#8B949E] mb-1">
                    Resale Value ({currency})
                  </label>
                  <input
                    id="fa-salvage"
                    type="number"
                    step="0.01"
                    min="0"
                    value={faSalvage}
                    onChange={(e) => setFaSalvage(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                  />
                </div>

                <div className="w-48">
                  <label htmlFor="fa-notes" className="block text-xs text-[#8B949E] mb-1">
                    Notes / Serial #
                  </label>
                  <input
                    id="fa-notes"
                    type="text"
                    value={faNotes}
                    onChange={(e) => setFaNotes(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#E6EDF3] pt-4">
                  <input
                    type="checkbox"
                    checked={faAlsoPost}
                    onChange={(e) => setFaAlsoPost(e.target.checked)}
                    className="rounded border-[#242E3F] bg-[#0A0E14] text-emerald-500"
                  />
                  Record in books (1500) using
                </label>

                {faAlsoPost && (
                  <div className="pt-3">
                    <select
                      aria-label="Fixed asset funding account"
                      value={faFundingId}
                      onChange={(e) => setFaFundingId(e.target.value)}
                      className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                    >
                      {fundingAccounts.map((acc) => (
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
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Asset
              </button>
            </div>
          </form>

          {faFeedback && (
            <div
              role={faFeedback.ok ? 'status' : 'alert'}
              className={`px-4 py-2.5 text-xs rounded border ${
                faFeedback.ok
                  ? 'text-emerald-300 bg-emerald-950/30 border-emerald-800/50'
                  : 'text-red-300 bg-red-950/40 border-red-900/60'
              }`}
            >
              {faFeedback.text}
            </div>
          )}

          {/* Fixed Assets Table */}
          <div className="bg-[#11161F] border border-[#1E2736] rounded-lg overflow-hidden">
            {fixedAssets.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#6E7681]">
                No fixed assets recorded yet. Add equipment, vehicles, or tools above to track their value.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E2736] bg-[#0D1219] text-[11px] font-medium text-[#8B949E]">
                      <th className="py-3 px-4">Asset</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Purchased</th>
                      <th className="py-3 px-4 text-right">Cost</th>
                      <th className="py-3 px-4 text-right">Wear / Dep.</th>
                      <th className="py-3 px-4 text-right">Current Value</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A2230] text-xs">
                    {fixedAssets.map((asset) => {
                      const bookValue = Math.max(0, asset.costCents - asset.accumulatedDepCents);
                      const monthlyDep =
                        asset.usefulLifeMonths > 0
                          ? Math.round(
                              Math.max(0, asset.costCents - asset.salvageValueCents) /
                                asset.usefulLifeMonths,
                            )
                          : 0;
                      return (
                        <tr key={asset.id} className="hover:bg-[#161D29] transition-colors">
                          <td className="py-3 px-4">
                            <div className="text-[#E6EDF3] font-medium">{asset.name}</div>
                            {asset.notes && (
                              <div className="text-[11px] text-[#6E7681]">{asset.notes}</div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-[#8B949E]">{asset.category}</td>
                          <td className="py-3 px-4 font-mono tabular-nums text-[#8B949E]">
                            {asset.purchaseDate}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-[#E6EDF3]">
                            {formatMoney(asset.costCents, currency)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-[#8B949E]">
                            <div>{formatMoney(asset.accumulatedDepCents, currency)}</div>
                            {monthlyDep > 0 && asset.status === 'active' && asset.costCents - asset.salvageValueCents - asset.accumulatedDepCents > 0 && (
                              <button
                                type="button"
                                onClick={async () => {
                                  setFaFeedback(null);
                                  const res = await onPostMonthlyDepreciation({
                                    date: todayStr,
                                    assetIds: [asset.id],
                                  });
                                  if (!res.ok) {
                                    await onUpdateFixedAsset(asset.id, {
                                      accumulatedDepCents: asset.accumulatedDepCents + monthlyDep,
                                    });
                                  } else {
                                    setFaFeedback({
                                      ok: true,
                                      text: res.message ?? `Posted 1 month depreciation for ${asset.name}.`,
                                    });
                                  }
                                }}
                                className="text-[11px] text-emerald-400 hover:underline"
                              >
                                +1 mo ({formatMoney(monthlyDep, currency)})
                              </button>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-400 font-medium">
                            {formatMoney(bookValue, currency)}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`font-mono ${
                                asset.status === 'active' ? 'text-emerald-400' : 'text-[#6E7681]'
                              }`}
                            >
                              {asset.status === 'active' ? 'Active' : 'Sold / Disposed'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {asset.status === 'active' && (
                                <button
                                  type="button"
                                  onClick={() => openFaDispose(asset)}
                                  className="px-2.5 py-1 text-[11px] font-medium text-emerald-300 bg-emerald-950/40 hover:bg-emerald-900/50 border border-emerald-800/60 rounded whitespace-nowrap"
                                >
                                  Sell / Dispose
                                </button>
                              )}
                              <button
                                type="button"
                                aria-label={`Delete ${asset.name}`}
                                onClick={() => onDeleteFixedAsset(asset.id)}
                                className="p-1.5 text-[#6E7681] hover:text-red-400 rounded"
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
            )}
          </div>
        </div>
      )}

      {/* Inventory Sell / Use Modal */}
      {invActionTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            invActionTarget.mode === 'sell' ? 'Sell Inventory Item' : 'Use Inventory Item'
          }
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-lg bg-[#0D1219] border border-[#242E3F] rounded-lg shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#1E2736]">
              <div>
                <h2 className="text-sm font-semibold text-[#E6EDF3] font-display flex items-center gap-2">
                  {invActionTarget.mode === 'sell' ? (
                    <Banknote className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <ArrowDownRight className="w-4 h-4 text-amber-400" />
                  )}
                  {invActionTarget.mode === 'sell' ? 'Sell Inventory' : 'Use Inventory'} —{' '}
                  {invActionTarget.item.name}
                </h2>
                <p className="text-xs text-[#8B949E] mt-0.5">
                  On hand: {invActionTarget.item.quantity} {invActionTarget.item.unit} · Cost:{' '}
                  {formatMoney(invActionTarget.item.unitCostCents, currency)} per{' '}
                  {invActionTarget.item.unit}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setInvActionTarget(null)}
                className="p-1.5 text-[#8B949E] hover:text-[#E6EDF3] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitInvAction} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="inv-act-qty" className="block text-xs text-[#8B949E] mb-1">
                    Quantity {invActionTarget.mode === 'sell' ? 'Sold' : 'Used'} ({invActionTarget.item.unit})
                  </label>
                  <input
                    id="inv-act-qty"
                    type="number"
                    step="any"
                    min="0.01"
                    max={invActionTarget.item.quantity}
                    value={invActionQty}
                    onChange={(e) => setInvActionQty(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label htmlFor="inv-act-date" className="block text-xs text-[#8B949E] mb-1">
                    Date
                  </label>
                  <input
                    id="inv-act-date"
                    type="date"
                    value={invActionDate}
                    onChange={(e) => setInvActionDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {invActionTarget.mode === 'sell' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="inv-act-price" className="block text-xs text-[#8B949E] mb-1">
                        Total Sale Price ({currency})
                      </label>
                      <input
                        id="inv-act-price"
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={invActionPrice}
                        onChange={(e) => setInvActionPrice(e.target.value)}
                        placeholder="0.00"
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    <div>
                      <label htmlFor="inv-act-dep" className="block text-xs text-[#8B949E] mb-1">
                        Money Received Into
                      </label>
                      <select
                        id="inv-act-dep"
                        value={invActionDepositId}
                        onChange={(e) => setInvActionDepositId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                      >
                        {depositAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.code} · {acc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="inv-act-inc" className="block text-xs text-[#8B949E] mb-1">
                        Sales Income Account
                      </label>
                      <select
                        id="inv-act-inc"
                        value={invActionIncomeId}
                        onChange={(e) => setInvActionIncomeId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                      >
                        {revenueAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.code} · {acc.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="inv-act-cogs" className="block text-xs text-[#8B949E] mb-1">
                        Item Cost Account
                      </label>
                      <select
                        id="inv-act-cogs"
                        value={invActionExpenseId}
                        onChange={(e) => setInvActionExpenseId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                      >
                        {expenseAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.code} · {acc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </>
              ) : (
                <div>
                  <label htmlFor="inv-act-exp" className="block text-xs text-[#8B949E] mb-1">
                    Expense Account (Where Cost Goes)
                  </label>
                  <select
                    id="inv-act-exp"
                    value={invActionExpenseId}
                    onChange={(e) => setInvActionExpenseId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                  >
                    {expenseAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.code} · {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label htmlFor="inv-act-note" className="block text-xs text-[#8B949E] mb-1">
                  Note (Optional)
                </label>
                <input
                  id="inv-act-note"
                  type="text"
                  value={invActionNote}
                  onChange={(e) => setInvActionNote(e.target.value)}
                  placeholder={
                    invActionTarget.mode === 'sell'
                      ? 'e.g. Walk-in customer'
                      : 'e.g. Used for shop order or spoiled'
                  }
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                />
              </div>

              {(() => {
                const qty = Math.max(0, Number.parseFloat(invActionQty) || 0);
                const costRemoved = Math.round(qty * invActionTarget.item.unitCostCents);
                const saleCents = parseMoneyToCents(invActionPrice);
                const profitCents = saleCents - costRemoved;
                return (
                  <div className="px-3 py-2.5 text-xs bg-[#0A0E14] border border-[#1E2736] rounded text-[#8B949E] space-y-1">
                    <div>
                      Stock cost removed from 1300:{' '}
                      <span className="font-mono text-[#E6EDF3]">
                        {formatMoney(costRemoved, currency)}
                      </span>
                    </div>
                    {invActionTarget.mode === 'sell' && (
                      <div>
                        Estimated profit:{' '}
                        <span
                          className={`font-mono ${
                            profitCents >= 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {formatMoney(profitCents, currency, true)}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })()}

              {invActionError && (
                <div
                  role="alert"
                  className="px-3 py-2 text-xs text-red-300 bg-red-950/40 border border-red-900/60 rounded"
                >
                  {invActionError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1E2736]">
                <button
                  type="button"
                  onClick={() => setInvActionTarget(null)}
                  className="px-3.5 py-2 text-xs text-[#8B949E] hover:text-[#E6EDF3] border border-[#242E3F] rounded"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={invActionSaving}
                  className="px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded disabled:opacity-50"
                >
                  {invActionSaving
                    ? 'Saving...'
                    : invActionTarget.mode === 'sell'
                      ? 'Record Sale'
                      : 'Record Use'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fixed Asset Sell / Dispose Modal */}
      {faDisposeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Sell or Dispose Fixed Asset"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-lg bg-[#0D1219] border border-[#242E3F] rounded-lg shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#1E2736]">
              <div>
                <h2 className="text-sm font-semibold text-[#E6EDF3] font-display flex items-center gap-2">
                  <Banknote className="w-4 h-4 text-emerald-400" />
                  Sell or Dispose — {faDisposeTarget.name}
                </h2>
                <p className="text-xs text-[#8B949E] mt-0.5">
                  Original Cost: {formatMoney(faDisposeTarget.costCents, currency)} · Current Value:{' '}
                  {formatMoney(
                    Math.max(0, faDisposeTarget.costCents - faDisposeTarget.accumulatedDepCents),
                    currency,
                  )}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setFaDisposeTarget(null)}
                className="p-1.5 text-[#8B949E] hover:text-[#E6EDF3] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitFaDispose} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="fa-disp-date" className="block text-xs text-[#8B949E] mb-1">
                    Sale / Disposal Date
                  </label>
                  <input
                    id="fa-disp-date"
                    type="date"
                    value={faDisposeDate}
                    onChange={(e) => setFaDisposeDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label htmlFor="fa-disp-price" className="block text-xs text-[#8B949E] mb-1">
                    Sale Price ({currency}) — 0 if written off
                  </label>
                  <input
                    id="fa-disp-price"
                    type="number"
                    step="0.01"
                    min="0"
                    value={faDisposePrice}
                    onChange={(e) => setFaDisposePrice(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {(() => {
                const saleCents = parseMoneyToCents(faDisposePrice);
                const diffCents = saleCents - faDisposeTarget.costCents;
                return (
                  <>
                    {saleCents > 0 && (
                      <div>
                        <label htmlFor="fa-disp-dep" className="block text-xs text-[#8B949E] mb-1">
                          Money Received Into
                        </label>
                        <select
                          id="fa-disp-dep"
                          value={faDisposeDepositId}
                          onChange={(e) => setFaDisposeDepositId(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                        >
                          {depositAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.code} · {acc.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {diffCents > 0 && (
                      <div>
                        <label htmlFor="fa-disp-gain" className="block text-xs text-[#8B949E] mb-1">
                          Profit Account (Sold Above Cost)
                        </label>
                        <select
                          id="fa-disp-gain"
                          value={faDisposeGainId}
                          onChange={(e) => setFaDisposeGainId(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                        >
                          {revenueAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.code} · {acc.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {diffCents < 0 && (
                      <div>
                        <label htmlFor="fa-disp-loss" className="block text-xs text-[#8B949E] mb-1">
                          Loss / Write-Off Account (Sold Below Cost)
                        </label>
                        <select
                          id="fa-disp-loss"
                          value={faDisposeLossId}
                          onChange={(e) => setFaDisposeLossId(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                        >
                          {expenseAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.code} · {acc.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="px-3 py-2.5 text-xs bg-[#0A0E14] border border-[#1E2736] rounded text-[#8B949E] space-y-1">
                      <div>
                        Removes{' '}
                        <span className="font-mono text-[#E6EDF3]">
                          {formatMoney(faDisposeTarget.costCents, currency)}
                        </span>{' '}
                        from Fixed Assets (1500) and marks item Sold / Disposed.
                      </div>
                      <div>
                        Net difference vs. purchase cost:{' '}
                        <span
                          className={`font-mono ${
                            diffCents >= 0 ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {formatMoney(diffCents, currency, true)}
                        </span>
                      </div>
                    </div>
                  </>
                );
              })()}

              <div>
                <label htmlFor="fa-disp-note" className="block text-xs text-[#8B949E] mb-1">
                  Note (Optional)
                </label>
                <input
                  id="fa-disp-note"
                  type="text"
                  value={faDisposeNote}
                  onChange={(e) => setFaDisposeNote(e.target.value)}
                  placeholder="e.g. Sold second-hand to buyer"
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3]"
                />
              </div>

              {faDisposeError && (
                <div
                  role="alert"
                  className="px-3 py-2 text-xs text-red-300 bg-red-950/40 border border-red-900/60 rounded"
                >
                  {faDisposeError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1E2736]">
                <button
                  type="button"
                  onClick={() => setFaDisposeTarget(null)}
                  className="px-3.5 py-2 text-xs text-[#8B949E] hover:text-[#E6EDF3] border border-[#242E3F] rounded"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={faDisposeSaving}
                  className="px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded disabled:opacity-50"
                >
                  {faDisposeSaving ? 'Saving...' : 'Confirm & Post Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
