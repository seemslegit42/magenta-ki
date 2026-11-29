// eslint-disable-next-line @angular-eslint/contextual-lifecycle
import { ApplicationConfig, mergeApplicationConfig, inject } from '@angular/core';
import { provideServerRendering } from '@angular/ssr';
import { appConfig } from './app.config';
import { NativeFederationService } from './services/native-federation.service';
import { BunFederationSSRService } from './services/bun-federation-ssr.service';

const serverConfig: ApplicationConfig = {
  providers: [
    provideServerRendering(),
    // Bun SSR Federation is initialized in app.config.ts provideAppInitializer
    // which runs on both client and server (with typeof window === 'undefined' check)
  ],
};

export const config = mergeApplicationConfig(appConfig, serverConfig);