/**
 * Data Vault Domain - Public API
 */

// Contracts
export type {
  AeadCipher,
  VaultOpenOptions,
  VaultResult,
  VaultEngine,
  VaultManager,
  VectorEncoding,
  VectorDistanceFn,
  VectorColumnDef,
  TableSchema,
  ColumnDef,
  IndexDef,
  SchemaMigration,
  EncryptionKey,
  KeyManager,
} from './contracts/vault.js';

// Services
export { VaultEngineImpl } from './services/vault-engine.js';
export { VaultManagerImpl, KeyManagerImpl } from './services/vault-manager.js';
