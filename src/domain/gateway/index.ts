/**
 * Zero-Trust Edge Gateway Domain - Public API
 */

// Contracts
export type {
  ProtectedResourceMetadata,
  VerifiedIdentity,
  TokenValidationResult,
  TokenValidationError,
  RateLimitConfig,
  RateLimitResult,
  SSRFCheckResult,
  SSRFError,
  GatewaySecurityEngine,
  GatewayMiddleware,
  GatewayRequest,
  GatewayAuthResult,
  GatewayAuthzResult,
  GatewayRateLimitResult,
  GatewaySSRFResult,
  JWKSProvider,
  JWKS,
  JWK,
  GatewayConfig,
} from './contracts/gateway.js';

// Services
export {
  GatewaySecurityEngineImpl,
  GatewayMiddlewareFactory,
  defaultGatewayConfig,
} from './services/gateway-security.js';
