import type { Account, WorkspaceState } from './types';

export function createCleanAccounts(ownerId = 'local-workspace'): Account[] {
  return [
    // Assets (1000-1999)
    { id: 'acc-1010', ownerId, code: '1010', name: 'Cash on Hand', type: 'asset', normalBalance: 'debit', subtype: 'Cash', isCash: true, isActive: true },
    { id: 'acc-1020', ownerId, code: '1020', name: 'Bank Checking', type: 'asset', normalBalance: 'debit', subtype: 'Bank', isCash: true, isActive: true },
    { id: 'acc-1030', ownerId, code: '1030', name: 'Savings Account', type: 'asset', normalBalance: 'debit', subtype: 'Bank', isCash: true, isActive: true },
    { id: 'acc-1200', ownerId, code: '1200', name: 'Money Owed to You', type: 'asset', normalBalance: 'debit', subtype: 'Receivables', isCash: false, isActive: true },
    { id: 'acc-1300', ownerId, code: '1300', name: 'Inventory & Stock', type: 'asset', normalBalance: 'debit', subtype: 'Inventory', isCash: false, isActive: true },
    { id: 'acc-1500', ownerId, code: '1500', name: 'Fixed Assets & Equipment', type: 'asset', normalBalance: 'debit', subtype: 'Fixed Assets', isCash: false, isActive: true },

    // Liabilities (2000-2999)
    { id: 'acc-2010', ownerId, code: '2010', name: 'Credit Card', type: 'liability', normalBalance: 'credit', subtype: 'Card', isCash: false, isActive: true },
    { id: 'acc-2100', ownerId, code: '2100', name: 'Bills Payable', type: 'liability', normalBalance: 'credit', subtype: 'Payables', isCash: false, isActive: true },
    { id: 'acc-2200', ownerId, code: '2200', name: 'Loans Payable', type: 'liability', normalBalance: 'credit', subtype: 'Loans', isCash: false, isActive: true },

    // Equity (3000-3999)
    { id: 'acc-3010', ownerId, code: '3010', name: 'Starting Balance', type: 'equity', normalBalance: 'credit', subtype: 'Capital', isCash: false, isActive: true },
    { id: 'acc-3020', ownerId, code: '3020', name: 'Saved Earnings', type: 'equity', normalBalance: 'credit', subtype: 'Retained', isCash: false, isActive: true },

    // Income (4000-4999)
    { id: 'acc-4010', ownerId, code: '4010', name: 'Salary & Wages', type: 'revenue', normalBalance: 'credit', subtype: 'Income', isCash: false, isActive: true },
    { id: 'acc-4020', ownerId, code: '4020', name: 'Other Income', type: 'revenue', normalBalance: 'credit', subtype: 'Income', isCash: false, isActive: true },

    // Expenses (5000-5999)
    { id: 'acc-5010', ownerId, code: '5010', name: 'Rent & Housing', type: 'expense', normalBalance: 'debit', subtype: 'Housing', isCash: false, isActive: true },
    { id: 'acc-5020', ownerId, code: '5020', name: 'Food & Groceries', type: 'expense', normalBalance: 'debit', subtype: 'Food', isCash: false, isActive: true },
    { id: 'acc-5030', ownerId, code: '5030', name: 'Bills & Utilities', type: 'expense', normalBalance: 'debit', subtype: 'Utilities', isCash: false, isActive: true },
    { id: 'acc-5040', ownerId, code: '5040', name: 'Transport & Fuel', type: 'expense', normalBalance: 'debit', subtype: 'Transport', isCash: false, isActive: true },
    { id: 'acc-5050', ownerId, code: '5050', name: 'Subscriptions & Apps', type: 'expense', normalBalance: 'debit', subtype: 'Personal', isCash: false, isActive: true },
    { id: 'acc-5060', ownerId, code: '5060', name: 'Bank Fees', type: 'expense', normalBalance: 'debit', subtype: 'Fees', isCash: false, isActive: true },
    { id: 'acc-5070', ownerId, code: '5070', name: 'Cost of Items Sold', type: 'expense', normalBalance: 'debit', subtype: 'Inventory Cost', isCash: false, isActive: true },
    { id: 'acc-5080', ownerId, code: '5080', name: 'Asset Depreciation', type: 'expense', normalBalance: 'debit', subtype: 'Depreciation', isCash: false, isActive: true },
  ];
}

export function createFreshWorkspace(ownerId = 'local-workspace'): WorkspaceState {
  return {
    baseCurrency: 'PHP',
    accounts: createCleanAccounts(ownerId),
    journalEntries: [],
    budgets: [],
    reconciliationItems: [],
    closedPeriods: [],
    auditLogs: [],
    fixedAssets: [],
    inventoryItems: [],
    recurringBills: [],
    receivables: [],
    costCenters: [],
    payables: [],
    contacts: [],
    entryTemplates: [],
    installmentPlans: [],
  };
}
