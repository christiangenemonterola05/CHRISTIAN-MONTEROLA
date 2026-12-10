import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Minus, Package, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  computeFixedAssetSummary,
  computeInventorySummary,
  formatMoney,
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
  onDeleteFixedAsset,
  onAddInventoryItem,
  onUpdateInventoryCount,
  onDeleteInventoryItem,
  onSyncInventoryToLedger,
}) => {
  const [subTab, setSubTab] = useState<'inventory' | 'fixed_assets'>('inventory');
  const todayStr = `${activePeriod}-09`;

  const activeAccounts = useMemo(() => accounts.filter((a) => a.isActive), [accounts]);
  const fundingAccounts = useMemo(
    () =>
      activeAccounts.filter(
        (a) => a.isCash || a.type === 'liability' || a.code === '3010',
      ),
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

  const invDiffCents = invSummary.totalValueCents - ledgerInventoryCents;
  const assetDiffCents = assetSummary.totalCostCents - ledgerFixedAssetCents;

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
                            <button
                              type="button"
                              aria-label={`Delete ${item.name}`}
                              onClick={() => onDeleteInventoryItem(item.id)}
                              className="p-1.5 text-[#6E7681] hover:text-red-400 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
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
                Fixed Asset Register vs. Account 1500:{' '}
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
            <span className="text-[#6E7681]">
              Track equipment, vehicles, computers, or furniture you own
            </span>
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
                            {monthlyDep > 0 && asset.status === 'active' && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateFixedAsset(asset.id, {
                                    accumulatedDepCents: asset.accumulatedDepCents + monthlyDep,
                                  })
                                }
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
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateFixedAsset(asset.id, {
                                  status: asset.status === 'active' ? 'disposed' : 'active',
                                })
                              }
                              className={`font-mono hover:underline ${
                                asset.status === 'active' ? 'text-emerald-400' : 'text-[#6E7681]'
                              }`}
                            >
                              {asset.status === 'active' ? 'Active' : 'Sold / Disposed'}
                            </button>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              aria-label={`Delete ${asset.name}`}
                              onClick={() => onDeleteFixedAsset(asset.id)}
                              className="p-1.5 text-[#6E7681] hover:text-red-400 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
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
    </div>
  );
};
