import { LOOMA_SDK_API_VERSION } from '@looma/plugin-sdk';

/**
 * @looma/kernel — L0 Microkernel Entry (M0 Foundation Stub).
 * Full ServiceRegistry, PluginManager, EventBus, ContextKey, StyleToken,
 * DocExtensionBridge, WorkspaceIndex, Profile & VFS services land in M1.
 */
export interface KernelInfo {
  readonly name: 'looma-kernel';
  readonly sdkApiVersion: typeof LOOMA_SDK_API_VERSION;
}

export function getKernelInfo(): KernelInfo {
  return {
    name: 'looma-kernel',
    sdkApiVersion: LOOMA_SDK_API_VERSION,
  };
}
