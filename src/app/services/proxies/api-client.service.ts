/**
 * Typed API Client Service
 * Provides type-safe HTTP client for gateway API communication
 */

import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams, HttpErrorResponse } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError, retry, timeout } from 'rxjs/operators';
import { environment } from '../../../environments/environment';

export interface ApiError {
  code: string;
  message: string;
  statusCode: number;
  details?: Record<string, unknown>;
  timestamp: string;
  traceId?: string;
}

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: ApiError;
  meta?: {
    timestamp: string;
    traceId?: string;
    requestId?: string;
  };
}

export interface PaginatedResponse<T> {
  data: readonly T[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

@Injectable({ providedIn: 'root' })
export class ApiClientService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = environment.apiBaseUrl ?? '/api/v1';

  private getHeaders(): HttpHeaders {
    const token = this.getAuthToken();
    return new HttpHeaders({
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'X-Trace-ID': crypto.randomUUID(),
    });
  }

  private getAuthToken(): string | null {
    // In real implementation, get from auth service or storage
    return sessionStorage.getItem('auth_token');
  }

  private handleError(error: HttpErrorResponse): Observable<never> {
    let message = 'An unexpected error occurred';
    if (error.error instanceof ErrorEvent) {
      message = `Client error: ${error.error.message}`;
    } else {
      message = error.error?.error?.message ?? `Server error: ${error.status}`;
    }
    return throwError(() => ({
      code: error.error?.error?.code ?? 'UNKNOWN_ERROR',
      message,
      statusCode: error.status,
      timestamp: new Date().toISOString(),
    }));
  }

  // Generic request methods
  get<T>(path: string, params?: Record<string, string | number | boolean>): Observable<ApiResponse<T>> {
    const httpParams = new HttpParams({ fromObject: params as Record<string, string> });
    return this.http
      .get<ApiResponse<T>>(`${this.baseUrl}${path}`, {
        headers: this.getHeaders(),
        params: httpParams,
      })
      .pipe(timeout(30000), retry({ count: 2, delay: 1000 }), catchError(this.handleError.bind(this)));
  }

  post<T>(path: string, body: unknown, params?: Record<string, string>): Observable<ApiResponse<T>> {
    const httpParams = new HttpParams({ fromObject: params as Record<string, string> });
    return this.http
      .post<ApiResponse<T>>(`${this.baseUrl}${path}`, body, {
        headers: this.getHeaders(),
        params: httpParams,
      })
      .pipe(timeout(60000), catchError(this.handleError.bind(this)));
  }

  put<T>(path: string, body: unknown): Observable<ApiResponse<T>> {
    return this.http
      .put<ApiResponse<T>>(`${this.baseUrl}${path}`, body, {
        headers: this.getHeaders(),
      })
      .pipe(timeout(60000), catchError(this.handleError.bind(this)));
  }

  patch<T>(path: string, body: unknown): Observable<ApiResponse<T>> {
    return this.http
      .patch<ApiResponse<T>>(`${this.baseUrl}${path}`, body, {
        headers: this.getHeaders(),
      })
      .pipe(timeout(60000), catchError(this.handleError.bind(this)));
  }

  delete<T>(path: string): Observable<ApiResponse<T>> {
    return this.http
      .delete<ApiResponse<T>>(`${this.baseUrl}${path}`, {
        headers: this.getHeaders(),
      })
      .pipe(timeout(30000), catchError(this.handleError.bind(this)));
  }

  // Cartridge API
  cartridges = {
    list: (params?: {
      state?: string;
      page?: number;
      pageSize?: number;
      sortBy?: string;
      sortOrder?: 'asc' | 'desc';
    }) => this.get<PaginatedResponse<any>>('/cartridges', params as Record<string, string>),

    get: (cartridgeId: string) => this.get<any>(`/cartridges/${cartridgeId}`),

    provision: (data: any) => this.post<any>('/cartridges', data),

    update: (cartridgeId: string, data: any) => this.patch<any>(`/cartridges/${cartridgeId}`, data),

    wake: (cartridgeId: string) => this.post<any>(`/cartridges/${cartridgeId}/wake`, {}),

    hibernate: (cutoffTimestamp: number) => this.post<any>('/cartridges/hibernate', { cutoffTimestamp }),

    teardown: (cartridgeId: string) => this.delete<any>(`/cartridges/${cartridgeId}`),

    health: (cartridgeId: string) => this.get<any>(`/cartridges/${cartridgeId}/health`),
  };

  // Vault API
  vaults = {
    list: () => this.get<readonly string[]>('/vaults'),

    create: (data: any) => this.post<any>('/vaults', data),

    open: (vaultId: string, data: any) => this.post<any>(`/vaults/${vaultId}/open`, data),

    close: (vaultId: string) => this.post<any>(`/vaults/${vaultId}/close`, {}),

    transaction: (vaultId: string, statements: readonly { sql: string; params?: readonly unknown[] }[]) =>
      this.post<any>(`/vaults/${vaultId}/transaction`, { statements }),

    query: (vaultId: string, sql: string, params?: readonly unknown[]) =>
      this.post<any>(`/vaults/${vaultId}/query`, { sql, params }),

    searchVectors: (
      vaultId: string,
      data: {
        table: string;
        vectorColumn: string;
        queryVectorJson: string;
        topK: number;
        distanceFn?: string;
      },
    ) => this.post<any>(`/vaults/${vaultId}/vectors/search`, data),

    createTable: (vaultId: string, schema: any) => this.post<any>(`/vaults/${vaultId}/tables`, { schema }),

    migrate: (vaultId: string, migrations: readonly any[]) =>
      this.post<any>(`/vaults/${vaultId}/migrate`, { migrations }),

    health: (vaultId: string) => this.get<any>(`/vaults/${vaultId}/health`),
  };

  // Federation API
  federation = {
    registerRemote: (data: any) => this.post<any>('/federation/remotes', data),

    unregisterRemote: (remoteName: string) => this.delete<any>(`/federation/remotes/${remoteName}`),

    getImportMap: () => this.get<any>('/federation/import-map'),

    loadModule: (remoteName: string, exposedKey: string) =>
      this.post<any>('/federation/modules/load', { remoteName, exposedKey }),

    unmountRemote: (remoteName: string) => this.post<any>(`/federation/remotes/${remoteName}/unmount`, {}),

    getMountState: (remoteName: string) => this.get<any>(`/federation/remotes/${remoteName}/state`),

    resolveVersions: () => this.get<any>('/federation/versions/resolve'),
  };

  // Gateway Security API
  gateway = {
    validateToken: (token: string, expectedAudience: string) =>
      this.post<any>('/gateway/token/validate', { token, expectedAudience }),

    getMetadata: (origin: string) => this.get<any>('/gateway/metadata', { origin }),

    checkRateLimit: (bucketKey: string, config?: any) =>
      this.post<any>('/gateway/rate-limit/check', { bucketKey, config }),

    validateUrl: (targetUrl: string, allowLoopback?: boolean) =>
      this.post<any>('/gateway/ssrf/validate', { targetUrl, allowLoopback }),

    getConfig: () => this.get<any>('/gateway/config'),

    updateConfig: (config: any) => this.patch<any>('/gateway/config', config),

    getJWKS: () => this.get<any>('/gateway/jwks'),
  };

  // Utility methods
  setAuthToken(token: string): void {
    sessionStorage.setItem('auth_token', token);
  }

  clearAuthToken(): void {
    sessionStorage.removeItem('auth_token');
  }

  getToken(): string | null {
    return this.getAuthToken();
  }
}
