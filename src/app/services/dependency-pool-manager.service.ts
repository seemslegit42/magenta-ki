/**
 * Dependency Pool Manager Service
 * Manages isolated pools for incompatible shared dependency versions
 * Per Native Federation v4 Pooling specification
 */

import { Injectable } from '@angular/core';
import type { 
  DependencyPool,
  SharedDependencyConfig,
  RemoteEntryManifest,
} from '../../domain/federation/index.js';

@Injectable({ providedIn: 'root' })
export class DependencyPoolManager {
  private readonly pools = new Map<string, DependencyPool>();
  private readonly remoteToPool = new Map<string, string>();

  /**
   * Create a new dependency pool
   */
  createPool(poolId: string, remotes: readonly string[] = []): DependencyPool {
    if (this.pools.has(poolId)) {
      throw new Error(`Pool ${poolId} already exists`);
    }

    const pool: DependencyPool = {
      poolId,
      sharedDependencies: {},
      remotes: [...remotes],
    };

    this.pools.set(poolId, pool);
    for (const remote of remotes) {
      this.remoteToPool.set(remote, poolId);
    }

    return pool;
  }

  /**
   * Get an existing pool by ID
   */
  getPool(poolId: string): DependencyPool | undefined {
    return this.pools.get(poolId);
  }

  /**
   * Assign a remote to a pool
   */
  assignRemoteToPool(remoteName: string, poolId: string): void {
    const pool = this.pools.get(poolId);
    if (!pool) {
      throw new Error(`Pool ${poolId} does not exist`);
    }

    // Remove from previous pool if assigned
    const oldPoolId = this.remoteToPool.get(remoteName);
    if (oldPoolId && oldPoolId !== poolId) {
      this.removeRemoteFromPool(remoteName, oldPoolId);
    }

    // Add to new pool
    if (!pool.remotes.includes(remoteName)) {
      this.pools.set(poolId, {
        ...pool,
        remotes: [...pool.remotes, remoteName],
      });
    }

    this.remoteToPool.set(remoteName, poolId);
  }

  /**
   * Remove a remote from its pool
   */
  removeRemoteFromPool(remoteName: string, poolId: string): void {
    const pool = this.pools.get(poolId);
    if (!pool) return;

    this.pools.set(poolId, {
      ...pool,
      remotes: pool.remotes.filter(r => r !== remoteName),
    });
    this.remoteToPool.delete(remoteName);
  }

  /**
   * Register shared dependencies for a pool
   */
  registerSharedDependencies(poolId: string, deps: Record<string, SharedDependencyConfig>): void {
    const pool = this.pools.get(poolId);
    if (!pool) {
      throw new Error(`Pool ${poolId} does not exist`);
    }

    this.pools.set(poolId, {
      ...pool,
      sharedDependencies: { ...pool.sharedDependencies, ...deps },
    });
  }

  /**
   * Get the pool assigned to a remote
   */
  getPoolForRemote(remoteName: string): DependencyPool | undefined {
    const poolId = this.remoteToPool.get(remoteName);
    return poolId ? this.pools.get(poolId) : undefined;
  }

  /**
   * Get all pools
   */
  getAllPools(): DependencyPool[] {
    return Array.from(this.pools.values());
  }

  /**
   * Clear all pools
   */
  clear(): void {
    this.pools.clear();
    this.remoteToPool.clear();
  }

  /**
   * Check if two remotes can share a pool (compatible versions)
   */
  canSharePool(remoteA: RemoteEntryManifest, remoteB: RemoteEntryManifest): boolean {
    for (const [depName, configA] of Object.entries(remoteA.sharedDependencies)) {
      const configB = remoteB.sharedDependencies[depName];
      if (configB && configA.version !== configB.version) {
        // Different versions - check if major version differs
        const majorA = configA.version.split('.')[0];
        const majorB = configB.version.split('.')[0];
        if (majorA !== majorB) {
          return false; // Incompatible major versions
        }
      }
    }
    return true;
  }

  /**
   * Auto-assign remotes to pools based on version compatibility
   */
  autoAssignRemotes(remotes: RemoteEntryManifest[]): void {
    for (const remote of remotes) {
      let assigned = false;

      // Try to find compatible existing pool
      for (const pool of this.pools.values()) {
        let compatible = true;
        for (const poolRemoteName of pool.remotes) {
          const poolRemote = remotes.find(r => r.name === poolRemoteName);
          if (poolRemote && !this.canSharePool(remote, poolRemote)) {
            compatible = false;
            break;
          }
        }

        if (compatible) {
          this.assignRemoteToPool(remote.name, pool.poolId);
          assigned = true;
          break;
        }
      }

      // Create new pool if no compatible pool found
      if (!assigned) {
        const newPoolId = `pool-${this.pools.size + 1}`;
        this.createPool(newPoolId, [remote.name]);
      }
    }
  }

  /**
   * Get pool statistics
   */
  getPoolStats(): { poolId: string; remoteCount: number; sharedDepCount: number }[] {
    return Array.from(this.pools.values()).map(pool => ({
      poolId: pool.poolId,
      remoteCount: pool.remotes.length,
      sharedDepCount: Object.keys(pool.sharedDependencies).length,
    }));
  }
}
