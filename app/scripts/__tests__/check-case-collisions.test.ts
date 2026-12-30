/* The rule behind check-case-collisions.mjs, exercised without a tree: two
   names in one directory collide when they meet on a case-insensitive file
   system, either whole or as the stem an extensionless import resolves. The
   script's own gate is `pnpm lint`, so these cases are the reason to trust it. */

import { describe, expect, it } from 'vitest'
// @ts-expect-error — plain .mjs script, no types
import { findCaseCollisions } from '../check-case-collisions.mjs'

type Hit = { dir: string; a: string; b: string }
const find = (paths: string[]): Hit[] => findCaseCollisions(paths)

describe('findCaseCollisions — pairs that meet on Windows and macOS', () => {
  it('the pair that broke the desktop build: NowPanel.tsx beside nowPanel.ts', () => {
    expect(
      find([
        'app/src/ui/focus/FocusView.tsx',
        'app/src/ui/focus/NowPanel.tsx',
        'app/src/ui/focus/nowPanel.ts',
        'app/src/ui/focus/__tests__/nowPanel.test.ts',
      ])
    ).toEqual([{ dir: 'app/src/ui/focus', a: 'NowPanel.tsx', b: 'nowPanel.ts' }])
  })

  it('names equal but for case collide, whatever part differs', () => {
    expect(find(['src/Foo.ts', 'src/foo.ts', 'src/bar.TS', 'src/bar.ts'])).toEqual([
      { dir: 'src', a: 'Foo.ts', b: 'foo.ts' },
      { dir: 'src', a: 'bar.TS', b: 'bar.ts' },
    ])
  })

  it('a directory and a file whose stem matches it but for case collide', () => {
    expect(find(['src/focus/x.ts', 'src/Focus.tsx'])).toEqual([
      { dir: 'src', a: 'Focus.tsx', b: 'focus' },
    ])
  })

  it('two test files that differ only in case collide too', () => {
    expect(find(['t/__tests__/nowPanel.test.ts', 't/__tests__/NowPanel.test.tsx'])).toEqual([
      { dir: 't/__tests__', a: 'NowPanel.test.tsx', b: 'nowPanel.test.ts' },
    ])
  })
})

describe('findCaseCollisions — names that stay apart', () => {
  it('the renamed focus folder is clean', () => {
    expect(
      find([
        'app/src/ui/focus/FocusView.tsx',
        'app/src/ui/focus/NowPanel.tsx',
        'app/src/ui/focus/nowPanelModel.ts',
        'app/src/ui/focus/__tests__/nowPanelModel.test.ts',
      ])
    ).toEqual([])
  })

  it('the same stem in the same case with another extension is fine', () => {
    expect(find(['src/focus.css', 'src/focus.ts', 'src/focus.test.ts'])).toEqual([])
  })

  it('the same name in different directories is fine', () => {
    expect(find(['a/NowPanel.tsx', 'b/nowPanel.ts'])).toEqual([])
  })
})
