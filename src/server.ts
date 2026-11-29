// Minimal SSR entry point for Angular compilation
// This file is used by Angular build system for SSR
// The full server with Hono handlers is in server.hono.ts (run by Bun directly)

import '@angular/compiler';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import { Hono } from 'hono';
import { cors } from 'hono/cors';

const GO_BACKEND_URL = process.env['GO_BACKEND_URL'] || 'http://127.0.0.1:8080';
const HONO_GATEWAY_URL = process.env['HONO_GATEWAY_URL'] || 'http://127.0.0.1:4201';

const HONO_OWNED_PREFIXES = [
  '/api/feedback',
  '/api/integrations',
  '/api/uat',
  '/api/ai/',
  '/api/telemetry',
  '/api/health',
  '/api/cicd',
];

function isHonoOwnedPath(path: string): boolean {
  const pathname = path.split('?')[0] ?? path;
  return HONO_OWNED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`) || pathname.startsWith(prefix),
  );
}

async function proxyUpstream(
  req: IncomingMessage,
  res: ServerResponse,
  origin: string,
): Promise<boolean> {
  const path = req.url ?? '/';
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') {
      headers.set(key, value);
    }
  }
  headers.delete('host');

  const chunks: Buffer[] = [];
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    await new Promise<void>((resolve, reject) => {
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', resolve);
      req.on('error', reject);
    });
  }

  const upstreamRes = await fetch(`${origin}${path}`, {
    method: req.method,
    headers,
    body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
  });
  const body = Buffer.from(await upstreamRes.arrayBuffer());
  res.statusCode = upstreamRes.status;
  upstreamRes.headers.forEach((value, key) => {
    if (key === 'transfer-encoding' || key === 'connection') {
      return;
    }
    res.setHeader(key, value);
  });
  res.end(body);
  return true;
}

async function proxyApi(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const path = req.url ?? '/';
  const isHealth = path === '/health' || path.startsWith('/health?');
  const isApi = path.startsWith('/api/');
  if (!isHealth && !isApi) {
    return false;
  }

  if (isApi && isHonoOwnedPath(path)) {
    try {
      return await proxyUpstream(req, res, HONO_GATEWAY_URL);
    } catch {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Hono gateway unavailable' }));
      return true;
    }
  }

  return proxyUpstream(req, res, GO_BACKEND_URL);
}

const app = new Hono();
app.use('*', cors());

const angularApp = new AngularNodeAppEngine({
  allowedHosts: ['*'],
  trustProxyHeaders: true,
});

const clientIndexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Λ Ξ V O S - Enterprise WebOS</title>
  <base href="/">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Enterprise WebOS Desktop Shell">
  <link rel="icon" type="image/x-icon" href="favicon.ico">
  <link rel="stylesheet" href="/styles.css">
  <script type="module" src="/@vite/client"></script>
</head>
<body class="bg-[#0E1015] text-[#F5FFFA] select-none">
  <app-root></app-root>
  <script type="module" src="/polyfills.js"></script>
  <script type="module" src="/main.js"></script>
</body>
</html>`;

function isDocumentRequest(url: string | undefined): boolean {
  if (!url) return true;
  const path = url.split('?')[0] ?? '/';
  return (
    path === '/' ||
    path === '/index.html' ||
    path === '/uat' ||
    path === '/feedback' ||
    path.startsWith('/uat/') ||
    path.startsWith('/feedback/')
  );
}

export { app };

export const reqHandler = createNodeRequestHandler(async (req, res, next) => {
  try {
    if (await proxyApi(req, res)) {
      return;
    }
    const response = await angularApp.handle(req);
    if (response) {
      await writeResponseToNodeResponse(response, res);
      return;
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && isDocumentRequest(req.url)) {
      await writeResponseToNodeResponse(
        new Response(clientIndexHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
        res,
      );
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
});

export default reqHandler;
