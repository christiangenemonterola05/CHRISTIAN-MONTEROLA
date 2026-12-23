import React, { useMemo, useState } from 'react';
import {
  Building2,
  Edit2,
  FolderKanban,
  Plus,
  Search,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  ContactItem,
  ContactKind,
  CostCenter,
  CostCenterKind,
} from '../accounting/types';
import type { StoreActionResult } from '../state/useLedgerStore';

interface DirectoryCostCentersViewProps {
  costCenters: CostCenter[];
  contacts: ContactItem[];
  onAddCostCenter: (input: {
    code: string;
    name: string;
    kind: CostCenterKind;
    notes?: string;
  }) => Promise<StoreActionResult>;
  onUpdateCostCenter: (input: {
    id: string;
    code: string;
    name: string;
    kind: CostCenterKind;
    notes?: string;
  }) => Promise<StoreActionResult>;
  onToggleCostCenterActive: (id: string) => Promise<void>;
  onDeleteCostCenter: (id: string) => Promise<void>;
  onAddContact: (input: {
    name: string;
    kind: ContactKind;
    phone?: string;
    email?: string;
    address?: string;
    paymentTerms?: string;
    notes?: string;
  }) => Promise<StoreActionResult>;
  onUpdateContact: (input: {
    id: string;
    name: string;
    kind: ContactKind;
    phone?: string;
    email?: string;
    address?: string;
    paymentTerms?: string;
    notes?: string;
  }) => Promise<StoreActionResult>;
  onDeleteContact: (id: string) => Promise<void>;
}

export const DirectoryCostCentersView: React.FC<DirectoryCostCentersViewProps> = ({
  costCenters,
  contacts,
  onAddCostCenter,
  onUpdateCostCenter,
  onToggleCostCenterActive,
  onDeleteCostCenter,
  onAddContact,
  onUpdateContact,
  onDeleteContact,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'cost_centers' | 'contacts'>('cost_centers');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Cost Center form state
  const [editingCcId, setEditingCcId] = useState<string | null>(null);
  const [ccCode, setCcCode] = useState('');
  const [ccName, setCcName] = useState('');
  const [ccKind, setCcKind] = useState<CostCenterKind>('branch');
  const [ccNotes, setCcNotes] = useState('');

  // Contact form state
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [ctName, setCtName] = useState('');
  const [ctKind, setCtKind] = useState<ContactKind>('customer');
  const [ctPhone, setCtPhone] = useState('');
  const [ctEmail, setCtEmail] = useState('');
  const [ctAddress, setCtAddress] = useState('');
  const [ctTerms, setCtTerms] = useState('');
  const [ctNotes, setCtNotes] = useState('');
  const [ctFilter, setCtFilter] = useState<'all' | ContactKind>('all');
  const [ctSearch, setCtSearch] = useState('');

  const filteredContacts = useMemo(() => {
    const q = ctSearch.trim().toLowerCase();
    return contacts.filter((c) => {
      if (ctFilter === 'customer' && c.kind === 'supplier') return false;
      if (ctFilter === 'supplier' && c.kind === 'customer') return false;
      if (ctFilter === 'both' && c.kind !== 'both') return false;
      if (q) {
        const hay = `${c.name} ${c.phone} ${c.email} ${c.address} ${c.paymentTerms}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [contacts, ctFilter, ctSearch]);

  const resetCcForm = () => {
    setEditingCcId(null);
    setCcCode('');
    setCcName('');
    setCcKind('branch');
    setCcNotes('');
  };

  const handleCcSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = editingCcId
      ? await onUpdateCostCenter({ id: editingCcId, code: ccCode, name: ccName, kind: ccKind, notes: ccNotes })
      : await onAddCostCenter({ code: ccCode, name: ccName, kind: ccKind, notes: ccNotes });
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error ?? 'Could not save cost center.' });
      return;
    }
    resetCcForm();
    setFeedback({ ok: true, text: editingCcId ? 'Cost center updated.' : 'Cost center added.' });
  };

  const resetContactForm = () => {
    setEditingContactId(null);
    setCtName('');
    setCtKind('customer');
    setCtPhone('');
    setCtEmail('');
    setCtAddress('');
    setCtTerms('');
    setCtNotes('');
  };

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const payload = {
      name: ctName,
      kind: ctKind,
      phone: ctPhone,
      email: ctEmail,
      address: ctAddress,
      paymentTerms: ctTerms,
      notes: ctNotes,
    };
    const res = editingContactId
      ? await onUpdateContact({ id: editingContactId, ...payload })
      : await onAddContact(payload);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error ?? 'Could not save contact.' });
      return;
    }
    resetContactForm();
    setFeedback({ ok: true, text: editingContactId ? 'Contact updated.' : 'Contact saved to directory.' });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#E6EDF3] font-display">
            Cost Centers &amp; Contacts Directory
          </h2>
          <p className="text-xs text-[#8B949E] mt-0.5">
            Organize branches, departments, or projects for segmented reporting, and save customer &amp; supplier details once.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 bg-[#11161F] border border-[#1E2736] rounded p-1">
          <button
            type="button"
            onClick={() => {
              setActiveSubTab('cost_centers');
              setFeedback(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors ${
              activeSubTab === 'cost_centers'
                ? 'bg-[#161F2D] text-emerald-400'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            <FolderKanban className="w-3.5 h-3.5" />
            Cost Centers ({costCenters.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveSubTab('contacts');
              setFeedback(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors ${
              activeSubTab === 'contacts'
                ? 'bg-[#161F2D] text-emerald-400'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Contacts Directory ({contacts.length})
          </button>
        </div>
      </div>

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

      {activeSubTab === 'cost_centers' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form
            onSubmit={handleCcSubmit}
            className="xl:col-span-4 bg-[#11161F] border border-[#1E2736] rounded-lg p-5 space-y-3.5 h-fit"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#E6EDF3] font-display">
                {editingCcId ? 'Edit Cost Center' : 'Add Cost Center'}
              </h3>
              {editingCcId && (
                <button type="button" onClick={resetCcForm} className="text-xs text-[#8B949E] hover:text-[#E6EDF3]">
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="cc-code" className="block text-xs text-[#8B949E] mb-1">
                  Code
                </label>
                <input
                  id="cc-code"
                  type="text"
                  required
                  maxLength={16}
                  value={ccCode}
                  onChange={(e) => setCcCode(e.target.value)}
                  placeholder="BR-MNL"
                  className="w-full px-3 py-2 text-xs font-mono uppercase bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label htmlFor="cc-kind" className="block text-xs text-[#8B949E] mb-1">
                  Type
                </label>
                <select
                  id="cc-kind"
                  value={ccKind}
                  onChange={(e) => setCcKind(e.target.value as CostCenterKind)}
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                >
                  <option value="branch">Branch</option>
                  <option value="department">Department</option>
                  <option value="project">Project</option>
                  <option value="other">Other</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="cc-name" className="block text-xs text-[#8B949E] mb-1">
                Name
              </label>
              <input
                id="cc-name"
                type="text"
                required
                maxLength={80}
                value={ccName}
                onChange={(e) => setCcName(e.target.value)}
                placeholder="e.g. Manila Main Branch"
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label htmlFor="cc-notes" className="block text-xs text-[#8B949E] mb-1">
                Notes (Optional)
              </label>
              <input
                id="cc-notes"
                type="text"
                maxLength={200}
                value={ccNotes}
                onChange={(e) => setCcNotes(e.target.value)}
                placeholder="Location, lead, or purpose"
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              {editingCcId ? 'Save Changes' : 'Add Cost Center'}
            </button>
          </form>

          <div className="xl:col-span-8 bg-[#11161F] border border-[#1E2736] rounded-lg p-5">
            <h3 className="text-sm font-semibold text-[#E6EDF3] font-display mb-3 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-400" />
              Active &amp; Archived Cost Centers
            </h3>

            {costCenters.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#6E7681]">
                No cost centers created yet. Add branches, departments, or projects to filter Transactions, Budgets, and Reports.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                      <th className="py-2 pr-3">Code</th>
                      <th className="py-2 pr-3">Name</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A2230] text-xs">
                    {costCenters.map((cc) => (
                      <tr key={cc.id} className="hover:bg-[#151C28]">
                        <td className="py-2.5 pr-3 font-mono text-emerald-400">{cc.code}</td>
                        <td className="py-2.5 pr-3">
                          <div className="text-[#E6EDF3] font-medium">{cc.name}</div>
                          {cc.notes && <div className="text-[11px] text-[#6E7681]">{cc.notes}</div>}
                        </td>
                        <td className="py-2.5 pr-3 capitalize text-[#8B949E]">{cc.kind}</td>
                        <td className="py-2.5 pr-3 font-mono">
                          <span className={cc.isActive ? 'text-emerald-400' : 'text-[#6E7681]'}>
                            {cc.isActive ? 'Active' : 'Archived'}
                          </span>
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={`Edit ${cc.name}`}
                              onClick={() => {
                                setEditingCcId(cc.id);
                                setCcCode(cc.code);
                                setCcName(cc.name);
                                setCcKind(cc.kind);
                                setCcNotes(cc.notes);
                              }}
                              className="p-1 text-[#8B949E] hover:text-[#E6EDF3]"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={cc.isActive ? `Archive ${cc.name}` : `Activate ${cc.name}`}
                              onClick={() => onToggleCostCenterActive(cc.id)}
                              className="p-1 text-[#8B949E] hover:text-emerald-400"
                            >
                              {cc.isActive ? (
                                <ToggleRight className="w-4 h-4 text-emerald-400" />
                              ) : (
                                <ToggleLeft className="w-4 h-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${cc.name}`}
                              onClick={() => onDeleteCostCenter(cc.id)}
                              className="p-1 text-[#6E7681] hover:text-red-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form
            onSubmit={handleContactSubmit}
            className="xl:col-span-4 bg-[#11161F] border border-[#1E2736] rounded-lg p-5 space-y-3.5 h-fit"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#E6EDF3] font-display">
                {editingContactId ? 'Edit Contact' : 'Save Customer / Supplier'}
              </h3>
              {editingContactId && (
                <button type="button" onClick={resetContactForm} className="text-xs text-[#8B949E] hover:text-[#E6EDF3]">
                  Cancel Edit
                </button>
              )}
            </div>

            <div>
              <label htmlFor="ct-name" className="block text-xs text-[#8B949E] mb-1">
                Name / Business
              </label>
              <input
                id="ct-name"
                type="text"
                required
                maxLength={100}
                value={ctName}
                onChange={(e) => setCtName(e.target.value)}
                placeholder="e.g. Acme Corp or Juan Dela Cruz"
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ct-kind" className="block text-xs text-[#8B949E] mb-1">
                  Role
                </label>
                <select
                  id="ct-kind"
                  value={ctKind}
                  onChange={(e) => setCtKind(e.target.value as ContactKind)}
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                >
                  <option value="customer">Customer</option>
                  <option value="supplier">Supplier</option>
                  <option value="both">Both</option>
                </select>
              </div>
              <div>
                <label htmlFor="ct-terms" className="block text-xs text-[#8B949E] mb-1">
                  Payment Terms
                </label>
                <input
                  id="ct-terms"
                  type="text"
                  maxLength={60}
                  value={ctTerms}
                  onChange={(e) => setCtTerms(e.target.value)}
                  placeholder="e.g. Net 30 / COD"
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ct-phone" className="block text-xs text-[#8B949E] mb-1">
                  Phone
                </label>
                <input
                  id="ct-phone"
                  type="text"
                  maxLength={40}
                  value={ctPhone}
                  onChange={(e) => setCtPhone(e.target.value)}
                  placeholder="0917-xxx-xxxx"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label htmlFor="ct-email" className="block text-xs text-[#8B949E] mb-1">
                  Email
                </label>
                <input
                  id="ct-email"
                  type="email"
                  maxLength={160}
                  value={ctEmail}
                  onChange={(e) => setCtEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="ct-address" className="block text-xs text-[#8B949E] mb-1">
                Address (Optional)
              </label>
              <input
                id="ct-address"
                type="text"
                maxLength={200}
                value={ctAddress}
                onChange={(e) => setCtAddress(e.target.value)}
                placeholder="Street, city"
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label htmlFor="ct-notes" className="block text-xs text-[#8B949E] mb-1">
                Notes (Optional)
              </label>
              <input
                id="ct-notes"
                type="text"
                maxLength={200}
                value={ctNotes}
                onChange={(e) => setCtNotes(e.target.value)}
                placeholder="TIN, bank details, contact person"
                className="w-full px-3 py-2 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              {editingContactId ? 'Update Contact' : 'Save Contact'}
            </button>
          </form>

          <div className="xl:col-span-8 bg-[#11161F] border border-[#1E2736] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#E6EDF3] font-display">
                Saved Contacts ({filteredContacts.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6E7681] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    aria-label="Search contacts"
                    value={ctSearch}
                    onChange={(e) => setCtSearch(e.target.value)}
                    placeholder="Search name, phone..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500 w-44"
                  />
                </div>
                <select
                  aria-label="Filter contacts by role"
                  value={ctFilter}
                  onChange={(e) => setCtFilter(e.target.value as 'all' | ContactKind)}
                  className="px-2.5 py-1.5 text-xs bg-[#0A0E14] border border-[#242E3F] rounded text-[#E6EDF3] focus:outline-none focus:border-emerald-500"
                >
                  <option value="all">All Roles</option>
                  <option value="customer">Customers</option>
                  <option value="supplier">Suppliers</option>
                  <option value="both">Both</option>
                </select>
              </div>
            </div>

            {filteredContacts.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#6E7681]">
                {contacts.length === 0
                  ? 'No contacts saved yet. Saved names auto-suggest inside Receivables and Payables.'
                  : 'No contacts match your search or filter.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E2736] text-[11px] font-medium text-[#6E7681]">
                      <th className="py-2 pr-3">Name</th>
                      <th className="py-2 pr-3">Role</th>
                      <th className="py-2 pr-3">Contact</th>
                      <th className="py-2 pr-3">Terms</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A2230] text-xs">
                    {filteredContacts.map((c) => (
                      <tr key={c.id} className="hover:bg-[#151C28]">
                        <td className="py-2.5 pr-3">
                          <div className="text-[#E6EDF3] font-medium">{c.name}</div>
                          {c.address && <div className="text-[11px] text-[#6E7681]">{c.address}</div>}
                        </td>
                        <td className="py-2.5 pr-3 capitalize font-mono text-[11px] text-emerald-400">
                          {c.kind}
                        </td>
                        <td className="py-2.5 pr-3 text-[#8B949E]">
                          {c.phone && <div className="font-mono text-[11px]">{c.phone}</div>}
                          {c.email && <div className="text-[11px]">{c.email}</div>}
                          {!c.phone && !c.email && <span className="text-[#6E7681]">—</span>}
                        </td>
                        <td className="py-2.5 pr-3 text-[#8B949E]">{c.paymentTerms || '—'}</td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={`Edit ${c.name}`}
                              onClick={() => {
                                setEditingContactId(c.id);
                                setCtName(c.name);
                                setCtKind(c.kind);
                                setCtPhone(c.phone);
                                setCtEmail(c.email);
                                setCtAddress(c.address);
                                setCtTerms(c.paymentTerms);
                                setCtNotes(c.notes);
                              }}
                              className="p-1 text-[#8B949E] hover:text-[#E6EDF3]"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${c.name}`}
                              onClick={() => onDeleteContact(c.id)}
                              className="p-1 text-[#6E7681] hover:text-red-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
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
