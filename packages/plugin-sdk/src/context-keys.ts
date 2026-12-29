import type { Disposable } from './disposable.ts';

export type ContextKeyValue = string | number | boolean | null | undefined;

/**
 * F4: Context Key Expression Engine (`when` clauses such as
 * `"editorFocus && !modalOpen && viewMode == 'live'"`).
 */
export interface IContextKeyService {
  set(key: string, value: ContextKeyValue): void;
  delete(key: string): void;
  get(key: string): ContextKeyValue;
  getAll(): Readonly<Record<string, ContextKeyValue>>;
  /** Empty or undefined `when` expression always evaluates to true. */
  evaluate(whenExpr?: string): boolean;
  onDidChange(listener: (changedKeys: ReadonlyArray<string>) => void): Disposable;
}
