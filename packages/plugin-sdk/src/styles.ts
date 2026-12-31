import type { Disposable } from './disposable.ts';

/**
 * F1: Full semantic CSS design token contract consumed by all built-in,
 * example, and third-party plugins.
 */
export type CoreStyleTokenName =
  // Panel & Surface Colors
  | '--looma-bg-canvas'
  | '--looma-bg-sidebar'
  | '--looma-bg-titlebar'
  | '--looma-bg-statusbar'
  | '--looma-bg-elevated'
  | '--looma-bg-hover'
  | '--looma-bg-active'
  | '--looma-border-subtle'
  | '--looma-border-strong'
  // Text, Accent & Semantic Syntax Colors
  | '--looma-fg-primary'
  | '--looma-fg-secondary'
  | '--looma-fg-muted'
  | '--looma-accent'
  | '--looma-accent-fg'
  | '--looma-accent-soft'
  | '--looma-danger'
  | '--looma-warning'
  | '--looma-success'
  | '--looma-syntax-heading'
  | '--looma-syntax-link'
  | '--looma-syntax-code-fg'
  | '--looma-syntax-code-bg'
  | '--looma-syntax-quote'
  | '--looma-tok-string'
  | '--looma-tok-number'
  | '--looma-tok-func'
  | '--looma-selection-bg'
  // Typography & Reading Rhythm
  | '--looma-font-ui'
  | '--looma-font-editor'
  | '--looma-font-mono'
  | '--looma-font-size-ui'
  | '--looma-font-size-editor'
  | '--looma-line-height'
  | '--looma-paragraph-gap'
  | '--looma-heading-scale-h1'
  | '--looma-heading-scale-h2'
  | '--looma-heading-scale-h3'
  | '--looma-heading-scale-h4'
  | '--looma-heading-scale-h5'
  | '--looma-heading-scale-h6'
  | '--looma-editor-max-width'
  // Panel Geometry, Radius & Density
  | '--looma-titlebar-height'
  | '--looma-statusbar-height'
  | '--looma-sidebar-width'
  | '--looma-rightbar-width'
  | '--looma-radius-sm'
  | '--looma-radius-md'
  | '--looma-radius-lg'
  | '--looma-density-scale'
  | '--looma-panel-gap';

export type StyleTokenName = CoreStyleTokenName | `--looma-${string}`;

export type StyleTokenMap = Partial<Record<StyleTokenName, string>>;

/**
 * Five-layer cascade priority (low -> high):
 * defaults (0) < theme (1) < style-pack (2) < user-override (3) < custom-css (4)
 */
export type StyleLayerKind = 'defaults' | 'theme' | 'style-pack' | 'user-override' | 'custom-css';

export type ThemeMode = 'light' | 'dark' | 'eyecare';

export interface ThemePreset {
  readonly id: string;
  readonly paletteId: string;
  readonly mode: ThemeMode;
  readonly name: string;
  readonly description?: string;
  readonly tokens: StyleTokenMap;
}

export interface ScopedStylesheet {
  readonly id: string;
  readonly pluginId: string;
  readonly css: string;
  readonly layer: StyleLayerKind;
}

export interface IStyleTokenService {
  registerTokenLayer(
    id: string,
    layer: Exclude<StyleLayerKind, 'custom-css'>,
    tokens: StyleTokenMap,
    pluginId: string,
  ): Disposable;
  registerScopedCss(id: string, css: string, pluginId: string, layer?: StyleLayerKind): Disposable;
  registerThemePreset(preset: ThemePreset, pluginId: string): Disposable;
  getThemePresets(): ReadonlyArray<ThemePreset>;
  setActiveTheme(themeId: string): boolean;
  getActiveThemeId(): string | null;
  setUserOverride(token: StyleTokenName, value: string | null): void;
  setUserOverrides(overrides: StyleTokenMap): void;
  getUserOverrides(): Readonly<StyleTokenMap>;
  resetUserOverrides(): void;
  resolveTokens(): Readonly<Record<string, string>>;
  getToken(token: StyleTokenName): string | undefined;
  getScopedStylesheets(): ReadonlyArray<ScopedStylesheet>;
  exportCssText(): string;
  onDidChange(listener: () => void): Disposable;
}
