/**
 * Cartridge Runtime Domain Contracts
 * OS-isolated micro-app cartridge supervisor and lifecycle registry
 */

export type CartridgeLifecycleState = 'provisioning' | 'ready' | 'hibernated' | 'degraded' | 'terminated';

export type ResourceQuota = Readonly<{
  readonly cpuCores: number;
  readonly memoryMegabytes: number;
  readonly buildTimeoutSeconds: number;
  readonly executionTimeoutSeconds: number;
  readonly inactiveThresholdSeconds: number;
}>;

export type CartridgeDescriptor = Readonly<{
  readonly cartridgeId: string;
  readonly semanticVersion: string;
  readonly internalOrigin: string;
  readonly remoteManifestUri: string;
  readonly integrityHash: string;
  readonly quota: ResourceQuota;
}>;

export type CartridgeHealthReport = Readonly<{
  readonly cartridgeId: string;
  readonly state: CartridgeLifecycleState;
  readonly latencyMs: number;
  readonly lastActiveMs: number;
  readonly resourceUsage: {
    readonly cpuPercent: number;
    readonly memoryMegabytes: number;
  };
}>;

export type CartridgeProvisionResult = Readonly<{
  readonly cartridgeId: string;
  readonly state: CartridgeLifecycleState;
  readonly endpoint: string;
}>;

export type CartridgeWakeResult = Readonly<{
  readonly cartridgeId: string;
  readonly state: CartridgeLifecycleState;
  readonly wakeLatencyMs: number;
}>;

export type CartridgeHibernationResult = Readonly<{
  readonly hibernatedCartridgeIds: readonly string[];
  readonly reclaimedResources: {
    readonly cpuCores: number;
    readonly memoryMegabytes: number;
  };
}>;

export type CartridgeTeardownResult = Readonly<{
  readonly cartridgeId: string;
  readonly state: 'terminated';
  readonly releasedResources: {
    readonly cpuCores: number;
    readonly memoryMegabytes: number;
  };
}>;

export interface CartridgeSupervisor {
  provision(descriptor: CartridgeDescriptor): Promise<CartridgeProvisionResult>;
  wake(cartridgeId: string): Promise<CartridgeWakeResult>;
  hibernateInactive(cutoffTimestampMs: number): Promise<CartridgeHibernationResult>;
  teardown(cartridgeId: string): Promise<CartridgeTeardownResult>;
  inspectHealth(cartridgeId: string): Promise<CartridgeHealthReport>;
}

export interface CartridgeRegistry {
  register(descriptor: CartridgeDescriptor): void;
  unregister(cartridgeId: string): void;
  get(cartridgeId: string): CartridgeDescriptor | undefined;
  getAll(): readonly CartridgeDescriptor[];
  getByState(state: CartridgeLifecycleState): readonly CartridgeDescriptor[];
}
