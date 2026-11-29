/**
 * Cartridge Runtime Domain - Public API
 */

// Contracts
export type {
  CartridgeLifecycleState,
  ResourceQuota,
  CartridgeDescriptor,
  CartridgeHealthReport,
  CartridgeProvisionResult,
  CartridgeWakeResult,
  CartridgeHibernationResult,
  CartridgeTeardownResult,
  CartridgeSupervisor,
  CartridgeRegistry,
} from './contracts/cartridge-manifest.js';

// Registry
export {
  InMemoryCartridgeRegistry,
  InMemoryCartridgeStateManager,
  type CartridgeStateManager,
} from './registry/cartridge-registry.js';

// Services
export {
  CartridgeSupervisorImpl,
  type CartridgeSupervisorConfig,
  type CartridgeProcessHandle,
} from './services/cartridge-supervisor.js';
