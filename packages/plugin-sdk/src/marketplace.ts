import type { PluginCapability, PluginManifest } from './plugin.ts';

export type MarketplaceCategory =
  'all' | 'editor' | 'theme' | 'shell' | 'living-doc' | 'productivity' | 'other';

export interface MarketplacePluginEntry {
  readonly id: string;
  readonly name: string;
  readonly nameEn?: string;
  readonly description: string;
  readonly descriptionEn?: string;
  readonly author: string;
  readonly official: boolean;
  readonly category: Exclude<MarketplaceCategory, 'all'>;
  readonly repository: string;
  readonly homepage?: string;
  readonly license: string;
  readonly keywords?: ReadonlyArray<string>;
  readonly latestVersion: string;
  readonly apiVersion: string;
  readonly downloadUrl: string;
  /** Lowercase 64-char hex SHA-256 digest of the release `.zip` archive. */
  readonly sha256: string;
  readonly sizeBytes?: number;
  readonly updatedAt?: string;
  readonly capabilities: ReadonlyArray<PluginCapability>;
  readonly changelog?: string;
}

export interface MarketplaceRegistryIndex {
  readonly schemaVersion: 1;
  readonly updatedAt: string;
  /** Legacy alias kept optional for backwards compatibility. */
  readonly generatedAt?: string;
  readonly plugins: ReadonlyArray<MarketplacePluginEntry>;
}

export interface MarketplaceIndexFetchResult {
  readonly index: MarketplaceRegistryIndex;
  readonly sourceUrl: string;
  readonly fromCache: boolean;
}

export interface MarketplaceInstallRequest {
  readonly pluginId: string;
  readonly downloadUrl: string;
  readonly expectedSha256: string;
  readonly expectedVersion?: string;
  /** Exact capability set consented by the user; any extra capability inside manifest.json is rejected. */
  readonly expectedCapabilities?: ReadonlyArray<PluginCapability>;
  /** Optional user-configured HTTPS acceleration prefix (e.g. `https://mirror.example.com/`). */
  readonly mirrorPrefix?: string;
}

export interface LocalZipInspectResult {
  readonly zipPath: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly manifest: PluginManifest;
}

export interface MarketplaceInstallResult {
  readonly pluginId: string;
  readonly version: string;
  readonly installDir: string;
  readonly manifest: PluginManifest;
  readonly hadPrevious: boolean;
  readonly backupDir?: string;
}
