/* Types for mewVersion.mjs, which vite.config.ts imports (tsconfig.node.json). */
import type { Plugin } from 'vite'

export declare function buildVersion(
  confPath: string,
  env?: Record<string, string | undefined>
): string
export declare function versionRequired(version: string): Plugin
