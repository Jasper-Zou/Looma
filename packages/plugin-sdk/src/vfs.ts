import type { Disposable } from './disposable.ts';
import type { LineEnding } from './document.ts';
import { createServiceToken } from './services.ts';

export interface VfsFilePayload {
  readonly path: string;
  readonly content: string;
  readonly eol: LineEnding;
  readonly mtime: number;
  readonly dir: string;
}

export interface VfsTreeNode {
  readonly type: 'file' | 'dir';
  readonly name: string;
  readonly path: string;
  /** Last modified timestamp in ms for files, enabling zero-read incremental workspace indexing. */
  readonly mtime?: number;
  readonly children?: ReadonlyArray<VfsTreeNode>;
}

export interface VfsScanOptions {
  /** Extra lowercase file extensions (e.g. `['.csv', '.kanban']`) from registered IViewProviders (F11). */
  readonly extraExtensions?: ReadonlyArray<string>;
}

export interface VfsScanResult {
  readonly dir: string;
  readonly name: string;
  readonly children: ReadonlyArray<VfsTreeNode>;
  readonly truncated: boolean;
}

export interface VfsSearchHit {
  readonly path: string;
  readonly name: string;
  readonly line: number;
  readonly column: number;
  readonly preview: string;
}

export interface VfsExternalChangeEvent {
  readonly path: string;
  readonly kind: 'changed' | 'deleted';
  readonly mtime?: number;
}

export interface PortableModeInfo {
  readonly isPortable: boolean;
  readonly appDir: string;
  readonly userDataDir: string;
  readonly reason: 'marker-file' | 'userdata-dir' | 'system-default' | 'readonly-fallback';
}

export interface IVfsService {
  readFile(filePath: string): Promise<VfsFilePayload>;
  writeFile(
    filePath: string,
    content: string,
    eol: LineEnding,
  ): Promise<{ path: string; mtime: number }>;
  createFileInDir(
    dir: string,
    name?: string,
    content?: string,
    eol?: LineEnding,
  ): Promise<VfsFilePayload & { name: string }>;
  createFolder(dir: string, name?: string): Promise<{ path: string; name: string; dir: string }>;
  /** Releases subtree watchers before rename to prevent Windows EBUSY (Invariant #14). */
  rename(
    oldPath: string,
    newName: string,
  ): Promise<{
    isDir: boolean;
    oldPath: string;
    newPath: string;
    name: string;
    unchanged?: boolean;
  }>;
  /** Releases subtree watchers before move and prevents moving folder into itself/child. */
  move(
    srcPath: string,
    destDir: string,
  ): Promise<{
    isDir: boolean;
    oldPath: string;
    newPath: string;
    name: string;
    unchanged?: boolean;
  }>;
  /** Releases subtree watchers and moves target to system trash (Invariant #18). */
  trash(targetPath: string): Promise<{ isDir: boolean; path: string }>;
  scanDirectory(dir: string, options?: VfsScanOptions): Promise<VfsScanResult>;
  searchInDirectory(
    dir: string,
    query: string,
    options?: { caseSensitive?: boolean; regex?: boolean; maxHits?: number },
  ): Promise<ReadonlyArray<VfsSearchHit>>;
  watchFile(filePath: string): Disposable;
  unwatchFile(filePath: string): void;
  releaseWatchersUnder(targetPath: string): ReadonlyArray<string>;
  onExternalChange(listener: (event: VfsExternalChangeEvent) => void): Disposable;
  getPortableInfo(): PortableModeInfo;
}

export const VfsServiceToken = createServiceToken<IVfsService>('looma.vfs');
