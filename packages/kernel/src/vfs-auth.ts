import fs from 'node:fs';
import path from 'node:path';
import { normalizePathKey } from '@looma/plugin-sdk';

/**
 * Resolve a path using `fs.realpathSync` when it exists, or resolve the nearest existing
 * ancestor via `fs.realpathSync` and re-attach remaining segments (for newly created files/dirs).
 * Prevents symlink-based directory escape attacks.
 */
function resolveRealOrNearestAncestor(targetPath: string): string {
  const abs = path.resolve(targetPath);
  try {
    return fs.realpathSync(abs);
  } catch {
    const tail: string[] = [];
    let cur = abs;
    while (true) {
      const parent = path.dirname(cur);
      if (parent === cur) break;
      tail.unshift(path.basename(cur));
      cur = parent;
      try {
        const realAncestor = fs.realpathSync(cur);
        return path.join(realAncestor, ...tail);
      } catch {
        // Keep walking up
      }
    }
    return abs;
  }
}

/**
 * Main-Process VFS Authorized Path Boundary (V1.1 Security Hardening).
 * Ensures renderer IPC calls can only read/write/scan/delete inside directories or files
 * explicitly authorized by user actions (native OS dialogs, CLI args, drag-drop, UserData,
 * or persisted session roots/files).
 */
export class VfsPathAuthorizer {
  private readonly roots = new Set<string>();
  private readonly readRoots = new Set<string>();
  private readonly files = new Set<string>();
  private readonly caseInsensitive?: boolean;

  constructor(options?: { readonly caseInsensitive?: boolean }) {
    this.caseInsensitive = options?.caseInsensitive;
  }

  authorizeRoot(dirPath: string): void {
    if (!dirPath) return;
    const real = resolveRealOrNearestAncestor(dirPath);
    this.roots.add(this.keyOf(real));
  }

  /** Grant read-only boundary access (e.g. standalone document sibling images) without granting write access. */
  authorizeReadRoot(dirPath: string): void {
    if (!dirPath) return;
    const real = resolveRealOrNearestAncestor(dirPath);
    this.readRoots.add(this.keyOf(real));
  }

  authorizeFile(filePath: string): void {
    if (!filePath) return;
    const real = resolveRealOrNearestAncestor(filePath);
    this.files.add(this.keyOf(real));
  }

  isAllowed(targetPath: string): boolean {
    if (!targetPath) return false;
    const real = resolveRealOrNearestAncestor(targetPath);
    const key = this.keyOf(real);
    if (this.files.has(key)) return true;
    return this.matchesAnyRoot(key, this.roots);
  }

  isReadAllowed(targetPath: string): boolean {
    if (!targetPath) return false;
    const real = resolveRealOrNearestAncestor(targetPath);
    const key = this.keyOf(real);
    if (this.files.has(key)) return true;
    return this.matchesAnyRoot(key, this.roots) || this.matchesAnyRoot(key, this.readRoots);
  }

  assertAllowed(targetPath: string, operation = 'access'): void {
    if (!this.isAllowed(targetPath)) {
      throw new Error(
        `Blocked unauthorized VFS ${operation} outside user-authorized workspace paths`,
      );
    }
  }

  assertReadAllowed(targetPath: string, operation = 'read'): void {
    if (!this.isReadAllowed(targetPath)) {
      throw new Error(
        `Blocked unauthorized VFS ${operation} outside user-authorized workspace paths`,
      );
    }
  }

  private matchesAnyRoot(key: string, set: ReadonlySet<string>): boolean {
    for (const root of set) {
      if (key === root || key.startsWith(root === '/' ? '/' : `${root}/`)) {
        return true;
      }
    }
    return false;
  }

  private keyOf(p: string): string {
    return normalizePathKey(p, this.caseInsensitive);
  }
}
