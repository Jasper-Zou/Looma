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

  constructor(
    private readonly contextKeys: IContextKeyService,
    private readonly translate?: (key: string) => string,
  ) {}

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
    return this.toRegistered(rec);
  }

  list(): ReadonlyArray<RegisteredCommand> {
    return Array.from(this.commands.values()).map((r) => this.toRegistered(r));
  }

  private toRegistered(rec: CommandRecord): RegisteredCommand {
    const d = rec.descriptor;
    if (!this.translate) return { descriptor: d, pluginId: rec.pluginId };
    const titleKey = `cmd.${d.id}`;
    const tTitle = this.translate(titleKey);
    const title = tTitle && tTitle !== titleKey ? tTitle : d.title;
    let category = d.category;
    if (category) {
      const catKey = `cmdCat.${category}`;
      const tCat = this.translate(catKey);
      if (tCat && tCat !== catKey) category = tCat;
    }
    return {
      descriptor: title === d.title && category === d.category ? d : { ...d, title, category },
      pluginId: rec.pluginId,
    };
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
