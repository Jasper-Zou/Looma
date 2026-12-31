import type { StyleTokenMap, ThemeMode, ThemePreset } from '@looma/plugin-sdk';

export const LOOMA_PALETTE_IDS = [
  'obsidian-indigo',
  'nordic-teal',
  'atelier-copper',
  'cobalt-precision',
  'rose-quartz',
  'monochrome-ink',
] as const;

export type LoomaPaletteId = (typeof LOOMA_PALETTE_IDS)[number];

export const LOOMA_THEME_MODES: ReadonlyArray<ThemeMode> = ['light', 'dark', 'eyecare'];
export type LoomaThemeMode = ThemeMode;

export const DEFAULT_PALETTE_ID: LoomaPaletteId = 'obsidian-indigo';
export const DEFAULT_THEME_MODE: LoomaThemeMode = 'light';
export const DEFAULT_THEME_ID = `${DEFAULT_PALETTE_ID}.${DEFAULT_THEME_MODE}` as const;

export interface PaletteDescriptor {
  readonly id: LoomaPaletteId;
  readonly name: string;
  readonly nameZh: string;
  readonly description: string;
  readonly previewAccent: string;
}

export const LOOMA_PALETTES: ReadonlyArray<PaletteDescriptor> = [
  {
    id: 'obsidian-indigo',
    name: 'Obsidian Indigo',
    nameZh: '曜石靛紫',
    description: 'Linear-inspired cool indigo-violet precision palette',
    previewAccent: '#5E6AD2',
  },
  {
    id: 'nordic-teal',
    name: 'Nordic Teal',
    nameZh: '极光青翠',
    description: 'Crisp emerald-teal & bamboo-sage eye-care palette',
    previewAccent: '#0D9488',
  },
  {
    id: 'atelier-copper',
    name: 'Atelier Copper',
    nameZh: '暖铜陶韵',
    description: 'Warm editorial paper & terracotta-amber writing palette',
    previewAccent: '#C86D3B',
  },
  {
    id: 'cobalt-precision',
    name: 'Cobalt Precision',
    nameZh: '钴蓝精工',
    description: 'Clean Swiss-blue engineering contrast palette',
    previewAccent: '#2563EB',
  },
  {
    id: 'rose-quartz',
    name: 'Rose Quartz',
    nameZh: '暮樱绯霞',
    description: 'Refined muted rose-plum editorial palette',
    previewAccent: '#BE4B6E',
  },
  {
    id: 'monochrome-ink',
    name: 'Monochrome Ink',
    nameZh: '墨玉极简',
    description: 'Zero-distraction monochrome graphite & newsprint palette',
    previewAccent: '#18181B',
  },
];

interface ModeColors {
  readonly canvas: string;
  readonly sidebar: string;
  readonly elevated: string;
  readonly hover: string;
  readonly borderSubtle: string;
  readonly borderStrong: string;
  readonly fgPrimary: string;
  readonly fgSecondary: string;
  readonly fgMuted: string;
  readonly accent: string;
  readonly accentFg: string;
  readonly accentSoft: string;
  readonly codeBg: string;
  readonly selectionBg: string;
}

const SEMANTIC_SYNTAX_BY_MODE: Record<
  LoomaThemeMode,
  {
    readonly danger: string;
    readonly warning: string;
    readonly success: string;
    readonly tokString: string;
    readonly tokNumber: string;
    readonly tokFunc: string;
  }
> = {
  light: {
    danger: '#DC2626',
    warning: '#B45309',
    success: '#15803D',
    tokString: '#047857',
    tokNumber: '#B45309',
    tokFunc: '#0369A1',
  },
  dark: {
    danger: '#F87171',
    warning: '#FBBF24',
    success: '#4ADE80',
    tokString: '#34D399',
    tokNumber: '#FBBF24',
    tokFunc: '#38BDF8',
  },
  eyecare: {
    danger: '#B91C1C',
    warning: '#9A3412',
    success: '#166534',
    tokString: '#065F46',
    tokNumber: '#9A3412',
    tokFunc: '#075985',
  },
};

function buildTokens(c: ModeColors, mode: LoomaThemeMode): StyleTokenMap {
  const sem = SEMANTIC_SYNTAX_BY_MODE[mode];
  return {
    '--looma-bg-canvas': c.canvas,
    '--looma-bg-sidebar': c.sidebar,
    '--looma-bg-titlebar': c.sidebar,
    '--looma-bg-statusbar': c.sidebar,
    '--looma-bg-elevated': c.elevated,
    '--looma-bg-hover': c.hover,
    '--looma-bg-active': c.accentSoft,
    '--looma-border-subtle': c.borderSubtle,
    '--looma-border-strong': c.borderStrong,
    '--looma-fg-primary': c.fgPrimary,
    '--looma-fg-secondary': c.fgSecondary,
    '--looma-fg-muted': c.fgMuted,
    '--looma-accent': c.accent,
    '--looma-accent-fg': c.accentFg,
    '--looma-accent-soft': c.accentSoft,
    '--looma-danger': sem.danger,
    '--looma-warning': sem.warning,
    '--looma-success': sem.success,
    '--looma-syntax-heading': c.fgPrimary,
    '--looma-syntax-link': c.accent,
    '--looma-syntax-code-fg': c.accent,
    '--looma-syntax-code-bg': c.codeBg,
    '--looma-syntax-quote': c.fgSecondary,
    '--looma-tok-string': sem.tokString,
    '--looma-tok-number': sem.tokNumber,
    '--looma-tok-func': sem.tokFunc,
    '--looma-selection-bg': c.selectionBg,
  };
}

const PALETTE_MODES: Record<LoomaPaletteId, Record<LoomaThemeMode, ModeColors>> = {
  'obsidian-indigo': {
    light: {
      canvas: '#FAFAFB',
      sidebar: '#F3F4F6',
      elevated: '#FFFFFF',
      hover: 'rgba(20, 21, 26, 0.05)',
      borderSubtle: 'rgba(20, 21, 26, 0.08)',
      borderStrong: 'rgba(20, 21, 26, 0.16)',
      fgPrimary: '#14151A',
      fgSecondary: '#4A5060',
      fgMuted: '#767D8F',
      accent: '#5E6AD2',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(94, 106, 210, 0.12)',
      codeBg: 'rgba(94, 106, 210, 0.08)',
      selectionBg: 'rgba(94, 106, 210, 0.22)',
    },
    dark: {
      canvas: '#0F1117',
      sidebar: '#161922',
      elevated: '#1C202B',
      hover: 'rgba(229, 231, 235, 0.06)',
      borderSubtle: 'rgba(229, 231, 235, 0.08)',
      borderStrong: 'rgba(229, 231, 235, 0.16)',
      fgPrimary: '#E5E7EB',
      fgSecondary: '#A8B0C2',
      fgMuted: '#788095',
      accent: '#7C86F7',
      accentFg: '#0F1117',
      accentSoft: 'rgba(124, 134, 247, 0.16)',
      codeBg: 'rgba(124, 134, 247, 0.13)',
      selectionBg: 'rgba(124, 134, 247, 0.28)',
    },
    eyecare: {
      canvas: '#F3F2EC',
      sidebar: '#EAE8DF',
      elevated: '#F9F8F3',
      hover: 'rgba(38, 42, 46, 0.05)',
      borderSubtle: 'rgba(38, 42, 46, 0.09)',
      borderStrong: 'rgba(38, 42, 46, 0.18)',
      fgPrimary: '#262A2E',
      fgSecondary: '#525860',
      fgMuted: '#767D84',
      accent: '#4E6E81',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(78, 110, 129, 0.14)',
      codeBg: 'rgba(78, 110, 129, 0.10)',
      selectionBg: 'rgba(78, 110, 129, 0.22)',
    },
  },
  'nordic-teal': {
    light: {
      canvas: '#F9FBFA',
      sidebar: '#EFF4F3',
      elevated: '#FFFFFF',
      hover: 'rgba(19, 32, 30, 0.05)',
      borderSubtle: 'rgba(19, 32, 30, 0.08)',
      borderStrong: 'rgba(19, 32, 30, 0.16)',
      fgPrimary: '#13201E',
      fgSecondary: '#435955',
      fgMuted: '#68807B',
      accent: '#0D9488',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(13, 148, 136, 0.12)',
      codeBg: 'rgba(13, 148, 136, 0.09)',
      selectionBg: 'rgba(13, 148, 136, 0.22)',
    },
    dark: {
      canvas: '#0D1314',
      sidebar: '#141C1E',
      elevated: '#1B2528',
      hover: 'rgba(228, 236, 235, 0.06)',
      borderSubtle: 'rgba(228, 236, 235, 0.08)',
      borderStrong: 'rgba(228, 236, 235, 0.16)',
      fgPrimary: '#E4ECEB',
      fgSecondary: '#9FB5B2',
      fgMuted: '#6E8582',
      accent: '#2DD4BF',
      accentFg: '#08201E',
      accentSoft: 'rgba(45, 212, 191, 0.16)',
      codeBg: 'rgba(45, 212, 191, 0.12)',
      selectionBg: 'rgba(45, 212, 191, 0.26)',
    },
    eyecare: {
      canvas: '#EEF4EF',
      sidebar: '#E3ECE5',
      elevated: '#F5F9F6',
      hover: 'rgba(31, 48, 42, 0.05)',
      borderSubtle: 'rgba(31, 48, 42, 0.09)',
      borderStrong: 'rgba(31, 48, 42, 0.18)',
      fgPrimary: '#1F302A',
      fgSecondary: '#475F56',
      fgMuted: '#688076',
      accent: '#2B7A69',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(43, 122, 105, 0.14)',
      codeBg: 'rgba(43, 122, 105, 0.10)',
      selectionBg: 'rgba(43, 122, 105, 0.22)',
    },
  },
  'atelier-copper': {
    light: {
      canvas: '#FCFBF8',
      sidebar: '#F4F1EA',
      elevated: '#FFFFFF',
      hover: 'rgba(28, 25, 23, 0.05)',
      borderSubtle: 'rgba(28, 25, 23, 0.08)',
      borderStrong: 'rgba(28, 25, 23, 0.16)',
      fgPrimary: '#1C1917',
      fgSecondary: '#574F48',
      fgMuted: '#7D7369',
      accent: '#C86D3B',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(200, 109, 59, 0.13)',
      codeBg: 'rgba(200, 109, 59, 0.09)',
      selectionBg: 'rgba(200, 109, 59, 0.22)',
    },
    dark: {
      canvas: '#141311',
      sidebar: '#1D1B18',
      elevated: '#26231F',
      hover: 'rgba(236, 232, 224, 0.06)',
      borderSubtle: 'rgba(236, 232, 224, 0.08)',
      borderStrong: 'rgba(236, 232, 224, 0.16)',
      fgPrimary: '#ECE8E0',
      fgSecondary: '#B5ACA0',
      fgMuted: '#877E73',
      accent: '#E08B56',
      accentFg: '#1B140E',
      accentSoft: 'rgba(224, 139, 86, 0.16)',
      codeBg: 'rgba(224, 139, 86, 0.13)',
      selectionBg: 'rgba(224, 139, 86, 0.26)',
    },
    eyecare: {
      canvas: '#F4EFE2',
      sidebar: '#EAE2D0',
      elevated: '#FAF6EC',
      hover: 'rgba(51, 43, 36, 0.05)',
      borderSubtle: 'rgba(51, 43, 36, 0.09)',
      borderStrong: 'rgba(51, 43, 36, 0.18)',
      fgPrimary: '#332B24',
      fgSecondary: '#615448',
      fgMuted: '#85776A',
      accent: '#9E6234',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(158, 98, 52, 0.14)',
      codeBg: 'rgba(158, 98, 52, 0.10)',
      selectionBg: 'rgba(158, 98, 52, 0.22)',
    },
  },
  'cobalt-precision': {
    light: {
      canvas: '#FFFFFF',
      sidebar: '#F4F6FA',
      elevated: '#FFFFFF',
      hover: 'rgba(17, 24, 39, 0.05)',
      borderSubtle: 'rgba(17, 24, 39, 0.08)',
      borderStrong: 'rgba(17, 24, 39, 0.16)',
      fgPrimary: '#111827',
      fgSecondary: '#475569',
      fgMuted: '#64748B',
      accent: '#2563EB',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(37, 99, 235, 0.11)',
      codeBg: 'rgba(37, 99, 235, 0.08)',
      selectionBg: 'rgba(37, 99, 235, 0.20)',
    },
    dark: {
      canvas: '#0C111B',
      sidebar: '#131B2A',
      elevated: '#1B2538',
      hover: 'rgba(230, 237, 247, 0.06)',
      borderSubtle: 'rgba(230, 237, 247, 0.08)',
      borderStrong: 'rgba(230, 237, 247, 0.16)',
      fgPrimary: '#E6EDF7',
      fgSecondary: '#9FB0CA',
      fgMuted: '#7285A3',
      accent: '#60A5FA',
      accentFg: '#0A1324',
      accentSoft: 'rgba(96, 165, 250, 0.16)',
      codeBg: 'rgba(96, 165, 250, 0.13)',
      selectionBg: 'rgba(96, 165, 250, 0.26)',
    },
    eyecare: {
      canvas: '#F2F4F0',
      sidebar: '#E7ECE6',
      elevated: '#F8FAF7',
      hover: 'rgba(35, 45, 46, 0.05)',
      borderSubtle: 'rgba(35, 45, 46, 0.09)',
      borderStrong: 'rgba(35, 45, 46, 0.18)',
      fgPrimary: '#232D2E',
      fgSecondary: '#4C5B5D',
      fgMuted: '#6D7E80',
      accent: '#33658A',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(51, 101, 138, 0.14)',
      codeBg: 'rgba(51, 101, 138, 0.10)',
      selectionBg: 'rgba(51, 101, 138, 0.22)',
    },
  },
  'rose-quartz': {
    light: {
      canvas: '#FDFBFC',
      sidebar: '#F6F0F2',
      elevated: '#FFFFFF',
      hover: 'rgba(34, 24, 28, 0.05)',
      borderSubtle: 'rgba(34, 24, 28, 0.08)',
      borderStrong: 'rgba(34, 24, 28, 0.16)',
      fgPrimary: '#22181C',
      fgSecondary: '#5F4E56',
      fgMuted: '#827078',
      accent: '#BE4B6E',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(190, 75, 110, 0.12)',
      codeBg: 'rgba(190, 75, 110, 0.08)',
      selectionBg: 'rgba(190, 75, 110, 0.20)',
    },
    dark: {
      canvas: '#141013',
      sidebar: '#1D171B',
      elevated: '#271F24',
      hover: 'rgba(239, 231, 234, 0.06)',
      borderSubtle: 'rgba(239, 231, 234, 0.08)',
      borderStrong: 'rgba(239, 231, 234, 0.16)',
      fgPrimary: '#EFE7EA',
      fgSecondary: '#BAABB1',
      fgMuted: '#8D7C83',
      accent: '#F4729A',
      accentFg: '#220E16',
      accentSoft: 'rgba(244, 114, 154, 0.16)',
      codeBg: 'rgba(244, 114, 154, 0.13)',
      selectionBg: 'rgba(244, 114, 154, 0.26)',
    },
    eyecare: {
      canvas: '#F6F1EC',
      sidebar: '#ECE4DC',
      elevated: '#FBF8F4',
      hover: 'rgba(50, 39, 38, 0.05)',
      borderSubtle: 'rgba(50, 39, 38, 0.09)',
      borderStrong: 'rgba(50, 39, 38, 0.18)',
      fgPrimary: '#322726',
      fgSecondary: '#635351',
      fgMuted: '#857472',
      accent: '#9D4E63',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(157, 78, 99, 0.14)',
      codeBg: 'rgba(157, 78, 99, 0.10)',
      selectionBg: 'rgba(157, 78, 99, 0.22)',
    },
  },
  'monochrome-ink': {
    light: {
      canvas: '#FFFFFF',
      sidebar: '#F5F5F6',
      elevated: '#FFFFFF',
      hover: 'rgba(20, 20, 22, 0.05)',
      borderSubtle: 'rgba(20, 20, 22, 0.08)',
      borderStrong: 'rgba(20, 20, 22, 0.16)',
      fgPrimary: '#141416',
      fgSecondary: '#52525B',
      fgMuted: '#71717A',
      accent: '#18181B',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(24, 24, 27, 0.08)',
      codeBg: 'rgba(24, 24, 27, 0.06)',
      selectionBg: 'rgba(24, 24, 27, 0.16)',
    },
    dark: {
      canvas: '#0E0E10',
      sidebar: '#161619',
      elevated: '#1F1F23',
      hover: 'rgba(236, 236, 239, 0.06)',
      borderSubtle: 'rgba(236, 236, 239, 0.08)',
      borderStrong: 'rgba(236, 236, 239, 0.16)',
      fgPrimary: '#ECECEF',
      fgSecondary: '#A8A8B3',
      fgMuted: '#7E7E8A',
      accent: '#E4E4E7',
      accentFg: '#0E0E10',
      accentSoft: 'rgba(228, 228, 231, 0.13)',
      codeBg: 'rgba(228, 228, 231, 0.10)',
      selectionBg: 'rgba(228, 228, 231, 0.22)',
    },
    eyecare: {
      canvas: '#F2F0EA',
      sidebar: '#E7E4DC',
      elevated: '#F8F6F1',
      hover: 'rgba(38, 37, 34, 0.05)',
      borderSubtle: 'rgba(38, 37, 34, 0.09)',
      borderStrong: 'rgba(38, 37, 34, 0.18)',
      fgPrimary: '#262522',
      fgSecondary: '#57544E',
      fgMuted: '#78746C',
      accent: '#44403C',
      accentFg: '#FFFFFF',
      accentSoft: 'rgba(68, 64, 60, 0.12)',
      codeBg: 'rgba(68, 64, 60, 0.09)',
      selectionBg: 'rgba(68, 64, 60, 0.20)',
    },
  },
};

const MODE_LABELS: Record<LoomaThemeMode, string> = {
  light: '浅色 Light',
  dark: '深色 Dark',
  eyecare: '护眼 Eye-Care',
};

/**
 * Full 18 built-in theme presets (6 approved color families × 3 light/dark/eye-care modes).
 */
export const BUILTIN_THEME_PRESETS: ReadonlyArray<ThemePreset> = LOOMA_PALETTES.flatMap((pal) =>
  LOOMA_THEME_MODES.map((mode) => ({
    id: `${pal.id}.${mode}`,
    paletteId: pal.id,
    mode,
    name: `${pal.nameZh} · ${MODE_LABELS[mode]}`,
    description: pal.description,
    tokens: buildTokens(PALETTE_MODES[pal.id][mode], mode),
  })),
);
