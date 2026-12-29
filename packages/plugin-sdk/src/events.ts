import type { Disposable } from './disposable.ts';

export interface BeforeEventContext<T> {
  readonly event: string;
  payload: T;
  readonly canceled: boolean;
  readonly cancelReason?: string;
  cancel(reason?: string): void;
  mutate(nextPayload: T): void;
}

export interface EventEmitResult<T> {
  readonly canceled: boolean;
  readonly cancelReason?: string;
  readonly payload: T;
  readonly afterErrors: ReadonlyArray<{ pluginId?: string; error: unknown }>;
}

export interface EventListenerOptions {
  readonly pluginId?: string;
  readonly priority?: number;
}

export interface IEventBus {
  onBefore<T>(
    eventName: string,
    handler: (ctx: BeforeEventContext<T>) => void | Promise<void>,
    options?: EventListenerOptions,
  ): Disposable;
  onAfter<T>(
    eventName: string,
    handler: (payload: T) => void | Promise<void>,
    options?: EventListenerOptions,
  ): Disposable;
  emit<T>(eventName: string, payload: T): Promise<EventEmitResult<T>>;
}
