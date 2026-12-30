import {
  ServiceNotFoundError,
  toDisposable,
  type Disposable,
  type IServiceRegistry,
  type ServiceCandidate,
  type ServiceDecoratorOptions,
  type ServiceOverrideOptions,
  type ServiceRegistrationOptions,
  type ServiceToken,
} from '@looma/plugin-sdk';

interface InternalRegistration<T> {
  readonly seq: number;
  readonly pluginId: string;
  readonly priority: number;
  readonly impl: T;
}

interface InternalDecorator<T> {
  readonly seq: number;
  readonly pluginId: string;
  readonly order: number;
  readonly decorator: (prev: T) => T;
}

/**
 * Strongly typed priority service container supporting register, override,
 * decorator chains, user pinning (F3), and optional capability discovery (F6).
 */
export class ServiceRegistry implements IServiceRegistry {
  private seqCounter = 0;
  private readonly registrations = new Map<string, InternalRegistration<unknown>[]>();
  private readonly decorators = new Map<string, InternalDecorator<unknown>[]>();
  private readonly pins = new Map<string, string>();
  private readonly resolvedCache = new Map<string, unknown>();
  private readonly listeners = new Map<string, Set<(next: unknown) => void>>();

  register<T>(token: ServiceToken<T>, impl: T, options: ServiceRegistrationOptions): Disposable {
    return this.addRegistration(token, impl, options.pluginId, options.priority ?? 0);
  }

  override<T>(token: ServiceToken<T>, impl: T, options: ServiceOverrideOptions): Disposable {
    return this.addRegistration(token, impl, options.pluginId, options.priority);
  }

  decorate<T>(
    token: ServiceToken<T>,
    decorator: (prev: T) => T,
    options: ServiceDecoratorOptions,
  ): Disposable {
    const entry: InternalDecorator<unknown> = {
      seq: ++this.seqCounter,
      pluginId: options.pluginId,
      order: options.order ?? 0,
      decorator: decorator as (prev: unknown) => unknown,
    };
    const list = this.decorators.get(token.id) ?? [];
    list.push(entry);
    list.sort((a, b) => (a.order !== b.order ? a.order - b.order : a.seq - b.seq));
    this.decorators.set(token.id, list);
    this.notify(token);

    return toDisposable(() => {
      const current = this.decorators.get(token.id);
      if (!current) return;
      const idx = current.indexOf(entry);
      if (idx >= 0) {
        current.splice(idx, 1);
        if (current.length === 0) this.decorators.delete(token.id);
        this.notify(token);
      }
    });
  }

  pin<T>(token: ServiceToken<T>, pluginId: string | null): void {
    const prev = this.pins.get(token.id) ?? null;
    if (prev === pluginId) return;
    if (pluginId === null) {
      this.pins.delete(token.id);
    } else {
      this.pins.set(token.id, pluginId);
    }
    this.notify(token);
  }

  getPinned<T>(token: ServiceToken<T>): string | null {
    return this.pins.get(token.id) ?? null;
  }

  get<T>(token: ServiceToken<T>): T {
    const resolved = this.tryGet(token);
    if (resolved === undefined) {
      throw new ServiceNotFoundError(token.id);
    }
    return resolved;
  }

  tryGet<T>(token: ServiceToken<T>): T | undefined {
    if (this.resolvedCache.has(token.id)) {
      return this.resolvedCache.get(token.id) as T | undefined;
    }
    const candidates = this.getAll(token);
    const primary = candidates[0];
    if (!primary) return undefined;
    const resolved = this.applyDecorators(token.id, primary.impl);
    this.resolvedCache.set(token.id, resolved);
    return resolved;
  }

  has<T>(token: ServiceToken<T>): boolean {
    const list = this.registrations.get(token.id);
    return !!list && list.length > 0;
  }

  getAll<T>(token: ServiceToken<T>): ReadonlyArray<ServiceCandidate<T>> {
    const list = this.registrations.get(token.id);
    if (!list || list.length === 0) return [];
    const pinnedPlugin = this.pins.get(token.id);

    const sorted = [...list].sort((a, b) => {
      const aPinned = pinnedPlugin !== undefined && a.pluginId === pinnedPlugin ? 1 : 0;
      const bPinned = pinnedPlugin !== undefined && b.pluginId === pinnedPlugin ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      if (a.priority !== b.priority) return b.priority - a.priority;
      return b.seq - a.seq;
    });

    return sorted.map((item) => ({
      pluginId: item.pluginId,
      priority: item.priority,
      impl: item.impl as T,
    }));
  }

  onDidChange<T>(token: ServiceToken<T>, listener: (next: T | undefined) => void): Disposable {
    const set = this.listeners.get(token.id) ?? new Set<(next: unknown) => void>();
    const wrapped = (next: unknown): void => {
      listener(next as T | undefined);
    };
    set.add(wrapped);
    this.listeners.set(token.id, set);

    return toDisposable(() => {
      const current = this.listeners.get(token.id);
      if (!current) return;
      current.delete(wrapped);
      if (current.size === 0) this.listeners.delete(token.id);
    });
  }

  private addRegistration<T>(
    token: ServiceToken<T>,
    impl: T,
    pluginId: string,
    priority: number,
  ): Disposable {
    const entry: InternalRegistration<unknown> = {
      seq: ++this.seqCounter,
      pluginId,
      priority,
      impl,
    };
    const list = this.registrations.get(token.id) ?? [];
    list.push(entry);
    this.registrations.set(token.id, list);
    this.notify(token);

    return toDisposable(() => {
      const current = this.registrations.get(token.id);
      if (!current) return;
      const idx = current.indexOf(entry);
      if (idx >= 0) {
        current.splice(idx, 1);
        if (current.length === 0) this.registrations.delete(token.id);
        this.notify(token);
      }
    });
  }

  private applyDecorators<T>(tokenId: string, baseImpl: T): T {
    const decs = this.decorators.get(tokenId);
    if (!decs || decs.length === 0) return baseImpl;
    let current: unknown = baseImpl;
    for (const entry of decs) {
      current = entry.decorator(current);
    }
    return current as T;
  }

  private notify<T>(token: ServiceToken<T>): void {
    this.resolvedCache.delete(token.id);
    const set = this.listeners.get(token.id);
    if (!set || set.size === 0) return;
    const next = this.tryGet(token);
    for (const fn of [...set]) {
      fn(next);
    }
  }
}
