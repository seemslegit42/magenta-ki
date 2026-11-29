// Minimal SSR entry point for Angular compilation
// This file is used by Angular build system for SSR
// The full server with Hono handlers is in server.hono.ts (run by Bun directly)

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AngularNodeAppEngine, isMainModule } from '@angular/ssr/node';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serveStatic } from '@hono/node-server/serve-static';

// Create a minimal Hono app for Angular SSR compilation
const app = new Hono();

// Only include middleware and static files needed for SSR
app.use('*', cors());

const __dirname = dirname(fileURLToPath(import.meta.url));
const browserDistFolder = join(__dirname, '../browser');

// Serve static assets
app.use('/assets/*', serveStatic({ root: browserDistFolder }));
app.use('/*.ico', serveStatic({ root: browserDistFolder }));
app.use('/*.png', serveStatic({ root: browserDistFolder }));
app.use('/*.jpg', serveStatic({ root: browserDistFolder }));
app.use('/*.svg', serveStatic({ root: browserDistFolder }));
app.use('/*.webp', serveStatic({ root: browserDistFolder }));
app.use('/*.json', serveStatic({ root: browserDistFolder }));
app.use('/*.txt', serveStatic({ root: browserDistFolder }));
app.use('/*.xml', serveStatic({ root: browserDistFolder }));

// Serve index.html for SPA routes
app.get('*', serveStatic({ path: join(browserDistFolder, 'index.html') }));

// Fallback to Angular SSR for any unmatched routes
let angularApp: AngularNodeAppEngine | null = null;
function getAngularApp(): AngularNodeAppEngine {
  if (!angularApp) {
    angularApp = new AngularNodeAppEngine({
      allowedHosts: ['*'],
      trustProxyHeaders: true,
    });
  }
  return angularApp;
}

app.all('*', async (c) => {
  const angular = getAngularApp();
  const response = await angular.handle(c.req.raw);
  if (response) {
    c.res = new Response(response.body, {
      status: response.status,
      headers: response.headers,
    });
    return;
  }
  const notFoundResponse = c.notFound();
  if (notFoundResponse instanceof Promise) {
    c.res = await notFoundResponse;
  } else {
    c.res = notFoundResponse;
  }
});

export { app };