import { GoogleGenAI } from '@google/genai';

const MODEL = 'gemini-3.5-flash-lite';
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BASE64_LEN = 6_000_000; // ~4.4 MB binary image (fits Vercel Hobby 4.5 MB body limit)
const MAX_ACCOUNTS = 120;
const MAX_COST_CENTERS = 60;

export interface ApiRequest {
  method?: string;
  body?: unknown;
}

export interface ApiResponse {
  status(code: number): ApiResponse;
  json(body: unknown): unknown;
  setHeader?(name: string, value: string): unknown;
}

interface AccountSummaryInput {
  id: string;
  code: string;
  name: string;
  type: string;
  isCash?: boolean;
}

interface CostCenterInput {
  id: string;
  code: string;
  name: string;
}

export function ensurePost(req: ApiRequest, res: ApiResponse): boolean {
  if (req.method === 'POST') return true;
  if (typeof res.setHeader === 'function') {
    res.setHeader('Allow', 'POST');
  }
  res.status(405).json({ error: 'Method not allowed. Use POST.' });
  return false;
}

function parseRequestBody(req: ApiRequest): Record<string, unknown> {
  const raw = req.body;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(raw)) {
    try {
      const parsed = JSON.parse(raw.toString('utf8'));
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

function getApiKey(): string | null {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY') return null;
  return key;
}

function createAiClient(): GoogleGenAI | null {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: 25_000,
    },
  });
}

function handleAiError(res: ApiResponse, route: string, err: unknown, fallback: string): void {
  const statusRaw =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  const message =
    err instanceof Error ? err.message : String(err ?? fallback);

  console.error(`[AI ${route}] error:`, Number.isFinite(statusRaw) ? statusRaw : '', message.slice(0, 300));

  if (statusRaw === 401 || statusRaw === 403 || /api[_\s]?key|unauthorized|permission denied/i.test(message)) {
    res.status(403).json({
      error:
        'AI features require a valid GEMINI_API_KEY on the server. Check your hosting Environment Variables (e.g. Vercel Project Settings or Settings > Secrets).',
    });
    return;
  }
  if (statusRaw === 429 || /\b429\b|rate limit|quota/i.test(message)) {
    res.status(429).json({
      error: 'AI daily limit reached for now. Please wait a bit and try again.',
    });
    return;
  }
  if (statusRaw === 503 || /\b503\b|high demand|overloaded|unavailable/i.test(message)) {
    res.status(503).json({
      error: 'AI service is busy right now. Please try again in a moment.',
    });
    return;
  }
  if (/timeout|timed out|abort/i.test(message)) {
    res.status(504).json({
      error: 'AI request took too long. Please try again or use local Apply.',
    });
    return;
  }
  res.status(502).json({ error: fallback });
}

function sanitizeAccounts(raw: unknown): AccountSummaryInput[] {
  if (!Array.isArray(raw)) return [];
  const out: AccountSummaryInput[] = [];
  for (const item of raw.slice(0, MAX_ACCOUNTS)) {
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    const id = typeof o.id === 'string' ? o.id.slice(0, 80) : '';
    const code = typeof o.code === 'string' ? o.code.slice(0, 20) : '';
    const name = typeof o.name === 'string' ? o.name.slice(0, 80) : '';
    const type = typeof o.type === 'string' ? o.type.slice(0, 20) : '';
    if (!id || !name) continue;
    out.push({ id, code, name, type, isCash: Boolean(o.isCash) });
  }
  return out;
}

function sanitizeCostCenters(raw: unknown): CostCenterInput[] {
  if (!Array.isArray(raw)) return [];
  const out: CostCenterInput[] = [];
  for (const item of raw.slice(0, MAX_COST_CENTERS)) {
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    const id = typeof o.id === 'string' ? o.id.slice(0, 80) : '';
    const code = typeof o.code === 'string' ? o.code.slice(0, 20) : '';
    const name = typeof o.name === 'string' ? o.name.slice(0, 80) : '';
    if (!id || !name) continue;
    out.push({ id, code, name });
  }
  return out;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function parseJsonObject(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null;
  const trimmed = text.trim();
  const clean = trimmed.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  try {
    const parsed = JSON.parse(clean);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function clampString(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

function clampNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// Feature #6: Receipt & Invoice Scanner
export async function handleScanReceipt(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ai = createAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Receipt scanning needs GEMINI_API_KEY set in your server environment variables (e.g. Vercel Project Settings → Environment Variables or Settings > Secrets).',
    });
    return;
  }

  const body = parseRequestBody(req);
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
  const imageBase64Raw = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  const imageBase64 = imageBase64Raw.replace(/^data:[^;]+;base64,/i, '');
  const defaultDate = isIsoDate(body.defaultDate) ? body.defaultDate : new Date().toISOString().slice(0, 10);
  const currency = clampString(body.currency, 8) || 'PHP';
  const accounts = sanitizeAccounts(body.accounts);
  const costCenters = sanitizeCostCenters(body.costCenters);

  if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
    res.status(400).json({ error: 'Please upload a JPEG, PNG, or WebP receipt image.' });
    return;
  }
  if (!imageBase64 || imageBase64.length > MAX_IMAGE_BASE64_LEN) {
    res.status(400).json({ error: 'Image is empty or too large (max ~4.4 MB).' });
    return;
  }

  const accountIds = new Set(accounts.map((a) => a.id));
  const ccIds = new Set(costCenters.map((c) => c.id));
  const accountListText = accounts
    .map((a) => `- id="${a.id}" | ${a.code} ${a.name} (${a.type}${a.isCash ? ', cash' : ''})`)
    .join('\n');
  const ccListText = costCenters.map((c) => `- id="${c.id}" | ${c.code} ${c.name}`).join('\n');

  const prompt = [
    `Extract bookkeeping details from this receipt or invoice image.`,
    `Default currency: ${currency}. Default date if illegible: ${defaultDate}.`,
    `Return ONLY fields matching the JSON schema.`,
    `Available accounts:\n${accountListText || '(none)'}`,
    `Available cost centers:\n${ccListText || '(none)'}`,
    `Rules: amountTotal must be the final grand total paid or billed (positive decimal number). Set mode to "quick_expense" for bills/receipts paid or "quick_income" only if it is clearly money received. Pick the closest account id from the list or empty string if unsure. Never invent a reference number not visible on the document.`,
  ].join('\n\n');

  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      store: false,
      input: [
        {
          type: 'image',
          data: imageBase64,
          mime_type: mimeType as 'image/jpeg' | 'image/png' | 'image/webp',
        },
        {
          type: 'text',
          text: prompt,
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            date: { type: 'string', description: 'YYYY-MM-DD' },
            vendor: { type: 'string' },
            memo: { type: 'string' },
            amountTotal: { type: 'number' },
            reference: { type: 'string' },
            mode: { type: 'string', enum: ['quick_expense', 'quick_income'] },
            suggestedAccountId: { type: 'string' },
            suggestedPaymentAccountId: { type: 'string' },
            suggestedCostCenterId: { type: 'string' },
          },
          required: ['date', 'vendor', 'memo', 'amountTotal', 'reference', 'mode'],
        },
      },
    });

    const parsed = parseJsonObject(interaction.output_text);
    if (!parsed) {
      res.status(502).json({ error: 'Could not read receipt details from this image. Try a clearer photo.' });
      return;
    }

    const amountTotal = Math.max(0, clampNumber(parsed.amountTotal, 0));
    const suggestedAccountId = clampString(parsed.suggestedAccountId, 80);
    const suggestedPaymentAccountId = clampString(parsed.suggestedPaymentAccountId, 80);
    const suggestedCostCenterId = clampString(parsed.suggestedCostCenterId, 80);
    const rawMode = clampString(parsed.mode, 20);

    res.status(200).json({
      date: isIsoDate(parsed.date) ? parsed.date : defaultDate,
      vendor: clampString(parsed.vendor, 100),
      memo: clampString(parsed.memo, 160) || clampString(parsed.vendor, 160),
      amountCents: Math.round(amountTotal * 100),
      reference: clampString(parsed.reference, 60),
      mode: rawMode === 'quick_income' ? 'quick_income' : 'quick_expense',
      suggestedAccountId: accountIds.has(suggestedAccountId) ? suggestedAccountId : '',
      suggestedPaymentAccountId: accountIds.has(suggestedPaymentAccountId) ? suggestedPaymentAccountId : '',
      suggestedCostCenterId: ccIds.has(suggestedCostCenterId) ? suggestedCostCenterId : '',
    });
  } catch (err) {
    handleAiError(res, 'scan-receipt', err, 'Could not scan receipt right now. Please try again.');
  }
}

// Feature #7: AI Fallback for Quick Natural-Language Entry
export async function handleParseEntry(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ai = createAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'AI quick-parse needs GEMINI_API_KEY set in your server environment variables (e.g. Vercel Project Settings → Environment Variables or Settings > Secrets). Use local Apply in the meantime.',
    });
    return;
  }

  const body = parseRequestBody(req);
  const text = clampString(body.text, 400);
  const defaultDate = isIsoDate(body.defaultDate) ? body.defaultDate : new Date().toISOString().slice(0, 10);
  const currency = clampString(body.currency, 8) || 'PHP';
  const accounts = sanitizeAccounts(body.accounts);
  const costCenters = sanitizeCostCenters(body.costCenters);

  if (!text) {
    res.status(400).json({ error: 'Please type a short sentence describing the transaction.' });
    return;
  }

  const accountIds = new Set(accounts.map((a) => a.id));
  const ccIds = new Set(costCenters.map((c) => c.id));
  const accountListText = accounts
    .map((a) => `- id="${a.id}" | ${a.code} ${a.name} (${a.type}${a.isCash ? ', cash' : ''})`)
    .join('\n');
  const ccListText = costCenters.map((c) => `- id="${c.id}" | ${c.code} ${c.name}`).join('\n');

  const prompt = [
    `Convert this bookkeeping sentence into a structured transaction draft (never post it).`,
    `Sentence: "${text}"`,
    `Default date: ${defaultDate}. Currency: ${currency}.`,
    `Available accounts:\n${accountListText || '(none)'}`,
    `Available cost centers:\n${ccListText || '(none)'}`,
    `Rules: mode is "quick_expense", "quick_income", or "payable_payment". amount is a positive decimal number. memo should be a short clean description (e.g. "PLDT Fiber Internet") without repeating the amount, payment account name, or cost center code. Choose categoryAccountId (expense for quick_expense, revenue for quick_income, liability for payable_payment) and paymentAccountId (cash/bank or credit card liability) strictly from the provided ids, or empty string if unclear.`,
  ].join('\n\n');

  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      store: false,
      input: prompt,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            mode: { type: 'string', enum: ['quick_expense', 'quick_income', 'payable_payment'] },
            date: { type: 'string', description: 'YYYY-MM-DD' },
            amount: { type: 'number' },
            memo: { type: 'string' },
            reference: { type: 'string' },
            categoryAccountId: { type: 'string' },
            paymentAccountId: { type: 'string' },
            costCenterId: { type: 'string' },
          },
          required: ['mode', 'date', 'amount', 'memo'],
        },
      },
    });

    const parsed = parseJsonObject(interaction.output_text);
    if (!parsed) {
      res.status(502).json({ error: 'Could not interpret that entry. Try adding an amount and description.' });
      return;
    }

    const modeRaw = clampString(parsed.mode, 24);
    const mode =
      modeRaw === 'quick_income' || modeRaw === 'payable_payment' ? modeRaw : 'quick_expense';
    const amount = Math.max(0, clampNumber(parsed.amount, 0));
    const categoryAccountId = clampString(parsed.categoryAccountId, 80);
    const paymentAccountId = clampString(parsed.paymentAccountId, 80);
    const costCenterId = clampString(parsed.costCenterId, 80);

    res.status(200).json({
      mode,
      date: isIsoDate(parsed.date) ? parsed.date : defaultDate,
      amountCents: Math.round(amount * 100),
      memo: clampString(parsed.memo, 160) || text.slice(0, 160),
      reference: clampString(parsed.reference, 60),
      categoryAccountId: accountIds.has(categoryAccountId) ? categoryAccountId : '',
      paymentAccountId: accountIds.has(paymentAccountId) ? paymentAccountId : '',
      costCenterId: ccIds.has(costCenterId) ? costCenterId : '',
    });
  } catch (err) {
    handleAiError(res, 'parse-entry', err, 'Could not parse entry right now. Use local Apply instead.');
  }
}

// Feature #8: Plain-English Monthly Briefing
export async function handleMonthlyBriefing(req: ApiRequest, res: ApiResponse): Promise<void> {
  const ai = createAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Monthly AI briefing needs GEMINI_API_KEY set in your server environment variables (e.g. Vercel Project Settings → Environment Variables or Settings > Secrets).',
    });
    return;
  }

  const body = parseRequestBody(req);
  const periodLabel = clampString(body.periodLabel, 40) || 'this month';
  const currency = clampString(body.currency, 8) || 'PHP';

  const summary = {
    periodLabel,
    currency,
    totalCash: clampNumber(body.totalCash),
    moneyIn: clampNumber(body.moneyIn),
    moneyOut: clampNumber(body.moneyOut),
    netSavings: clampNumber(body.netSavings),
    savingsRatePct: clampNumber(body.savingsRatePct),
    overdueReceivablesTotal: clampNumber(body.overdueReceivablesTotal),
    overdueReceivablesCount: Math.max(0, Math.round(clampNumber(body.overdueReceivablesCount))),
    overduePayablesTotal: clampNumber(body.overduePayablesTotal),
    overduePayablesCount: Math.max(0, Math.round(clampNumber(body.overduePayablesCount))),
    overBudgetCategories: Array.isArray(body.overBudgetCategories)
      ? body.overBudgetCategories.slice(0, 10).map((s) => clampString(s, 80)).filter(Boolean)
      : [],
    topExpenses: Array.isArray(body.topExpenses)
      ? body.topExpenses.slice(0, 8).map((item) => {
          const o = (item ?? {}) as Record<string, unknown>;
          return { name: clampString(o.name, 60), amount: clampNumber(o.amount) };
        })
      : [],
    unusualSpikes: Array.isArray(body.unusualSpikes)
      ? body.unusualSpikes.slice(0, 6).map((item) => {
          const o = (item ?? {}) as Record<string, unknown>;
          return {
            name: clampString(o.name, 60),
            current: clampNumber(o.current),
            average: clampNumber(o.average),
            ratio: clampNumber(o.ratio),
          };
        })
      : [],
    forecast30DayCash: clampNumber(body.forecast30DayCash),
    forecast90DayCash: clampNumber(body.forecast90DayCash),
    draftCount: Math.max(0, Math.round(clampNumber(body.draftCount))),
    unmatchedBankCount: Math.max(0, Math.round(clampNumber(body.unmatchedBankCount))),
  };

  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      store: false,
      system_instruction:
        'You are a calm, practical plain-English bookkeeping assistant inside a personal and small-business accounting app. Use ONLY the provided numbers. Never invent transactions, percentages, or categories. Keep every sentence short, clear, and free of accounting jargon.',
      input: `Write a concise monthly financial briefing for ${periodLabel} using these real metrics (amounts are already in ${currency} units, not cents):\n${JSON.stringify(summary, null, 2)}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            headline: { type: 'string' },
            highlights: { type: 'array', items: { type: 'string' } },
            watchouts: { type: 'array', items: { type: 'string' } },
            nextSteps: { type: 'array', items: { type: 'string' } },
          },
          required: ['headline', 'highlights', 'watchouts', 'nextSteps'],
        },
      },
    });

    const parsed = parseJsonObject(interaction.output_text);
    if (!parsed) {
      res.status(502).json({ error: 'Could not generate a briefing right now. Please try again.' });
      return;
    }

    const toStringList = (val: unknown, limit: number) =>
      Array.isArray(val)
        ? val.slice(0, limit).map((s) => clampString(s, 220)).filter(Boolean)
        : [];

    res.status(200).json({
      headline: clampString(parsed.headline, 220) || `${periodLabel} summary ready.`,
      highlights: toStringList(parsed.highlights, 4),
      watchouts: toStringList(parsed.watchouts, 4),
      nextSteps: toStringList(parsed.nextSteps, 3),
    });
  } catch (err) {
    handleAiError(res, 'monthly-briefing', err, 'Could not generate monthly briefing right now. Please try again.');
  }
}
