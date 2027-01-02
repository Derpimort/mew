/* Renders MEW's constrained markdown subset (see markdownParser.ts) as React
   elements — text content is escaped by React, links are pre-vetted by
   `safeHref`, and there is no dangerouslySetInnerHTML, so a reply can't smuggle
   markup. Styling is the terminal log's own type scale (`.md` in
   primitives.css): tight spacing, mono code, list indents on the `mew ❯`
   gutter. Parsing is memoized per-body so streaming re-renders stay cheap. */

import { createContext, useContext, useMemo } from 'react'
import { isTauri } from '../../adapters/desktop'
import { browserUrl, linkOpens } from '../../domain/links'
import { InlineLinkCopy, ReplyCopies } from './CopyLinkChip'
import { parseMarkdown, type MdBlock, type MdInline } from './markdownParser'

/* SEC 3: the pages a searched turn returned; absent for every other text */
const Linkable = createContext<readonly string[] | undefined>(undefined)

export function Markdown({
  source,
  linkable,
  plain,
}: {
  source: string
  /** a reply from a turn that read the web: its links open only to these pages */
  linkable?: readonly string[]
  /** the source as written, one paragraph of text (SEC 3: an offer's line) */
  plain?: boolean
}) {
  const blocks = useMemo(
    (): MdBlock[] =>
      plain ? [{ kind: 'para', spans: [{ kind: 'text', text: source }] }] : parseMarkdown(source),
    [source, plain]
  )
  return (
    <Linkable.Provider value={linkable}>
      <div className="md">
        {/* task 312: a refused copy of a link here leaves its address on a line
            of its own under the text */}
        <ReplyCopies>
          {blocks.map((b, i) => (
            <Block key={i} block={b} />
          ))}
        </ReplyCopies>
      </div>
    </Linkable.Provider>
  )
}

const spanText = (spans: MdInline[]): string =>
  spans.map((s) => ('children' in s ? spanText(s.children) : s.text)).join('')

function Block({ block }: { block: MdBlock }) {
  switch (block.kind) {
    case 'para':
      return (
        <p className="md-p">
          <Inlines spans={block.spans} />
        </p>
      )
    case 'code':
      return (
        <pre className="md-pre">
          <code>{block.text}</code>
        </pre>
      )
    case 'list':
      return block.ordered ? (
        <ol className="md-ol">
          {block.items.map((item, i) => (
            <li key={i}>
              <Inlines spans={item} />
            </li>
          ))}
        </ol>
      ) : (
        <ul className="md-ul">
          {block.items.map((item, i) => (
            <li key={i}>
              <Inlines spans={item} />
            </li>
          ))}
        </ul>
      )
    case 'quote':
      return (
        <blockquote className="md-quote">
          <Inlines spans={block.spans} />
        </blockquote>
      )
  }
}

function Inlines({ spans }: { spans: MdInline[] }) {
  return (
    <>
      {spans.map((s, i) => (
        <Inline key={i} span={s} />
      ))}
    </>
  )
}

function Inline({ span }: { span: MdInline }) {
  switch (span.kind) {
    case 'text':
      // hard breaks are carried as '\n'; pre-wrap on the paragraph keeps them
      return <>{span.text}</>
    case 'strong':
      return (
        <strong>
          <Inlines spans={span.children} />
        </strong>
      )
    case 'em':
      return (
        <em>
          <Inlines spans={span.children} />
        </em>
      )
    case 'code':
      return <code className="md-code">{span.text}</code>
    case 'link':
      return <Link href={span.href} spans={span.children} />
  }
}

/** A link that opens, or, in a searched turn's reply, one to a page its search
    did not return: plain text that shows where it points. */
function Link({ href, spans }: { href: string; spans: MdInline[] }) {
  const linkable = useContext(Linkable)
  if (linkOpens(href, linkable)) {
    const link = (
      <a className="md-link" href={href} target="_blank" rel="noopener noreferrer">
        <Inlines spans={spans} />
      </a>
    )
    /* task 312: on the desktop a tap hands this address to the system
       browser, so a copy of it sits after the link, shown on hover or focus */
    const opens = isTauri() ? browserUrl(href) : null
    if (!opens) return link
    return (
      <InlineLinkCopy url={opens} what={spanText(spans).trim() || new URL(opens).host}>
        {link}
      </InlineLinkCopy>
    )
  }
  const label = spanText(spans).trim()
  const shown = label === href || `${label}/` === href
  return (
    <span className="md-addr">
      <Inlines spans={spans} />
      {shown ? '' : ` (${href})`}
    </span>
  )
}
