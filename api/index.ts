import type { IncomingMessage, ServerResponse } from 'http';
import { createApp, type ServerStateOptions } from '../server.js';

/**
 * Creates a Vercel-compatible Node.js Serverless Function handler that reuses
 * the existing Express application from `server.ts` (`createApp()`).
 *
 * Uses explicit `.js` ESM specifier (`../server.js`) so when `@vercel/node`
 * compiles TypeScript to `/var/task/api/index.js` and `/var/task/server.js` under
 * `"type": "module"`, Node.js native ESM resolves `/var/task/server.js` cleanly.
 */
export function createVercelHandler(options?: ServerStateOptions) {
  const app = createApp(options);

  return function vercelApiHandler(req: IncomingMessage, res: ServerResponse) {
    const rawUrl = req.url || '/';
    if (
      rawUrl !== '/api' &&
      !rawUrl.startsWith('/api/') &&
      !rawUrl.startsWith('/api?')
    ) {
      req.url = `/api${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
    }
    return app(req, res);
  };
}

const handler = createVercelHandler();

export default handler;
