import {
  toDisposable,
  type Disposable,
  type IStyleTokenService,
  type ScopedStylesheet,
  type StyleLayerKind,
  type StyleTokenMap,
  type StyleTokenName,
  type ThemePreset,
} from '@looma/plugin-sdk';

const LAYER_WEIGHT: Record<StyleLayerKind, number> = {
  defaults: 0,
  theme: 1,
  'style-pack': 2,
  'user-override': 3,
  'custom-css': 4,
};

interface StoredTokenLayer {
  readonly id: string;
  readonly pluginId: string;
  readonly layer: Exclude<StyleLayerKind, 'custom-css'>;
  readonly seq: number;
  readonly tokens: StyleTokenMap;
}

interface StoredStylesheet extends ScopedStylesheet {
  readonly seq: number;
}

export const BASE_FALLBACK_TOKENS: Readonly<StyleTokenMap> = {
  '--looma-bg-canvas': '#FAFAFB',
  '--looma-bg-sidebar': '#F3F4F6',
  '--looma-bg-titlebar': '#F3F4F6',
  '--looma-bg-statusbar': '#F3F4F6',
  '--looma-bg-elevated': '#FFFFFF',
  '--looma-bg-hover': 'rgba(20, 21, 26, 0.05)',
  '--looma-bg-active': 'rgba(94, 106, 210, 0.12)',
  '--looma-border-subtle': 'rgba(20, 21, 26, 0.08)',
  '--looma-border-strong': 'rgba(20, 21, 26, 0.16)',
  '--looma-fg-primary': '#14151A',
  '--looma-fg-secondary': '#4B5060',
  '--looma-fg-muted': '#767D8F',
  '--looma-accent': '#5E6AD2',
  '--looma-accent-fg': '#FFFFFF',
  '--looma-accent-soft': 'rgba(94, 106, 210, 0.12)',
  '--looma-danger': '#DC2626',
  '--looma-warning': '#D97706',
  '--looma-success': '#16A34A',
  '--looma-syntax-heading': '#14151A',
  '--looma-syntax-link': '#5E6AD2',
  '--looma-syntax-code-fg': '#4752B5',
  '--looma-syntax-code-bg': 'rgba(94, 106, 210, 0.08)',
  '--looma-syntax-quote': '#5E667A',
  '--looma-tok-string': '#047857',
  '--looma-tok-number': '#B45309',
  '--looma-tok-func': '#0369A1',
  '--looma-selection-bg': 'rgba(94, 106, 210, 0.22)',
  '--looma-font-ui': '"Inter", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif',
  '--looma-font-editor': '"Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  '--looma-font-mono': '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
  '--looma-font-size-ui': '14px',
  '--looma-font-size-editor': '16px',
  '--looma-line-height': '1.75',
  '--looma-paragraph-gap': '0.95em',
  '--looma-heading-scale-h1': '1.9',
  '--looma-heading-scale-h2': '1.5',
  '--looma-heading-scale-h3': '1.26',
  '--looma-heading-scale-h4': '1.12',
  '--looma-heading-scale-h5': '1.04',
  '--looma-heading-scale-h6': '0.96',
  '--looma-editor-max-width': '800px',
  '--looma-titlebar-height': '44px',
  '--looma-statusbar-height': '28px',
  '--looma-sidebar-width': '272px',
  '--looma-rightbar-width': '288px',
  '--looma-radius-sm': '6px',
  '--looma-radius-md': '10px',
  '--looma-radius-lg': '14px',
  '--looma-density-scale': '1',
  '--looma-panel-gap': '8px',
};

/**
 * F1: Five-Layer Cascadable Design Token & Scoped CSS Engine.
 * Guarantees pixel-level customization (text/panel colors, fonts, sizes, geometry)
 * while keeping all official and third-party plugins visually harmonious.
 */
export class StyleTokenService implements IStyleTokenService {
  private seq = 0;
  private readonly layers: StoredTokenLayer[] = [];
  private readonly stylesheets: StoredStylesheet[] = [];
  private readonly presets = new Map<string, ThemePreset>();
  private readonly userOverrides: StyleTokenMap = {};
  private activeThemeId: string | null = null;
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.layers.push({
      id: 'kernel.base-defaults',
      pluginId: 'kernel',
      layer: 'defaults',
      seq: ++this.seq,
      tokens: { ...BASE_FALLBACK_TOKENS },
    });
  }

  registerTokenLayer(
    id: string,
    layer: Exclude<StyleLayerKind, 'custom-css'>,
    tokens: StyleTokenMap,
    pluginId: string,
  ): Disposable {
    const entry: StoredTokenLayer = {
      id,
      pluginId,
      layer,
      seq: ++this.seq,
      tokens: { ...tokens },
    };
    this.layers.push(entry);
    this.notify();

    return toDisposable(() => {
      const idx = this.layers.indexOf(entry);
      if (idx >= 0) {
        this.layers.splice(idx, 1);
        this.notify();
      }
    });
  }

  registerScopedCss(
    id: string,
    css: string,
    pluginId: string,
    layer: StyleLayerKind = 'custom-css',
  ): Disposable {
    const entry: StoredStylesheet = {
      id,
      pluginId,
      css,
      layer,
      seq: ++this.seq,
    };
    this.stylesheets.push(entry);
    this.notify();

    return toDisposable(() => {
      const idx = this.stylesheets.indexOf(entry);
      if (idx >= 0) {
        this.stylesheets.splice(idx, 1);
        this.notify();
      }
    });
  }

  registerThemePreset(preset: ThemePreset, _pluginId: string): Disposable {
    this.presets.set(preset.id, preset);
    if (this.activeThemeId === null) {
      this.activeThemeId = preset.id;
    }
    this.notify();

    return toDisposable(() => {
      if (this.presets.get(preset.id) === preset) {
        this.presets.delete(preset.id);
        if (this.activeThemeId === preset.id) {
          this.activeThemeId = this.presets.keys().next().value ?? null;
        }
        this.notify();
      }
    });
  }

  getThemePresets(): ReadonlyArray<ThemePreset> {
    return Array.from(this.presets.values());
  }

  setActiveTheme(themeId: string): boolean {
    if (!this.presets.has(themeId)) return false;
    if (this.activeThemeId === themeId) return true;
    this.activeThemeId = themeId;
    this.notify();
    return true;
  }

  getActiveThemeId(): string | null {
    return this.activeThemeId;
  }

  setUserOverride(token: StyleTokenName, value: string | null): void {
    if (value === null || value.trim() === '') {
      delete this.userOverrides[token];
    } else {
      this.userOverrides[token] = value;
    }
    this.notify();
  }

  setUserOverrides(overrides: StyleTokenMap): void {
    for (const key of Object.keys(this.userOverrides)) {
      delete this.userOverrides[key as StyleTokenName];
    }
    for (const [k, v] of Object.entries(overrides)) {
      if (typeof v === 'string' && v.trim() !== '') {
        this.userOverrides[k as StyleTokenName] = v;
      }
    }
    this.notify();
  }

  getUserOverrides(): Readonly<StyleTokenMap> {
    return { ...this.userOverrides };
  }

  resetUserOverrides(): void {
    let hadAny = false;
    for (const key of Object.keys(this.userOverrides)) {
      delete this.userOverrides[key as StyleTokenName];
      hadAny = true;
    }
    if (hadAny) this.notify();
  }

  resolveTokens(): Readonly<Record<string, string>> {
    const resolved: Record<string, string> = {};

    // Combine explicit token layers + active theme preset at layer='theme'
    const combined: Array<{ weight: number; seq: number; tokens: StyleTokenMap }> = [];

    for (const item of this.layers) {
      combined.push({
        weight: LAYER_WEIGHT[item.layer],
        seq: item.seq,
        tokens: item.tokens,
      });
    }

    if (this.activeThemeId) {
      const preset = this.presets.get(this.activeThemeId);
      if (preset) {
        combined.push({
          weight: LAYER_WEIGHT.theme,
          seq: Number.MAX_SAFE_INTEGER - 1,
          tokens: preset.tokens,
        });
      }
    }

    combined.push({
      weight: LAYER_WEIGHT['user-override'],
      seq: Number.MAX_SAFE_INTEGER,
      tokens: this.userOverrides,
    });

    combined.sort((a, b) => (a.weight !== b.weight ? a.weight - b.weight : a.seq - b.seq));

    for (const entry of combined) {
      for (const [key, val] of Object.entries(entry.tokens)) {
        if (typeof val === 'string') {
          resolved[key] = val;
        }
      }
    }

    return resolved;
  }

  getToken(token: StyleTokenName): string | undefined {
    return this.resolveTokens()[token];
  }

  getScopedStylesheets(): ReadonlyArray<ScopedStylesheet> {
    return [...this.stylesheets]
      .sort((a, b) => {
        const wa = LAYER_WEIGHT[a.layer];
        const wb = LAYER_WEIGHT[b.layer];
        if (wa !== wb) return wa - wb;
        return a.seq - b.seq;
      })
      .map(({ id, pluginId, css, layer }) => ({ id, pluginId, css, layer }));
  }

  exportCssText(): string {
    const tokens = this.resolveTokens();
    const lines = Object.entries(tokens)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `  ${k}: ${v};`);
    const rootBlock = `:root {\n${lines.join('\n')}\n}`;
    const extraSheets = this.getScopedStylesheets()
      .map((s) => `/* plugin: ${s.pluginId} (${s.id}) */\n${s.css}`)
      .join('\n\n');
    return extraSheets ? `${rootBlock}\n\n${extraSheets}` : rootBlock;
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
