import { getKernelInfo } from '@looma/kernel';
import { DEFAULT_PALETTE_ID, DEFAULT_THEME_MODE } from '@looma/ui-kit';

/**
 * @looma/desktop — Electron Host Bootstrap Stub (M0).
 * Main / Preload / Renderer processes are wired up in M2.
 */
export function getDesktopBootstrapMeta() {
  return {
    appName: 'Looma',
    kernel: getKernelInfo(),
    defaultPalette: DEFAULT_PALETTE_ID,
    defaultMode: DEFAULT_THEME_MODE,
  };
}
