import type { Account, JournalEntry } from './types';

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'paid',
  'pay',
  'payment',
  'via',
  'cash',
  'check',
  'transfer',
  'monthly',
  'weekly',
  'daily',
  'new',
  'old',
  'inc',
  'corp',
  'ltd',
]);

// Lightweight keyword hints to recommend matching chart-of-accounts entries
// based on common note/description phrasing.
const HINT_SYNONYMS: Record<string, string[]> = {
  meralco: ['utilities', 'electric', 'bills', 'power'],
  electricity: ['utilities', 'bills', 'electric'],
  electric: ['utilities', 'bills'],
  maynilad: ['utilities', 'water', 'bills'],
  manilawater: ['utilities', 'water', 'bills'],
  water: ['utilities', 'bills'],
  pldt: ['utilities', 'internet', 'bills', 'telecom'],
  globe: ['utilities', 'internet', 'bills', 'phone', 'telecom'],
  converge: ['utilities', 'internet', 'bills'],
  smart: ['utilities', 'phone', 'bills', 'telecom'],
  internet: ['utilities', 'bills', 'telecom'],
  wifi: ['utilities', 'internet', 'bills'],
  supermarket: ['food', 'groceries', 'grocery'],
  grocery: ['food', 'groceries'],
  groceries: ['food', 'groceries'],
  puregold: ['food', 'groceries'],
  jollibee: ['food', 'dining', 'meals', 'groceries'],
  mcdo: ['food', 'dining', 'meals'],
  mcdonalds: ['food', 'dining', 'meals'],
  starbucks: ['food', 'dining', 'coffee', 'meals'],
  coffee: ['food', 'dining', 'meals'],
  lunch: ['food', 'dining', 'meals'],
  dinner: ['food', 'dining', 'meals'],
  breakfast: ['food', 'dining', 'meals'],
  grab: ['transport', 'transportation', 'travel', 'delivery', 'food'],
  angkas: ['transport', 'transportation', 'travel'],
  joyride: ['transport', 'transportation', 'travel'],
  taxi: ['transport', 'transportation', 'travel'],
  uber: ['transport', 'transportation', 'travel'],
  fuel: ['transport', 'transportation', 'gas', 'fuel', 'travel'],
  petron: ['transport', 'transportation', 'gas', 'fuel'],
  shell: ['transport', 'transportation', 'gas', 'fuel'],
  caltex: ['transport', 'transportation', 'gas', 'fuel'],
  gasoline: ['transport', 'transportation', 'gas', 'fuel'],
  apartment: ['rent', 'housing'],
  condo: ['rent', 'housing'],
  lease: ['rent', 'housing'],
  landlord: ['rent', 'housing'],
  sweldo: ['salary', 'wages', 'payroll'],
  payroll: ['salary', 'wages'],
  sahod: ['salary', 'wages', 'payroll'],
  wage: ['salary', 'wages'],
  salary: ['salary', 'wages', 'income'],
  gcash: ['bank', 'wallet', 'cash', 'e-wallet'],
  maya: ['bank', 'wallet', 'cash', 'e-wallet'],
  paymaya: ['bank', 'wallet', 'cash', 'e-wallet'],
  bdo: ['bank', 'checking', 'savings'],
  bpi: ['bank', 'checking', 'savings'],
  unionbank: ['bank', 'checking', 'savings'],
  metrobank: ['bank', 'checking', 'savings'],
  landbank: ['bank', 'checking', 'savings'],
  lazada: ['shopping', 'supplies', 'equipment'],
  shopee: ['shopping', 'supplies', 'equipment'],
  mercury: ['health', 'medical', 'medicine', 'pharmacy'],
  watsons: ['health', 'medical', 'personal'],
  hospital: ['health', 'medical'],
  clinic: ['health', 'medical'],
  doctor: ['health', 'medical'],
  tuition: ['education', 'training'],
  course: ['education', 'training'],
  netflix: ['entertainment', 'subscription'],
  spotify: ['entertainment', 'subscription'],
};

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length >= 2);
}

function expandHintTokens(hintText: string): string[] {
  const raw = tokenize(hintText).filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  const out = new Set<string>(raw);
  for (const token of raw) {
    const mapped = HINT_SYNONYMS[token];
    if (mapped) {
      for (const word of mapped) out.add(word);
    }
  }
  return Array.from(out);
}

export function getRecentAccountIds(entries: JournalEntry[], limit = 6): string[] {
  const seen = new Set<string>();
  const ordered = [...entries]
    .filter((e) => e.status === 'posted')
    .sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return b.entryNumber.localeCompare(a.entryNumber);
    });

  for (const entry of ordered) {
    for (const line of entry.lines) {
      if (!line.accountId || seen.has(line.accountId)) continue;
      seen.add(line.accountId);
      if (seen.size >= limit) return Array.from(seen);
    }
  }
  return Array.from(seen);
}

export interface RankedAccountsResult {
  accounts: Account[];
  recommendedIds: Set<string>;
  recentIds: Set<string>;
}

export function filterAndRankAccounts(
  accounts: Account[],
  query: string,
  options?: {
    hintText?: string;
    recentAccountIds?: string[];
  },
): RankedAccountsResult {
  const q = query.trim().toLowerCase();
  const qTokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const hintTokens = options?.hintText ? expandHintTokens(options.hintText) : [];
  const recentOrder = new Map<string, number>();
  const recentIds = new Set<string>();
  (options?.recentAccountIds ?? []).forEach((id, idx) => {
    recentOrder.set(id, idx);
    recentIds.add(id);
  });

  const recommendedIds = new Set<string>();
  const scored: Array<{ account: Account; score: number }> = [];

  for (const acc of accounts) {
    const code = acc.code.toLowerCase();
    const name = acc.name.toLowerCase();
    const subtype = (acc.subtype ?? '').toLowerCase();
    const type = acc.type.toLowerCase();
    const haystack = `${code} ${name} ${subtype} ${type}`;
    const nameWords = tokenize(acc.name);

    // Check hint-based recommendation independently so badge stays helpful
    let hintScore = 0;
    if (hintTokens.length > 0) {
      for (const ht of hintTokens) {
        if (nameWords.some((w) => w === ht || w.startsWith(ht) || (ht.length >= 4 && ht.startsWith(w) && w.length >= 4))) {
          hintScore += 3;
        } else if (subtype.includes(ht) || name.includes(ht)) {
          hintScore += 1;
        }
      }
      if (hintScore >= 1) {
        recommendedIds.add(acc.id);
      }
    }

    if (qTokens.length > 0) {
      // Every typed token must match somewhere in code/name/subtype/type
      const allMatch = qTokens.every((t) => haystack.includes(t));
      if (!allMatch) continue;

      let score = 0;
      if (code === q) score += 1000;
      else if (code.startsWith(q)) score += 600;
      else if (qTokens.some((t) => code.startsWith(t))) score += 350;

      if (name === q) score += 900;
      else if (name.startsWith(q)) score += 500;
      else if (nameWords.some((w) => w.startsWith(qTokens[0]))) score += 320;
      else if (qTokens.every((t) => name.includes(t))) score += 200;

      if (hintScore > 0) score += Math.min(80, hintScore * 15);
      const rIdx = recentOrder.get(acc.id);
      if (rIdx !== undefined) score += Math.max(0, 40 - rIdx * 5);

      scored.push({ account: acc, score });
    } else {
      // Empty query: float recommended first, then recent, then chart-of-accounts order
      let score = 0;
      if (hintScore > 0) score += 500 + hintScore * 20;
      const rIdx = recentOrder.get(acc.id);
      if (rIdx !== undefined) score += 100 - rIdx * 5;
      scored.push({ account: acc, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.account.code.localeCompare(b.account.code);
  });

  return {
    accounts: scored.map((s) => s.account),
    recommendedIds,
    recentIds,
  };
}
