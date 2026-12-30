import {
  toDisposable,
  type BeforeEventContext,
  type Disposable,
  type EventEmitResult,
  type EventListenerOptions,
  type IEventBus,
} from '@looma/plugin-sdk';

interface BeforeEntry {
  readonly seq: number;
  readonly pluginId?: string;
  readonly priority: number;
  readonly handler: (ctx: BeforeEventContext<unknown>) => void | Promise<void>;
}

interface AfterEntry {
  readonly seq: number;
  readonly pluginId?: string;
  readonly priority: number;
  readonly handler: (payload: unknown) => void | Promise<void>;
}

/**
 * Event bus supporting ordered `before` interception (cancel/mutate)
 * and fault-isolated `after` notifications.
 */
export class EventBus implements IEventBus {
  private seq = 0;
  private readonly beforeHandlers = new Map<string, BeforeEntry[]>();
  private readonly afterHandlers = new Map<string, AfterEntry[]>();

  onBefore<T>(
    eventName: string,
    handler: (ctx: BeforeEventContext<T>) => void | Promise<void>,
    options?: EventListenerOptions,
  ): Disposable {
    const entry: BeforeEntry = {
      seq: ++this.seq,
      pluginId: options?.pluginId,
      priority: options?.priority ?? 0,
      handler: handler as (ctx: BeforeEventContext<unknown>) => void | Promise<void>,
    };
    const list = this.beforeHandlers.get(eventName) ?? [];
    list.push(entry);
    list.sort((a, b) => (a.priority !== b.priority ? b.priority - a.priority : a.seq - b.seq));
    this.beforeHandlers.set(eventName, list);

    return toDisposable(() => {
      const current = this.beforeHandlers.get(eventName);
      if (!current) return;
      const idx = current.indexOf(entry);
      if (idx >= 0) current.splice(idx, 1);
      if (current.length === 0) this.beforeHandlers.delete(eventName);
    });
  }

  onAfter<T>(
    eventName: string,
    handler: (payload: T) => void | Promise<void>,
    options?: EventListenerOptions,
  ): Disposable {
    const entry: AfterEntry = {
      seq: ++this.seq,
      pluginId: options?.pluginId,
      priority: options?.priority ?? 0,
      handler: handler as (payload: unknown) => void | Promise<void>,
    };
    const list = this.afterHandlers.get(eventName) ?? [];
    list.push(entry);
    list.sort((a, b) => (a.priority !== b.priority ? b.priority - a.priority : a.seq - b.seq));
    this.afterHandlers.set(eventName, list);

    return toDisposable(() => {
      const current = this.afterHandlers.get(eventName);
      if (!current) return;
      const idx = current.indexOf(entry);
      if (idx >= 0) current.splice(idx, 1);
      if (current.length === 0) this.afterHandlers.delete(eventName);
    });
  }

  async emit<T>(eventName: string, payload: T): Promise<EventEmitResult<T>> {
    let currentPayload: unknown = payload;
    let canceled = false;
    let cancelReason: string | undefined;

    const ctx: BeforeEventContext<unknown> = {
      event: eventName,
      get payload() {
        return currentPayload;
      },
      set payload(v: unknown) {
        currentPayload = v;
      },
      get canceled() {
        return canceled;
      },
      get cancelReason() {
        return cancelReason;
      },
      cancel(reason?: string): void {
        canceled = true;
        cancelReason = reason;
      },
      mutate(nextPayload: unknown): void {
        currentPayload = nextPayload;
      },
    };

    const afterErrors: Array<{ pluginId?: string; error: unknown }> = [];
    const befores = [...(this.beforeHandlers.get(eventName) ?? [])];
    for (const entry of befores) {
      try {
        await entry.handler(ctx);
      } catch (error) {
        // Isolate throwing `onBefore` listeners so one faulty plugin never blocks `app:before-close` etc. (Fixes B-10)
        afterErrors.push({ pluginId: entry.pluginId, error });
        continue;
      }
      if (canceled) {
        return {
          canceled: true,
          cancelReason,
          payload: currentPayload as T,
          afterErrors,
        };
      }
    }

    const afters = [...(this.afterHandlers.get(eventName) ?? [])];
    for (const entry of afters) {
      try {
        await entry.handler(currentPayload);
      } catch (error) {
        afterErrors.push({ pluginId: entry.pluginId, error });
      }
    }

    return {
      canceled: false,
      payload: currentPayload as T,
      afterErrors,
    };
  }
}
