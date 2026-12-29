import {
  toDisposable,
  type Disposable,
  type ILayoutEngine,
  type LayoutBlueprint,
  type LayoutRegionConfig,
} from '@looma/plugin-sdk';

export const DEFAULT_LAYOUT_BLUEPRINT: LayoutBlueprint = {
  id: 'default',
  version: 1,
  regions: {
    titlebar: { visible: true, size: 44, order: 0 },
    sidebar: { visible: true, size: 272, minSize: 200, maxSize: 480, order: 1 },
    'sidebar.split': { visible: true, ratio: 0.58, order: 0 },
    'sidebar.open': { visible: true, collapsed: false, ratio: 0.34, order: 0 },
    'sidebar.folder': { visible: true, collapsed: false, ratio: 0.66, order: 1 },
    'sidebar.outline': { visible: true, collapsed: false, ratio: 0.42, order: 2 },
    main: { visible: true, minSize: 360, order: 2 },
    rightbar: { visible: false, size: 288, minSize: 220, maxSize: 480, order: 3 },
    statusbar: { visible: true, size: 28, order: 4 },
  },
};

function cloneBlueprint(bp: LayoutBlueprint): LayoutBlueprint {
  const regions: Record<string, LayoutRegionConfig> = {};
  for (const [k, v] of Object.entries(bp.regions)) {
    regions[k] = { ...v };
  }
  return { id: bp.id, version: bp.version, regions };
}

export class LayoutEngine implements ILayoutEngine {
  private blueprint: LayoutBlueprint;
  private readonly listeners = new Set<(bp: LayoutBlueprint) => void>();

  constructor(initial?: LayoutBlueprint) {
    this.blueprint = cloneBlueprint(initial ?? DEFAULT_LAYOUT_BLUEPRINT);
  }

  getBlueprint(): LayoutBlueprint {
    return cloneBlueprint(this.blueprint);
  }

  applyBlueprint(blueprint: LayoutBlueprint): void {
    this.blueprint = cloneBlueprint(blueprint);
    this.notify();
  }

  updateRegion(regionId: string, patch: Partial<LayoutRegionConfig>): void {
    const prev = this.blueprint.regions[regionId] ?? { visible: true };
    const nextRegion: LayoutRegionConfig = { ...prev, ...patch };
    this.blueprint = {
      ...this.blueprint,
      regions: {
        ...this.blueprint.regions,
        [regionId]: nextRegion,
      },
    };
    this.notify();
  }

  exportBlueprint(): string {
    return JSON.stringify(this.blueprint, null, 2);
  }

  importBlueprint(json: string): LayoutBlueprint {
    const parsed = JSON.parse(json) as unknown;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof (parsed as LayoutBlueprint).id !== 'string' ||
      typeof (parsed as LayoutBlueprint).version !== 'number' ||
      !(parsed as LayoutBlueprint).regions ||
      typeof (parsed as LayoutBlueprint).regions !== 'object'
    ) {
      throw new Error('Invalid LayoutBlueprint JSON format');
    }
    const next = cloneBlueprint(parsed as LayoutBlueprint);
    this.applyBlueprint(next);
    return next;
  }

  onDidChange(listener: (blueprint: LayoutBlueprint) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    const snap = this.getBlueprint();
    for (const fn of [...this.listeners]) fn(snap);
  }
}
