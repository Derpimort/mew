/* Types for appGroup.mjs, which vite.config.ts imports (tsconfig.node.json). */
import type { Plugin } from 'vite'

export interface ChunkBuild {
  chunks: Record<string, string[]>
  importers: Record<string, { static: string[]; dynamic: string[] }>
  eager: Set<string>
}
export interface AppGroupMove {
  module: string
  into: 'first load' | 'lazy'
  eagerImporters: string[]
  lazyImporters: string[]
  lazyThroughEager: string[]
  dynamicImporters: string[]
  grouped: string[]
  plain: string[]
}

export declare const CHUNK_MODULES: string
export declare function chunkModulesPlugin(): Plugin
export declare function readBuild(
  distDir: string,
  eagerFiles: (manifest: unknown) => Set<string>
): ChunkBuild
export declare function appGroupMoves(grouped: ChunkBuild, plain: ChunkBuild): AppGroupMove[]
export declare function formatMoves(moves: AppGroupMove[]): string[]
export declare function buildTwice(
  appDir: string,
  outRoot: string
): { grouped: string; plain: string }
