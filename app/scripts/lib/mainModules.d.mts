/* Types for mainModules.mjs, which vite.config.ts imports (tsconfig.node.json). */
import type { Plugin } from 'vite'

export declare const MAIN_DENY: string[]
export declare const PINNED_CHUNK: string
export declare function pinnedTest(id: string): boolean
export declare const MODULE_MAP: string
export declare function moduleMapPlugin(): Plugin
export declare function readModuleMap(
  appDir: string,
  distDir: string
):
  | { fresh: false; at: string; manifest?: undefined; chunks?: undefined }
  | {
      fresh: boolean
      at: string
      manifest: Record<string, { file?: string; isEntry?: boolean; imports?: string[] }>
      chunks: Record<string, string[]>
    }
export declare function mainModules(chunks: Record<string, string[]>, eager: Set<string>): string[]
export declare function moduleHash(modules: string[]): string
export declare function deniedIn(modules: string[], deny?: string[]): string[]
export declare function ridesIn(
  chunks: Record<string, string[]>,
  deny?: string[]
): Record<string, string[]>
