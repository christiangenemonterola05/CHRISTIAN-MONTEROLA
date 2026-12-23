import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  handleMonthlyBriefing,
  handleParseEntry,
  handleScanReceipt,
} from './api/ai/_shared.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '10mb' }));
app.use((err: unknown, _req: Request, res: Response, next: express.NextFunction) => {
  if (typeof err === 'object' && err !== null && (err as { type?: string }).type === 'entity.too.large') {
    res.status(413).json({ error: 'Image is too large. Please try a smaller photo.' });
    return;
  }
  next(err);
});

app.post('/api/ai/scan-receipt', (req: Request, res: Response) => {
  void handleScanReceipt(req, res);
});

app.post('/api/ai/parse-entry', (req: Request, res: Response) => {
  void handleParseEntry(req, res);
});

app.post('/api/ai/monthly-briefing', (req: Request, res: Response) => {
  void handleMonthlyBriefing(req, res);
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GitBooks server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
