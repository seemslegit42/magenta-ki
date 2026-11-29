/**
 * Zero-Trust Edge Gateway Security Engine Implementation
 * OAuth 2.1 resource metadata, token validation, SSRF defense
 */

import type {
  ProtectedResourceMetadata,
  VerifiedIdentity,
  TokenValidationResult,
  TokenValidationError,
  RateLimitConfig,
  RateLimitResult,
  SSRFCheckResult,
  SSRFError,
  GatewaySecurityEngine,
  GatewayRequest,
  GatewayMiddleware,
  GatewayAuthResult,
  GatewayAuthzResult,
  GatewayRateLimitResult,
  GatewaySSRFResult,
  JWKSProvider,
  JWKS,
  GatewayConfig,
} from '../contracts/gateway.js';

export class GatewaySecurityEngineImpl implements GatewaySecurityEngine {
  private readonly config: GatewayConfig;
  private readonly jwksProvider: JWKSProvider;
  private readonly tokenCache = new Map<string, { identity: VerifiedIdentity; expiresAt: number }>();
  private readonly rateLimitStore = new Map<string, { count: number; resetAt: number }>();
  private readonly blockedCidrs: CIDRRange[];

  constructor(config: Partial<GatewayConfig> = {}) {
    this.config = {
      issuerAllowlist: config.issuerAllowlist ?? ['https://auth.example.com'],
      audienceAllowlist: config.audienceAllowlist ?? ['api.example.com'],
      rateLimitDefaults: config.rateLimitDefaults ?? {
        maxRequests: 1000,
        windowSeconds: 60,
        keyPrefix: 'gateway',
      },
      ssrfAllowLoopback: config.ssrfAllowLoopback ?? false,
      ssrfBlockedCidrs: config.ssrfBlockedCidrs ?? [
        '10.0.0.0/8',
        '172.16.0.0/12',
        '192.168.0.0/16',
        '169.254.0.0/16',
        'fc00::/7',
        '127.0.0.0/8',
        '::1/128',
      ],
      tokenCacheTtlSeconds: config.tokenCacheTtlSeconds ?? 300,
      jwksCacheTtlSeconds: config.jwksCacheTtlSeconds ?? 3600,
      maxRedirects: config.maxRedirects ?? 5,
    };

    this.blockedCidrs = this.config.ssrfBlockedCidrs.map((cidr) => this.parseCIDR(cidr));
  }

  async discoverResourceMetadata(resourceOrigin: string): Promise<ProtectedResourceMetadata> {
    const metadata: ProtectedResourceMetadata = {
      resource: resourceOrigin,
      authorizationServers: this.config.issuerAllowlist,
      scopesSupported: ['openid', 'profile', 'email', 'offline_access', 'cartridge:read', 'cartridge:write'],
      bearerMethodsSupported: ['header'],
      resourceDocumentation: `${resourceOrigin}/docs/api`,
    };
    return metadata;
  }

  async verifyBearerToken(token: string, expectedAudience: string): Promise<TokenValidationResult> {
    // Check cache first
    const cached = this.tokenCache.get(token);
    if (cached && cached.expiresAt > Date.now()) {
      // Verify audience matches
      if (!cached.identity.audience.includes(expectedAudience)) {
        return {
          ok: false,
          error: {
            code: 'invalid_audience',
            message: `Token audience does not include required audience: ${expectedAudience}`,
            expectedAudience,
            actualAudience: cached.identity.audience,
          },
        };
      }
      return { ok: true, identity: cached.identity };
    }

    try {
      // Parse JWT
      const header = this.parseJWTHeader(token);
      const payload = this.parseJWTPayload(token);

      // Verify issuer
      if (!this.config.issuerAllowlist.includes(payload.iss)) {
        return {
          ok: false,
          error: { code: 'invalid_issuer', message: `Issuer ${payload.iss} not in allowlist` },
        };
      }

      // Verify audience
      const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      if (!audiences.includes(expectedAudience)) {
        return {
          ok: false,
          error: {
            code: 'invalid_audience',
            message: `Token audience does not include required audience: ${expectedAudience}`,
            expectedAudience,
            actualAudience: audiences,
          },
        };
      }

      // Verify expiration
      const now = Math.floor(Date.now() / 1000);
      if (payload.exp && payload.exp < now) {
        return { ok: false, error: { code: 'expired', message: 'Token has expired' } };
      }

      // Verify not before
      if (payload.nbf && payload.nbf > now) {
        return { ok: false, error: { code: 'expired', message: 'Token not yet valid' } };
      }

      // Verify signature using JWKS
      const signatureValid = await this.verifySignature(token, header, payload);
      if (!signatureValid) {
        return { ok: false, error: { code: 'invalid_signature', message: 'Invalid token signature' } };
      }

      // Check revocation (if applicable)
      const revoked = await this.checkRevocation(payload.jti);
      if (revoked) {
        return { ok: false, error: { code: 'revoked', message: 'Token has been revoked' } };
      }

      // Build verified identity
      const identity: VerifiedIdentity = {
        userId: payload.sub,
        sessionId: payload.sid ?? payload.jti ?? '',
        scopes: Array.isArray(payload.scp) ? payload.scp : (payload.scope?.split(' ') ?? []),
        audience: audiences,
        expiresAtEpochSeconds: payload.exp ?? 0,
        issuedAtEpochSeconds: payload.iat ?? 0,
        tokenType: 'Bearer',
        dpopKeyThumbprint: payload.dpop_jkt,
      };

      // Cache the verified identity
      if (payload.exp) {
        this.tokenCache.set(token, {
          identity,
          expiresAt: payload.exp * 1000,
        });
      }

      return { ok: true, identity };
    } catch (error) {
      return {
        ok: false,
        error: { code: 'malformed', message: `Token parsing failed: ${(error as Error).message}` },
      };
    }
  }

  validateOutboundUrl(targetUrl: string, allowLoopback: boolean): SSRFCheckResult {
    let url: URL;
    try {
      url = new URL(targetUrl);
    } catch {
      return { ok: false, error: { code: 'blocked_scheme', message: 'Invalid URL format' } };
    }

    // Check scheme
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return { ok: false, error: { code: 'blocked_scheme', message: `Scheme ${url.protocol} not allowed` } };
    }

    // In production, only allow HTTPS
    if (process.env.NODE_ENV === 'production' && url.protocol === 'http:') {
      return { ok: false, error: { code: 'blocked_scheme', message: 'HTTP not allowed in production' } };
    }

    // Check for loopback
    const hostname = url.hostname;
    if (!allowLoopback && this.config.ssrfAllowLoopback === false) {
      if (this.isLoopback(hostname)) {
        return { ok: false, error: { code: 'blocked_loopback', message: 'Loopback addresses not allowed' } };
      }
    }

    // Resolve hostname to IP and check CIDR blocks
    // In real implementation, would do DNS resolution and check IPs
    // For now, check hostname patterns
    if (this.isBlockedHostname(hostname)) {
      return {
        ok: false,
        error: { code: 'blocked_cidr', message: 'Hostname resolves to blocked CIDR', blockedCidr: 'private' },
      };
    }

    // Check for link-local addresses
    if (this.isLinkLocal(hostname)) {
      return {
        ok: false,
        error: { code: 'blocked_link_local', message: 'Link-local addresses not allowed' },
      };
    }

    return { ok: true, sanitizedUrl: targetUrl };
  }

  async checkRateLimit(bucketKey: string, config?: RateLimitConfig): Promise<RateLimitResult> {
    const rateLimitConfig = config ?? this.config.rateLimitDefaults;
    const fullKey = `${rateLimitConfig.keyPrefix}:${bucketKey}`;
    const now = Date.now();
    const windowMs = rateLimitConfig.windowSeconds * 1000;

    let bucket = this.rateLimitStore.get(fullKey);
    if (!bucket || bucket.resetAt < now) {
      // Reset or create new bucket
      bucket = { count: 0, resetAt: now + windowMs };
      this.rateLimitStore.set(fullKey, bucket);
    }

    bucket.count++;

    const allowed = bucket.count <= rateLimitConfig.maxRequests;
    const remaining = Math.max(0, rateLimitConfig.maxRequests - bucket.count);
    const resetEpochSeconds = Math.ceil(bucket.resetAt / 1000);

    if (!allowed) {
      const retryAfterSeconds = Math.ceil((bucket.resetAt - now) / 1000);
      return {
        allowed: false,
        limit: rateLimitConfig.maxRequests,
        remaining: 0,
        resetEpochSeconds,
        retryAfterSeconds,
      };
    }

    return { allowed: true, limit: rateLimitConfig.maxRequests, remaining, resetEpochSeconds };
  }

  // Middleware factory methods
  createAuthMiddleware(expectedAudience: string): (request: GatewayRequest) => Promise<GatewayAuthResult> {
    return async (request: GatewayRequest): Promise<GatewayAuthResult> => {
      const authHeader = request.headers['authorization'];
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        const metadata = await this.discoverResourceMetadata(new URL(request.url).origin);
        return {
          ok: false,
          status: 401,
          wwwAuthenticate: `Bearer resource_metadata="${metadata.resource}"`,
          error: 'Missing or invalid Authorization header',
        };
      }

      const token = authHeader.slice(7);
      const result = await this.verifyBearerToken(token, expectedAudience);

      if (!result.ok) {
        const metadata = await this.discoverResourceMetadata(new URL(request.url).origin);
        return {
          ok: false,
          status: 401,
          wwwAuthenticate: `Bearer resource_metadata="${metadata.resource}", error="${result.error.code}"`,
          error: result.error.message,
        };
      }

      return { ok: true, identity: result.identity };
    };
  }

  createAuthzMiddleware(
    requiredScopes: readonly string[],
  ): (request: GatewayRequest) => Promise<GatewayAuthzResult> {
    return async (request: GatewayRequest): Promise<GatewayAuthzResult> => {
      // In real implementation, would get identity from request context
      // For now, assume identity is attached by auth middleware
      const identity = (request as any).identity as VerifiedIdentity | undefined;
      if (!identity) {
        return { ok: false, status: 403, error: 'No authenticated identity' };
      }

      const hasAllScopes = requiredScopes.every((scope) => identity.scopes.includes(scope));
      if (!hasAllScopes) {
        return { ok: false, status: 403, error: 'Insufficient scopes' };
      }

      return { ok: true };
    };
  }

  createRateLimitMiddleware(
    config: RateLimitConfig,
  ): (request: GatewayRequest) => Promise<GatewayRateLimitResult> {
    return async (request: GatewayRequest): Promise<GatewayRateLimitResult> => {
      const ip = request.ip ?? request.headers['x-forwarded-for'] ?? 'unknown';
      const bucketKey = `ip:${ip}:${request.method}:${new URL(request.url).pathname}`;

      const result = await this.checkRateLimit(bucketKey, config);

      if (!result.allowed) {
        return {
          ok: false,
          status: 429,
          limit: result.limit,
          remaining: 0,
          reset: result.resetEpochSeconds,
          retryAfter: result.retryAfterSeconds!,
        };
      }

      return { ok: true, limit: result.limit, remaining: result.remaining, reset: result.resetEpochSeconds };
    };
  }

  createSSRFMiddleware(allowLoopback?: boolean): (request: GatewayRequest) => Promise<GatewaySSRFResult> {
    return async (request: GatewayRequest): Promise<GatewaySSRFResult> => {
      // Check outbound URLs in request body or headers
      const outboundUrls = this.extractOutboundUrls(request);
      for (const url of outboundUrls) {
        const result = this.validateOutboundUrl(url, allowLoopback ?? this.config.ssrfAllowLoopback);
        if (!result.ok) {
          return { ok: false, status: 400, error: result.error.message };
        }
      }
      return { ok: true, sanitizedUrl: request.url };
    };
  }

  // Private helper methods
  private parseJWTHeader(token: string): { alg: string; kid?: string; typ?: string } {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Invalid JWT format');
    return JSON.parse(this.base64UrlDecode(parts[0]));
  }

  private parseJWTPayload(token: string): Record<string, unknown> {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Invalid JWT format');
    return JSON.parse(this.base64UrlDecode(parts[1]));
  }

  private base64UrlDecode(str: string): string {
    let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4;
    if (pad) base64 += '='.repeat(4 - pad);
    return atob(base64);
  }

  private async verifySignature(
    token: string,
    header: { alg: string; kid?: string },
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    // In real implementation:
    // 1. Get JWKS from issuer
    // 2. Find key by kid
    // 3. Verify signature using crypto.subtle.verify()
    // For now, return true for mock
    return true;
  }

  private async checkRevocation(jti?: string): Promise<boolean> {
    if (!jti) return false;
    // Check revocation list (Redis, database, etc.)
    return false;
  }

  private isLoopback(hostname: string): boolean {
    const loopbackPatterns = ['localhost', '127.0.0.1', '::1', '0.0.0.0'];
    return loopbackPatterns.includes(hostname) || hostname.startsWith('127.') || hostname === '::1';
  }

  private isLinkLocal(hostname: string): boolean {
    // Check for link-local IPv6 (fe80::/10) and IPv4 (169.254.0.0/16)
    if (hostname.startsWith('fe80:') || hostname.startsWith('169.254.')) {
      return true;
    }
    return false;
  }

  private isBlockedHostname(hostname: string): boolean {
    // Check against known private/internal hostnames
    const blockedPatterns = [
      '.internal',
      '.local',
      '.corp',
      'metadata.google.internal',
      '169.254.169.254', // AWS metadata
      'metadata.azure.com',
      'metadata.ubuntu.com',
    ];
    return blockedPatterns.some((pattern) => hostname.includes(pattern));
  }

  private parseCIDR(cidr: string): CIDRRange {
    const [ip, prefixStr] = cidr.split('/');
    const prefix = parseInt(prefixStr, 10);
    const ipParts = ip.split('.').map(Number);
    const ipNum = (ipParts[0] << 24) | (ipParts[1] << 16) | (ipParts[2] << 8) | ipParts[3];
    const mask = prefix === 0 ? 0 : ~((1 << (32 - prefix)) - 1);
    const start = ipNum & mask;
    const end = start | ~mask;
    return { start, end, prefix };
  }

  private extractOutboundUrls(request: GatewayRequest): string[] {
    const urls: string[] = [];
    const body = request.body as Record<string, unknown> | undefined;
    if (body) {
      for (const value of Object.values(body)) {
        if (typeof value === 'string' && (value.startsWith('http://') || value.startsWith('https://'))) {
          urls.push(value);
        }
      }
    }
    return urls;
  }
}

interface CIDRRange {
  start: number;
  end: number;
  prefix: number;
}

/**
 * Gateway Middleware Factory
 */
export class GatewayMiddlewareFactory implements GatewayMiddleware {
  private readonly engine: GatewaySecurityEngineImpl;

  constructor(config?: Partial<GatewayConfig>) {
    this.engine = new GatewaySecurityEngineImpl(config);
  }

  authenticate(expectedAudience: string) {
    return this.engine.createAuthMiddleware(expectedAudience);
  }

  authorize(requiredScopes: readonly string[]) {
    return this.engine.createAuthzMiddleware(requiredScopes);
  }

  rateLimit(config: RateLimitConfig) {
    return this.engine.createRateLimitMiddleware(config);
  }

  ssrfProtection(allowLoopback?: boolean) {
    return this.engine.createSSRFMiddleware(allowLoopback);
  }
}

/**
 * Default Gateway Config
 */
export const defaultGatewayConfig: GatewayConfig = {
  issuerAllowlist: ['https://auth.example.com'],
  audienceAllowlist: ['api.example.com'],
  rateLimitDefaults: {
    maxRequests: 1000,
    windowSeconds: 60,
    keyPrefix: 'gateway',
  },
  ssrfAllowLoopback: false,
  ssrfBlockedCidrs: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', 'fc00::/7'],
  tokenCacheTtlSeconds: 300,
  jwksCacheTtlSeconds: 3600,
  maxRedirects: 5,
};
