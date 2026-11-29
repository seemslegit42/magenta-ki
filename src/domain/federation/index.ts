/**
 * Native Federation v4 Domain - Public API
 */

// Contracts
export type {
  RemoteEntryManifest,
  SharedDependencyConfig,
  ImportMapConfig,
  RemoteMountState,
  FederationOrchestrator,
  VersionResolutionResult,
  DependencyPool,
  SRIValidator,
  FederationEvent,
  FederationEventBus,
} from './contracts/federation.js';

// Services
export {
  FederationOrchestratorImpl,
  VersionResolver,
  DependencyPoolManager,
} from './services/federation-orchestrator.js';
