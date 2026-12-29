import {
  toDisposable,
  type CommandDescriptor,
  type CommandHandler,
  type Disposable,
  type ICommandRegistry,
  type IContextKeyService,
  type RegisteredCommand,
} from '@looma/plugin-sdk';

interface CommandRecord {
  readonly descriptor: CommandDescriptor;
  readonly handler: CommandHandler;
  readonly pluginId: string;
}

export class CommandRegistry implements ICommandRegistry {
  private readonly commands = new Map<string, CommandRecord>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly contextKeys: IContextKeyService) {}

  register(descriptor: CommandDescriptor, handler: CommandHandler, pluginId: string): Disposable {
    if (this.commands.has(descriptor.id)) {
      throw new Error(`Command already registered: "${descriptor.id}"`);
    }
    const record: CommandRecord = { descriptor, handler, pluginId };
    this.commands.set(descriptor.id, record);
    this.notify();

    return toDisposable(() => {
      if (this.commands.get(descriptor.id) === record) {
        this.commands.delete(descriptor.id);
        this.notify();
      }
    });
  }

  canExecute(commandId: string): boolean {
    const rec = this.commands.get(commandId);
    if (!rec) return false;
    return this.contextKeys.evaluate(rec.descriptor.when);
  }

  async execute<R = unknown>(commandId: string, ...args: unknown[]): Promise<R> {
    const rec = this.commands.get(commandId);
    if (!rec) {
      throw new Error(`Command not found: "${commandId}"`);
    }
    if (!this.contextKeys.evaluate(rec.descriptor.when)) {
      throw new Error(`Command "${commandId}" is unavailable in current context`);
    }
    const res = await rec.handler(...args);
    return res as R;
  }

  has(commandId: string): boolean {
    return this.commands.has(commandId);
  }

  get(commandId: string): RegisteredCommand | undefined {
    const rec = this.commands.get(commandId);
    if (!rec) return undefined;
    return { descriptor: rec.descriptor, pluginId: rec.pluginId };
  }

  list(): ReadonlyArray<RegisteredCommand> {
    return Array.from(this.commands.values()).map((r) => ({
      descriptor: r.descriptor,
      pluginId: r.pluginId,
    }));
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
