/**
 * SRI (Subresource Integrity) Validator Service
 * Validates remote entry points and chunk digests before execution
 * Per Native Federation v4 Security & SRI specification
 */

import { Injectable } from '@angular/core';

export type SRIAlgorithm = 'sha256' | 'sha384' | 'sha512';

export type SRIDigest = Readonly<{
  readonly algorithm: SRIAlgorithm;
  readonly hash: string; // base64 encoded
}>;

export type SRIResult = Readonly<{
  readonly valid: boolean;
  readonly expected?: SRIDigest;
  readonly actual?: SRIDigest;
  readonly error?: string;
}>;

export type RemoteEntrySRI = Readonly<{
  readonly entryUrl: string;
  readonly integrity: string; // SRI string like "sha256-abc123..."
  readonly chunks?: readonly ChunkSRI[];
}>;

export type ChunkSRI = Readonly<{
  readonly url: string;
  readonly integrity: string;
}>;

@Injectable({ providedIn: 'root' })
export class SRIValidatorService {
  private readonly supportedAlgorithms: SRIAlgorithm[] = ['sha256', 'sha384', 'sha512'];

  /**
   * Parse an SRI integrity string into its components
   * Format: "sha256-base64hash" or "sha384-base64hash" or "sha512-base64hash"
   */
  parseIntegrity(integrity: string): SRIDigest | null {
    const match = integrity.match(/^(sha256|sha384|sha512)-(.+)$/);
    if (!match) {
      return null;
    }
    const [, algorithm, hash] = match;
    return {
      algorithm: algorithm as SRIAlgorithm,
      hash,
    };
  }

  /**
   * Compute digest of content using specified algorithm
   */
  async computeDigest(content: string | ArrayBuffer, algorithm: SRIAlgorithm = 'sha256'): Promise<string> {
    const data = typeof content === 'string' 
      ? new TextEncoder().encode(content) 
      : new Uint8Array(content);
    
    const hashBuffer = await crypto.subtle.digest(algorithm.toUpperCase(), data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return btoa(String.fromCharCode(...hashArray));
  }

  /**
   * Validate content against expected SRI digest
   */
  async validate(content: string | ArrayBuffer, expectedIntegrity: string): Promise<SRIResult> {
    const expected = this.parseIntegrity(expectedIntegrity);
    if (!expected) {
      return {
        valid: false,
        error: `Invalid integrity format: ${expectedIntegrity}`,
      };
    }

    const actualHash = await this.computeDigest(content, expected.algorithm);
    const actual: SRIDigest = {
      algorithm: expected.algorithm,
      hash: actualHash,
    };

    const valid = actual.hash === expected.hash;

    return {
      valid,
      expected,
      actual: valid ? undefined : actual,
      error: valid ? undefined : `Integrity mismatch: expected ${expected.hash}, got ${actualHash}`,
    };
  }

  /**
   * Validate remote entry point (remoteEntry.json) and its chunks
   * Fetches the remote entry and validates SRI for entry point + declared chunks
   */
  async validateRemoteEntry(remoteEntryUrl: string): Promise<{
    valid: boolean;
    entryResult: SRIResult;
    chunkResults: readonly SRIResult[];
    error?: string;
  }> {
    try {
      // Fetch remote entry
      const entryResponse = await fetch(remoteEntryUrl, { 
        headers: { 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(5000),
      });
      
      if (!entryResponse.ok) {
        return {
          valid: false,
          entryResult: { valid: false, error: `HTTP ${entryResponse.status}: ${entryResponse.statusText}` },
          chunkResults: [],
          error: `Failed to fetch remote entry: ${entryResponse.status}`,
        };
      }

      const entryText = await entryResponse.text();
      const entryJson = JSON.parse(entryText);

      // Validate entry point integrity if provided
      const entryIntegrity = entryJson.integrity;
      let entryResult: SRIResult = { valid: true };
      
      if (entryIntegrity) {
        entryResult = await this.validate(entryText, entryIntegrity);
      }

      // Validate chunk integrities if present
      const chunkResults: SRIResult[] = [];
      const chunks = entryJson.chunks || [];
      
      for (const chunk of chunks) {
        if (chunk.integrity && chunk.url) {
          try {
            const chunkResponse = await fetch(chunk.url, { signal: AbortSignal.timeout(5000) });
            if (chunkResponse.ok) {
              const chunkText = await chunkResponse.text();
              const result = await this.validate(chunkText, chunk.integrity);
              chunkResults.push(result);
            } else {
              chunkResults.push({ valid: false, error: `HTTP ${chunkResponse.status}` });
            }
          } catch (error) {
            chunkResults.push({ valid: false, error: (error as Error).message });
          }
        }
      }

      const allValid = entryResult.valid && chunkResults.every(r => r.valid);

      return {
        valid: allValid,
        entryResult,
        chunkResults,
        error: allValid ? undefined : 'SRI validation failed for remote entry or chunks',
      };
    } catch (error) {
      return {
        valid: false,
        entryResult: { valid: false, error: (error as Error).message },
        chunkResults: [],
        error: (error as Error).message,
      };
    }
  }

  /**
   * Validate SRI for a dynamically loaded module (wrapper around loadRemoteModule)
   */
  async validateAndLoadModule<T = unknown>(options: {
    remoteName: string;
    exposedModule: string;
    remoteEntry?: string;
    expectedEntryIntegrity?: string;
    expectedChunkIntegrities?: Record<string, string>;
  }): Promise<{ module?: T; error?: string; sriValid: boolean }> {
    const { loadRemoteModule } = await import('@angular-architects/native-federation');
    
    // Validate entry integrity if provided
    if (options.expectedEntryIntegrity && options.remoteEntry) {
      const entryResponse = await fetch(options.remoteEntry);
      if (entryResponse.ok) {
        const entryText = await entryResponse.text();
        const entryResult = await this.validate(entryText, options.expectedEntryIntegrity);
        if (!entryResult.valid) {
          return { 
            error: `Entry integrity validation failed: ${entryResult.error}`, 
            sriValid: false 
          };
        }
      }
    }

    // Validate chunk integrities if provided
    if (options.expectedChunkIntegrities) {
      for (const [chunkUrl, integrity] of Object.entries(options.expectedChunkIntegrities)) {
        try {
          const chunkResponse = await fetch(chunkUrl);
          if (chunkResponse.ok) {
            const chunkText = await chunkResponse.text();
            const result = await this.validate(chunkText, integrity);
            if (!result.valid) {
              return { 
                error: `Chunk integrity validation failed for ${chunkUrl}: ${result.error}`, 
                sriValid: false 
              };
            }
          }
        } catch {
          // Chunk validation failed
          return { 
            error: `Chunk validation failed for ${chunkUrl}`, 
            sriValid: false 
          };
        }
      }
    }

    // Load the module
    try {
      const module = await loadRemoteModule({
        remoteName: options.remoteName,
        exposedModule: options.exposedModule,
        remoteEntry: options.remoteEntry,
      });
      return { module: module as T, sriValid: true };
    } catch (error) {
      return { 
        error: (error as Error).message, 
        sriValid: false 
      };
    }
  }

  /**
   * Generate SRI integrity string for content
   * Useful for generating integrity hashes during build/deployment
   */
  async generateIntegrity(content: string | ArrayBuffer, algorithm: SRIAlgorithm = 'sha256'): Promise<string> {
    const hash = await this.computeDigest(content, algorithm);
    return `${algorithm}-${hash}`;
  }

  /**
   * Verify an integrity string is well-formed
   */
  isValidIntegrityFormat(integrity: string): boolean {
    return this.parseIntegrity(integrity) !== null;
  }
}
