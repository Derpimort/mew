/* Types for mainModules.mjs (check-bundle-size.mjs and its tests read it). */

export declare const MAIN_DENY: string[]
export declare function mainModules(chunks: Record<string, string[]>, eager: Set<string>): string[]
export declare function moduleHash(modules: string[]): string
export declare function deniedIn(modules: string[], deny?: string[]): string[]
export declare function ridesIn(
  chunks: Record<string, string[]>,
  deny?: string[]
): Record<string, string[]>
export declare function firstLoadDiff(dist: Set<string>, check: Set<string>): string[]
