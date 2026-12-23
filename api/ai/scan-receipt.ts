import { ensurePost, handleScanReceipt, type ApiRequest, type ApiResponse } from './_shared.js';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (!ensurePost(req, res)) return;
  await handleScanReceipt(req, res);
}
