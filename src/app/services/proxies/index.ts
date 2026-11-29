/**
 * Angular Service Proxies - Public API
 */

export {
  ApiClientService,
  type ApiError,
  type ApiResponse,
  type PaginatedResponse,
} from './api-client.service.js';
export {
  CartridgeStateService,
  type CartridgeDescriptor,
  type CartridgeHealthReport,
  type CartridgeDetail,
} from './cartridge-state.service.js';
export {
  VaultStateService,
  type VaultInfo,
  type VaultHealth,
  type EncryptionKeyInfo,
} from './vault-state.service.js';
export {
  FederationStateService,
  type RemoteEntryManifest,
  type RemoteMountState,
  type ImportMapConfig,
  type VersionResolutionResult,
  type DependencyPool,
} from './federation-state.service.js';
export {
  GatewayStateService,
  type VerifiedIdentity,
  type ResourceMetadata,
  type RateLimitInfo,
  type SSRFValidationResult,
} from './gateway-state.service.js';
