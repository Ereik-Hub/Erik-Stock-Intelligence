import type { IncomingMessage, ServerResponse } from 'http';
import { app } from '../server.ts';
import { ensureUniverseLoaded } from '../server/universeRegistry.ts';

let warmed = false;

export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (!warmed) {
    warmed = true;
    ensureUniverseLoaded().catch(() => {});
  }
  if (req.url && req.url.startsWith('/api/index')) {
    const stripped = req.url.slice('/api/index'.length);
    req.url = stripped ? `/api${stripped.startsWith('/') ? '' : '/'}${stripped}` : '/api/health';
  }
  return app(req as never, res as never);
}
