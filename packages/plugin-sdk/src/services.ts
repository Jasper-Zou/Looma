import type { Disposable } from './disposable.ts';

/**
 * Strongly typed token associating a unique string ID with an interface type T.
 */
export interface ServiceToken<T> {
  readonly id: string;
  readonly __phantom?: T;
}

export function createServiceToken<T>(id: string): ServiceToken<T> {
  return Object.freeze({ id });
}

export interface ServiceRegistrationOptions {
  readonly pluginId: string;
  readonly priority?: number;
}

export interface ServiceOverrideOptions {
  readonly pluginId: string;
  readonly priority: number;
}

export interface ServiceDecoratorOptions {
  readonly pluginId: string;
  readonly order?: number;
}

export interface ServiceCandidate<T> {
  readonly pluginId: string;
  readonly priority: number;
  readonly impl: T;
}

export class ServiceNotFoundError extends Error {
  readonly tokenId: string;

  constructor(tokenId: string) {
    super(`Service not registered: "${tokenId}"`);
    this.name = 'ServiceNotFoundError';
    this.tokenId = tokenId;
  }
}

/**
 * Strongly typed priority service container with override, decorator chain,
 * user pinning (F3), and optional capability discovery (F6).
 */
export interface IServiceRegistry {
  register<T>(token: ServiceToken<T>, impl: T, options: ServiceRegistrationOptions): Disposable;
  override<T>(token: ServiceToken<T>, impl: T, options: ServiceOverrideOptions): Disposable;
  decorate<T>(
    token: ServiceToken<T>,
    decorator: (prev: T) => T,
    options: ServiceDecoratorOptions,
  ): Disposable;
  /** Explicitly pin a specific plugin's implementation as the winner (F3). Pass null to unpin. */
  pin<T>(token: ServiceToken<T>, pluginId: string | null): void;
  getPinned<T>(token: ServiceToken<T>): string | null;
  /** Retrieve the active decorated implementation or throw ServiceNotFoundError. */
  get<T>(token: ServiceToken<T>): T;
  /** Optional capability probe (F6): returns undefined if no plugin provides this service. */
  tryGet<T>(token: ServiceToken<T>): T | undefined;
  has<T>(token: ServiceToken<T>): boolean;
  /** All candidates sorted by pinned-first, then descending priority, then recency. */
  getAll<T>(token: ServiceToken<T>): ReadonlyArray<ServiceCandidate<T>>;
  onDidChange<T>(token: ServiceToken<T>, listener: (next: T | undefined) => void): Disposable;
}
