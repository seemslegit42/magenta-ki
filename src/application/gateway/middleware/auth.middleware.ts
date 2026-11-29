/**
 * Gateway Authentication & Authorization Middleware
 * Integrates Zero-Trust Gateway Security Engine with Hono
 */

import type { Context, Next } from 'hono';
import type {
  GatewaySecurityEngine,
  VerifiedIdentity,
  RateLimitConfig,
  SSRFCheckResult,
} from '../../../../domain/gateway/index.js';
import { createErrorResponse } from '../../../../application/common/dtos/base.js';

export interface AuthenticatedContext {
  readonly identity: VerifiedIdentity;
  readonly rateLimit: {
    readonly limit: number;
    readonly remaining: number;
    readonly reset: number;
  };
}

declare module 'hono' {
  interface ContextVariableMap {
    authenticated: AuthenticatedContext;
  }
}

export function createAuthMiddleware(engine: GatewaySecurityEngine, expectedAudience: string) {
  return async (c: Context, next: Next) => {
    const authHeader = c.req.header('Authorization');

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      const metadata = await engine.discoverResourceMetadata(new URL(c.req.url).origin);
      return c.json(
        createErrorResponse({
          code: 'UNAUTHORIZED',
          message: 'Missing or invalid Authorization header',
          statusCode: 401,
          timestamp: new Date().toISOString(),
        }),
        401,
        { 'WWW-Authenticate': `Bearer resource_metadata="${metadata.resource}"` },
      );
    }

    const token = authHeader.slice(7);
    const result = await engine.verifyBearerToken(token, expectedAudience);

    if (!result.ok) {
      const metadata = await engine.discoverResourceMetadata(new URL(c.req.url).origin);
      return c.json(
        createErrorResponse({
          code: result.error.code,
          message: result.error.message,
          statusCode: 401,
          timestamp: new Date().toISOString(),
        }),
        401,
        {
          'WWW-Authenticate': `Bearer resource_metadata="${metadata.resource}", error="${result.error.code}"`,
        },
      );
    }

    // Check rate limit for authenticated user
    const rateLimitResult = await engine.checkRateLimit(`user:${result.identity.userId}`);
    if (!result.ok) {
      return c.json(
        createErrorResponse({
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Rate limit exceeded',
          statusCode: 429,
          timestamp: new Date().toISOString(),
        }),
        429,
        {
          'X-RateLimit-Limit': result.limit.toString(),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': result.resetEpochSeconds.toString(),
          'Retry-After': (result.retryAfterSeconds ?? 60).toString(),
        },
      );
    }

    // Attach authenticated context
    c.set('authenticated', {
      identity: result.identity,
      rateLimit: {
        limit: result.limit,
        remaining: result.remaining,
        reset: result.resetEpochSeconds,
      },
    });

    // Set rate limit headers
    c.res.headers.set('X-RateLimit-Limit', result.limit.toString());
    c.res.headers.set('X-RateLimit-Remaining', result.remaining.toString());
    c.res.headers.set('X-RateLimit-Reset', result.resetEpochSeconds.toString());

    await next();
  };
}

export function createRequireScopesMiddleware(
  engine: GatewaySecurityEngine,
  requiredScopes: readonly string[],
) {
  return async (c: Context, next: Next) => {
    const auth = c.get('authenticated');
    if (!auth) {
      return c.json(
        createErrorResponse({
          code: 'UNAUTHORIZED',
          message: 'Authentication required',
          statusCode: 401,
          timestamp: new Date().toISOString(),
        }),
        401,
      );
    }

    const hasAllScopes = requiredScopes.every((scope) => auth.identity.scopes.includes(scope));
    if (!hasAllScopes) {
      return c.json(
        createErrorResponse({
          code: 'FORBIDDEN',
          message: `Required scopes: ${requiredScopes.join(', ')}`,
          statusCode: 403,
          timestamp: new Date().toISOString(),
        }),
        403,
      );
    }

    await next();
  };
}

export function createRateLimitMiddleware(engine: GatewaySecurityEngine, config: RateLimitConfig) {
  return async (c: Context, next: Next) => {
    const ip = c.req.header('x-forwarded-for') ?? c.req.header('x-real-ip') ?? 'unknown';
    const bucketKey = `ip:${ip}:${c.req.method}:${new URL(c.req.url).pathname}`;

    const result = await engine.checkRateLimit(bucketKey, config);

    if (!result.ok) {
      return c.json(
        createErrorResponse({
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Rate limit exceeded',
          statusCode: 429,
          timestamp: new Date().toISOString(),
        }),
        429,
        {
          'X-RateLimit-Limit': result.limit.toString(),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': result.resetEpochSeconds.toString(),
          'Retry-After': (result.retryAfterSeconds ?? 60).toString(),
        },
      );
    }

    c.res.headers.set('X-RateLimit-Limit', result.limit.toString());
    c.res.headers.set('X-RateLimit-Remaining', result.remaining.toString());
    c.res.headers.set('X-RateLimit-Reset', result.resetEpochSeconds.toString());

    await next();
  };
}

export function createSSRFMiddleware(engine: GatewaySecurityEngine, allowLoopback = false) {
  return async (c: Context, next: Next) => {
    // Check outbound URLs in request body
    try {
      const body = await c.req.json();
      if (body && typeof body === 'object') {
        const urls = extractUrls(body);
        for (const url of urls) {
          const result = engine.validateOutboundUrl(url, allowLoopback);
          if (!result.ok) {
            return c.json(
              createErrorResponse({
                code: 'SSRF_BLOCKED',
                message: result.error.message,
                statusCode: 400,
                timestamp: new Date().toISOString(),
              }),
              400,
            );
          }
        }
      }
    } catch {
      // Body not JSON or empty, skip SSRF check
    }

    await next();
  };
}

function extractUrls(obj: Record<string, unknown>): string[] {
  const urls: string[] = [];
  for (const value of Object.values(obj)) {
    if (typeof value === 'string' && (value.startsWith('http://') || value.startsWith('https://'))) {
      urls.push(value);
    } else if (typeof value === 'object' && value !== null) {
      urls.push(...extractUrls(value as Record<string, unknown>));
    }
  }
  return urls;
}
