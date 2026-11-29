/**
 * Gateway Application Layer - Public API
 */

// DTOs
export * from './dtos/gateway.dtos.js';

// Services
export { GatewayApplicationServiceImpl } from './services/gateway-application.service.js';
export type { GatewayApplicationService } from './services/gateway-application.service.js';

// Middleware
export {
  createErrorMiddleware,
  createNotFoundMiddleware,
  createRequestIdMiddleware,
  type ApplicationErrorClass,
} from './middleware/error-handler.middleware.js';
export {
  createAuthMiddleware,
  createRequireScopesMiddleware,
  createRateLimitMiddleware,
  createSSRFMiddleware,
} from './middleware/auth.middleware.js';

// Routes
export { createGatewayRoutes, type GatewayRouteConfig } from './routes/gateway.routes.js';

// Server
export { GatewayServer, createGatewayServer, type GatewayServerConfig } from './server.js';
