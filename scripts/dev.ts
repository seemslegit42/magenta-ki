#!/usr/bin/env bun
/**
 * Full-stack local runner. `bun run dev` / `bun run start` spawn:
 *   Go API  (8080) + Hono gateway (4201) + Angular (3000, next free if taken)
 * `bun run serve:ssr:app` (after `bun run build`) uses dist/ instead of ng serve.
 *
 * Go and Hono both read PORT; this script gives each its own value.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const SSR_MODE = process.argv.includes('--ssr');

const GO_PORT = Number(process.env['GO_PORT'] || 8080);
const HONO_PORT = Number(process.env['HONO_PORT'] || 4201);
const WEB_PORT_PREFERRED = Number(process.env['PORT'] || 3000);

const GO_URL = `http://127.0.0.1:${GO_PORT}`;
const HONO_URL = `http://127.0.0.1:${HONO_PORT}`;

type Child = ReturnType<typeof spawn>;
const spawned: Child[] = [];
let shuttingDown = false;

function log(msg: string): void {
  console.log(`[dev] ${msg}`);
}

async function jsonGet(url: string): Promise<{ ok: boolean; body: string }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(800) });
    const body = await res.text();
    return { ok: res.ok, body };
  } catch {
    return { ok: false, body: '' };
  }
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '0.0.0.0');
  });
}

async function pickWebPort(preferred: number): Promise<number> {
  const candidates = [preferred, 4200, 4000, 5173, 3010];
  for (const port of candidates) {
    if (port === GO_PORT || port === HONO_PORT) continue;
    const { ok, body } = await jsonGet(`http://127.0.0.1:${port}/`);
    if (ok && (body.includes('Λ Ξ V O S') || body.includes('app-root'))) {
      return port;
    }
    if (await isPortFree(port)) {
      return port;
    }
  }
  throw new Error(`No free web port. Tried ${candidates.join(', ')}. Set PORT to an open port.`);
}

async function waitFor(
  label: string,
  url: string,
  check: (body: string, ok: boolean) => boolean,
  ms: number,
): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const { ok, body } = await jsonGet(url);
    if (check(body, ok)) return;
    await Bun.sleep(400);
  }
  throw new Error(`${label} did not become ready at ${url} within ${ms}ms`);
}

function spawnLogged(
  name: string,
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd = ROOT,
): Child {
  log(`${name}  ${command} ${args.join(' ')}`);
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: 'inherit',
  });
  spawned.push(child);
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    log(`${name} exited code=${code} signal=${signal ?? ''}`);
    shutdown(code ?? 1);
  });
  return child;
}

function shutdown(code = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of spawned) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => process.exit(code), 300).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function ensureGo(): Promise<void> {
  const health = await jsonGet(`${GO_URL}/health`);
  if (health.ok && health.body.includes('healthy')) {
    log(`go    ${GO_URL}/health  (already running)`);
    return;
  }
  if (!(await isPortFree(GO_PORT))) {
    throw new Error(`:${GO_PORT} is occupied by something that is not the Go API. Free it or set GO_PORT.`);
  }
  const goDir = join(ROOT, 'go');
  spawnLogged('go   ', 'go', ['run', './cmd/server'], { ...process.env, PORT: String(GO_PORT) }, goDir);
  await waitFor('go', `${GO_URL}/health`, (body, ok) => ok && body.includes('healthy'), 20_000);
  log(`go    ${GO_URL}/health`);
}

async function ensureHono(): Promise<void> {
  const health = await jsonGet(`${HONO_URL}/api/health`);
  if (health.ok && health.body.includes('verdigris-webos-ssr')) {
    log(`hono  ${HONO_URL}/api/health  (already running)`);
    return;
  }
  if (!(await isPortFree(HONO_PORT))) {
    throw new Error(`:${HONO_PORT} is occupied by something that is not Hono. Free it or set HONO_PORT.`);
  }
  spawnLogged('hono ', 'bun', ['run', 'src/server.hono.ts'], {
    ...process.env,
    PORT: String(HONO_PORT),
    GO_BACKEND_URL: GO_URL,
  });
  await waitFor(
    'hono',
    `${HONO_URL}/api/health`,
    (body, ok) => ok && body.includes('verdigris-webos-ssr'),
    20_000,
  );
  log(`hono  ${HONO_URL}/api/health`);
}

async function ensureWeb(webPort: number): Promise<void> {
  const origin = `http://127.0.0.1:${webPort}`;
  const page = await jsonGet(`${origin}/`);
  if (page.ok && (page.body.includes('Λ Ξ V O S') || page.body.includes('app-root'))) {
    log(`web   ${origin}/  (already running)`);
    return;
  }

  const env = {
    ...process.env,
    PORT: String(webPort),
    GO_BACKEND_URL: GO_URL,
    HONO_GATEWAY_URL: HONO_URL,
  };

  if (SSR_MODE) {
    const entry = join(ROOT, 'dist/app/server/server.mjs');
    if (!existsSync(entry)) {
      throw new Error('dist/app/server/server.mjs missing. Run `bun run build` first.');
    }
    spawnLogged('web  ', 'bun', ['run', '--bun', entry], env);
  } else {
    spawnLogged(
      'web  ',
      'bunx',
      ['ng', 'serve', '--port', String(webPort), '--host', '0.0.0.0', '--proxy-config', 'proxy.conf.json'],
      env,
    );
  }

  await waitFor(
    'web',
    `${origin}/`,
    (body, ok) => ok && (body.includes('Λ Ξ V O S') || body.includes('app-root') || body.includes('<html')),
    120_000,
  );
  log(`web   ${origin}/`);
}

const webPort = await pickWebPort(WEB_PORT_PREFERRED);
await ensureGo();
await ensureHono();
await ensureWeb(webPort);

const ready = `http://127.0.0.1:${webPort}/`;
log(`ready ${ready}`);
log(`      API ${GO_URL}/health  gateway ${HONO_URL}/api/health`);

if (spawned.length === 0) {
  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  });
  process.exit(0);
}

await new Promise<void>(() => {
  /* keep parent alive while children run */
});
