import type { IncomingMessage, ServerResponse } from 'http';
import { app } from '../server/app.js';
import { ensureUniverseLoaded } from '../server/universeRegistry.js';

let warmed = false;

export default function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    if (!warmed) {
      warmed = true;
      ensureUniverseLoaded().catch(() => {});
    }

    if (req.url && req.url.startsWith('/api/index')) {
      const rest = req.url.slice('/api/index'.length);
      if (!rest || rest.startsWith('?')) {
        req.url = `/api/health${rest}`;
      } else {
        req.url = `/api${rest.startsWith('/') ? '' : '/'}${rest}`;
      }
    }

    return app(req as never, res as never);
  } catch (err) {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Serverless API handler error.',
        }),
      );
    }
    return undefined;
  }
}
