import { ensurePost, handleMonthlyBriefing, type ApiRequest, type ApiResponse } from './_shared.js';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (!ensurePost(req, res)) return;
  await handleMonthlyBriefing(req, res);
}
