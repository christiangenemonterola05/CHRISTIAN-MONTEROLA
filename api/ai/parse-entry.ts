import { ensurePost, handleParseEntry, type ApiRequest, type ApiResponse } from './_shared.js';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (!ensurePost(req, res)) return;
  await handleParseEntry(req, res);
}
