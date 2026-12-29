import {
  toDisposable,
  type Disposable,
  type II18nProvider,
  type II18nService,
  type INotificationService,
  type ISettingsRegistry,
  type NotificationLevel,
  type NotificationMessage,
  type SettingsSectionSchema,
} from '@looma/plugin-sdk';

export class NotificationService implements INotificationService {
  private counter = 0;
  private readonly listeners = new Set<(msg: NotificationMessage) => void>();

  notify(
    level: NotificationLevel,
    message: string,
    options?: { detail?: string; durationMs?: number },
  ): void {
    const msg: NotificationMessage = {
      id: `notif-${++this.counter}`,
      level,
      message,
      detail: options?.detail,
      durationMs: options?.durationMs ?? (level === 'error' ? 6000 : 3200),
    };
    for (const fn of [...this.listeners]) fn(msg);
  }

  onDidNotify(listener: (msg: NotificationMessage) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }
}

export class SettingsRegistry implements ISettingsRegistry {
  private readonly sections = new Map<string, SettingsSectionSchema>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly configAccessor?: {
      get: (pluginId: string, key: string, def?: unknown) => unknown;
      set: (pluginId: string, key: string, value: unknown) => void;
    },
  ) {}

  registerSection(section: SettingsSectionSchema): Disposable {
    this.sections.set(section.id, section);
    this.notify();
    return toDisposable(() => {
      if (this.sections.get(section.id) === section) {
        this.sections.delete(section.id);
        this.notify();
      }
    });
  }

  listSections(): ReadonlyArray<SettingsSectionSchema> {
    return Array.from(this.sections.values()).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  getValue<T = unknown>(pluginId: string, key: string, defaultValue?: T): T | undefined {
    if (!this.configAccessor) return defaultValue;
    return this.configAccessor.get(pluginId, key, defaultValue) as T | undefined;
  }

  setValue<T = unknown>(pluginId: string, key: string, value: T): void {
    this.configAccessor?.set(pluginId, key, value);
    this.notify();
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}

export class I18nService implements II18nService {
  private activeLocale = 'zh-CN';
  private readonly providers = new Map<string, { displayName: string; layers: II18nProvider[] }>();
  private readonly listeners = new Set<(locale: string) => void>();

  registerLocale(provider: II18nProvider, _pluginId: string): Disposable {
    const bucket = this.providers.get(provider.locale) ?? {
      displayName: provider.displayName,
      layers: [],
    };
    bucket.displayName = provider.displayName;
    bucket.layers.push(provider);
    this.providers.set(provider.locale, bucket);
    this.notify();

    return toDisposable(() => {
      const current = this.providers.get(provider.locale);
      if (!current) return;
      const idx = current.layers.indexOf(provider);
      if (idx >= 0) current.layers.splice(idx, 1);
      if (current.layers.length === 0) this.providers.delete(provider.locale);
      this.notify();
    });
  }

  setLocale(locale: string): void {
    if (this.activeLocale === locale) return;
    this.activeLocale = locale;
    this.notify();
  }

  getLocale(): string {
    return this.activeLocale;
  }

  listLocales(): ReadonlyArray<{ locale: string; displayName: string }> {
    return Array.from(this.providers.entries()).map(([locale, info]) => ({
      locale,
      displayName: info.displayName,
    }));
  }

  t(key: string, params?: Record<string, string | number>): string {
    const lookup = (locale: string): string | undefined => {
      const bucket = this.providers.get(locale);
      if (!bucket) return undefined;
      for (let i = bucket.layers.length - 1; i >= 0; i--) {
        const val = bucket.layers[i]?.messages[key];
        if (val !== undefined) return val;
      }
      return undefined;
    };

    const raw = lookup(this.activeLocale) ?? lookup('en-US') ?? lookup('zh-CN') ?? key;
    if (!params) return raw;
    return raw.replace(/\{(\w+)\}/g, (_, k: string) =>
      Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : `{${k}}`,
    );
  }

  onDidChange(listener: (locale: string) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn(this.activeLocale);
  }
}
