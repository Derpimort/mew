/* The working line of a research turn (researchLine.ts): what MEW says it is
   doing while a turn searches, in the model's own query words, and the calm
   line a plain turn keeps. The provider paths are pinned on their real wire
   shapes beside this: web-research.test.ts (the key routes, through the real
   SDK) and claude-stream.test.ts (the Claude plan's lines). */

import { describe, expect, it } from 'vitest'
import {
  QUERY_MAX,
  READING_PAGE,
  SEARCH_STARTS,
  THINKING,
  WEIGHING,
  WRITING,
  queryWords,
  researchLine,
  searchCode,
  searchPartLine,
} from '../researchLine'
import type { ConverseChunk } from '../types'
import { BRAIN_PIECE, CRED, CRED_PIECE, GLUED, KEY, KEY_PIECE, KEYS } from './keyShapes'

const labels = (chunks: ConverseChunk[]) =>
  chunks.map((c) => (typeof c === 'object' && 'activity' in c ? c.activity : String(c)))

describe('the query the line shows is only ever the search words', () => {
  it('folds the whitespace and keeps the words as the model wrote them', () => {
    expect(queryWords('  focus block\n length   studies ')).toBe('focus block length studies')
  })

  it(`caps the words at ${QUERY_MAX} characters, with an ellipsis`, () => {
    const long = 'how long should a deep focus block last for a software engineer who also mentors'
    const shown = queryWords(long) ?? ''
    expect(shown.length).toBe(QUERY_MAX)
    expect(shown.endsWith('…')).toBe(true)
    expect(long.startsWith(shown.slice(0, -1))).toBe(true)
  })

  it('a key-shaped word never reaches the line', () => {
    for (const key of KEYS) {
      const shown = queryWords(`rate limits for ${key} billing`)
      expect(shown).toBe('rate limits for billing')
      expect(shown).not.toContain(key.slice(0, 6))
    }
  })

  it('a key glued to punctuation, inside an address, or a brain token never reaches the line', () => {
    for (const [query, line] of GLUED) {
      const shown = queryWords(query)
      expect(shown, query).toBe(line)
      for (const piece of [KEY_PIECE, BRAIN_PIECE]) expect(shown ?? '', query).not.toContain(piece)
    }
  })

  it('an address with credentials in it, or a mail address, never reaches the line', () => {
    const shown = queryWords(`status of ${CRED} and ${['owner', 'example.org'].join('@')}`)
    expect(shown).toBe('status of and')
    expect(shown).not.toContain(CRED_PIECE)
    expect(shown).not.toMatch(/owner|@/)
  })

  it('a plain address, a version and an ordinary long word stay', () => {
    expect(queryWords('example.org/walks v2026.12 internationalization')).toBe(
      'example.org/walks v2026.12 internationalization'
    )
  })

  it('nothing to show: no line for the query', () => {
    expect(queryWords('')).toBeNull()
    expect(queryWords(undefined)).toBeNull()
    expect(queryWords({ query: 'x' })).toBeNull()
    expect(queryWords(KEY)).toBeNull()
  })
})

describe('a research turn: search start, the query, the results, the writing', () => {
  it('each step says what MEW is doing, once, and every line is marked research', () => {
    const line = researchLine()
    const said = [
      ...line.start(),
      ...line.query('focus block length'),
      ...line.results(5),
      line.thinking(),
      ...line.text(),
      ...line.text(),
    ]
    expect(labels([said[0], said[1], said[2]])).toEqual([
      SEARCH_STARTS,
      'searching: focus block length…',
      'reading what came back · 5 pages…',
    ])
    expect(labels(said.slice(3))).toEqual([WEIGHING, WRITING])
    for (const c of said) expect(c).toMatchObject({ research: true })
  })

  it('one page is "1 page"; an unknown count says no number', () => {
    expect(labels(researchLine().results(1))).toEqual(['reading what came back · 1 page…'])
    expect(labels(researchLine().results(null))).toEqual(['reading what came back…'])
  })

  it('a query that comes with its results (OpenAI) is named on the results line', () => {
    expect(labels(researchLine().results(3, 'leisure scheduling'))).toEqual([
      'reading what came back for leisure scheduling · 3 pages…',
    ])
  })

  it('a second search starts the line over, and its writing is said again', () => {
    const line = researchLine()
    line.start()
    line.results(2)
    line.text()
    expect(labels([...line.start(), ...line.query('second try'), ...line.text()])).toEqual([
      SEARCH_STARTS,
      'searching: second try…',
      WRITING,
    ])
  })

  it('the model opening a page reads as reading a page, its address kept off the line', () => {
    expect(labels(researchLine().page())).toEqual([READING_PAGE])
  })

  it('a search that came back empty says that alone, before pages came back and after', () => {
    expect(labels(researchLine().results(0))).toEqual(['the search came back empty'])
    const line = researchLine()
    line.results(4)
    expect(labels(line.results(0))).toEqual(['the search came back empty'])
  })
})

describe('a failed search says what the provider said, in plain words', () => {
  const codes: [string, string][] = [
    ['too_many_requests', 'the search is busy just now'],
    ['max_uses_exceeded', "this turn's searches are all used"],
    ['unavailable', 'the search is unavailable just now'],
    ['query_too_long', 'that search was too long to send'],
    ['invalid_input', 'the search could not read that query'],
    ['invalid_tool_input', 'the search could not read that query'],
    ['request_too_large', 'that search asked for too much at once'],
    ['switched_off', 'web search is off for this sign-in'],
  ]
  /* the line is read whole: the fact alone, before pages came back and after */
  it.each(codes)('%s: "%s", and that alone', (code, words) => {
    expect(labels(researchLine().failed(code))).toEqual([words])
    const line = researchLine()
    line.results(4)
    expect(labels(line.failed(code))).toEqual([words])
  })

  it('a known code never gets the general line; no code, or one MEW does not know, does', () => {
    const general = 'that search did not come back'
    const said = (code?: unknown) => labels(researchLine().failed(code))
    for (const [code] of codes) expect(said(code)).not.toEqual([general])
    expect(said(null)).toEqual([general])
    expect(said('something_new')).toEqual([general])
    expect(said('toString')).toEqual([general])
    expect(said()).toEqual([general])
  })

  /* what the model does next is not MEW's to announce: it may list blocks,
     search again or answer, and the next real step replaces the line */
  it('no failed or empty line names a next step: it states what happened and stops', () => {
    const lines = [
      ...[...codes.map(([code]) => code), null, 'something_new'].map(
        (code) => labels(researchLine().failed(code))[0]
      ),
      labels(researchLine().results(0))[0],
    ]
    for (const said of lines) expect(said).not.toMatch(/writ|answer|from what|[;…]/)
  })

  it('the plan route: the code is read from the words Claude Code sends back', () => {
    expect(searchCode('Error: too_many_requests')).toBe('too_many_requests')
    expect(searchCode('Web search failed: rate limit reached')).toBe('too_many_requests')
    expect(searchCode('The maximum uses for this tool were reached')).toBe('max_uses_exceeded')
    expect(searchCode('query too long')).toBe('query_too_long')
    expect(searchCode('Search is temporarily unavailable')).toBe('unavailable')
    expect(searchCode('Something else went wrong')).toBeNull()
  })
})

describe('a plain turn keeps its calm line', () => {
  it('thinking is "thinking it through…", not marked research, and no writing line', () => {
    const line = researchLine()
    expect(line.thinking()).toEqual({ activity: THINKING })
    expect(line.text()).toEqual([])
    expect(line.searched).toBe(false)
  })

  it('a search that found nothing keeps thinking plain too', () => {
    const line = researchLine()
    line.start()
    line.results(0)
    expect(line.thinking()).toEqual({ activity: THINKING })
  })
})

describe('the key route reads only the provider’s own search', () => {
  it('parts of another tool, or a search MEW would run itself, say nothing', () => {
    const line = researchLine()
    expect(
      searchPartLine(
        line,
        { type: 'tool-input-start', toolName: 'capture_intention' },
        'web_search'
      )
    ).toEqual([])
    expect(
      searchPartLine(
        line,
        {
          type: 'tool-call',
          toolName: 'web_search',
          providerExecuted: false,
          input: { query: 'x' },
        },
        'web_search'
      )
    ).toEqual([])
    expect(line.searched).toBe(false)
  })

  it('a string input is read as the JSON it is', () => {
    const line = researchLine()
    expect(
      labels(
        searchPartLine(
          line,
          {
            type: 'tool-call',
            toolName: 'web_search',
            providerExecuted: true,
            input: '{"query":"walks and focus"}',
          },
          'web_search'
        )
      )
    ).toEqual(['searching: walks and focus…'])
  })
})
