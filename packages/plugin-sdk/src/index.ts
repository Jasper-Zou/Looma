/**
 * @looma/plugin-sdk — L1 Public Plugin Contract (M0 Foundation Stub).
 * Full four-plane contracts + F1–F11 interfaces are implemented in M1.
 */
export const LOOMA_SDK_API_VERSION = '1.0.0' as const;

export interface Disposable {
  dispose(): void;
}

export interface ServiceToken<T> {
  readonly id: string;
  readonly __phantom?: T;
}

export function createServiceToken<T>(id: string): ServiceToken<T> {
  return Object.freeze({ id });
}
