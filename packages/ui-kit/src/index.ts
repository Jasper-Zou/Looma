/**
 * @looma/ui-kit — Shared Token Catalog & Minimalist UI Primitives (M0 Foundation Stub).
 */
export const LOOMA_PALETTE_IDS = [
  'obsidian-indigo',
  'nordic-teal',
  'atelier-copper',
  'cobalt-precision',
  'rose-quartz',
  'monochrome-ink',
] as const;

export type LoomaPaletteId = (typeof LOOMA_PALETTE_IDS)[number];

export const LOOMA_THEME_MODES = ['light', 'dark', 'eyecare'] as const;

export type LoomaThemeMode = (typeof LOOMA_THEME_MODES)[number];

export const DEFAULT_PALETTE_ID: LoomaPaletteId = 'obsidian-indigo';
export const DEFAULT_THEME_MODE: LoomaThemeMode = 'light';
