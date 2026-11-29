import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { NativeFederationService } from './services/native-federation.service';
import { BunFederationSSRService } from './services/bun-federation-ssr.service';
import { NFEventRegistryService } from './services/nf-event-registry.service';
import { SRIValidatorService } from './services/sri-validator.service';
import { VersionResolverService } from './services/version-resolver.service';
import { DependencyPoolManager } from './services/dependency-pool-manager.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    // Federation services
    NativeFederationService,
    BunFederationSSRService,
    NFEventRegistryService,
    SRIValidatorService,
    VersionResolverService,
    DependencyPoolManager,
    // Initialize federation on app startup
    provideAppInitializer(async (): Promise<unknown> => {
      const federationService = inject(NativeFederationService);
      await federationService.refreshManifest();
      // Initialize Bun SSR if on server (but not during prerendering)
      if (typeof window === 'undefined' && typeof document === 'undefined') {
        try {
          const bunSSR = inject(BunFederationSSRService);
          await bunSSR.initialize({
            remotes: [
              {
                name: 'remote-analytics',
                version: 'v1.2.0',
                url: 'http://localhost:3001/remoteEntry.json',
                integrity: '',
                exposedModules: { './Component': './Component' },
                sharedDependencies: {},
              },
              {
                name: 'remote-copilot',
                version: 'v2.0.0',
                url: 'http://localhost:3002/remoteEntry.json',
                integrity: '',
                exposedModules: { './Component': './Component' },
                sharedDependencies: {},
              },
              {
                name: 'remote-wopi-editor',
                version: 'v2026.1',
                url: 'http://localhost:3003/remoteEntry.json',
                integrity: '',
                exposedModules: { './Component': './Component' },
                sharedDependencies: {},
              },
            ],
            sharedDependencies: {
              '@angular/core': { version: '22.2.0', singleton: true },
              '@angular/common': { version: '22.2.0', singleton: true },
              '@angular/router': { version: '22.2.0', singleton: true },
              rxjs: { version: '7.8.0', singleton: true },
            },
            trustedOrigins: [
              'http://localhost:3000',
              'http://localhost:3001',
              'http://localhost:3002',
              'http://localhost:3003',
              'http://localhost:8080',
            ],
            sriValidation: true,
          });
        } catch (error) {
          // Ignore initialization errors during prerendering or if service unavailable
          console.warn('[Bun SSR] Initialization skipped:', (error as Error).message);
        }
      }
      return undefined;
    }),
    provideAppInitializer(async (): Promise<unknown> => {
      const federationService = inject(NativeFederationService);
      await federationService.refreshManifest();
      return undefined;
    }),
  ],
};