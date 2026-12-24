// Markdown ringan buat jawaban Gemini (code fence, bold, italic, inline code, list, heading, link, quote).
// Tanpa dependency; aman karena semua teks jadi React text node (bukan innerHTML).
import { useState } from 'react'

type Block =
  | { type: 'code'; lang: string; code: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'heading'; level: number; text: string }
  | { type: 'quote'; text: string }
  | { type: 'hr' }
  | { type: 'para'; text: string }

const RE_FENCE = /^\s*```\s*([\w+-]*)\s*$/
const RE_HEAD = /^\s{0,3}(#{1,4})\s+(.*)$/
const RE_HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/
const RE_UL = /^\s*[-*+]\s+(.*)$/
const RE_OL = /^\s*\d+[.)]\s+(.*)$/
const RE_QUOTE = /^\s*>\s?(.*)$/

function parseBlocks(src: string): Block[] {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n')
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const fence = RE_FENCE.exec(line)
    if (fence) {
      const lang = fence[1] || ''
      const buf: string[] = []
      i++
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        buf.push(lines[i])
        i++
      }
      i++ // lewatin ``` penutup (kalau ada)
      out.push({ type: 'code', lang, code: buf.join('\n') })
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const head = RE_HEAD.exec(line)
    if (head) {
      out.push({ type: 'heading', level: head[1].length, text: head[2].trim() })
      i++
      continue
    }
    if (RE_HR.test(line)) {
      out.push({ type: 'hr' })
      i++
      continue
    }
    if (RE_UL.test(line) || RE_OL.test(line)) {
      const ordered = RE_OL.test(line)
      const items: string[] = []
      while (i < lines.length && (ordered ? RE_OL.test(lines[i]) : RE_UL.test(lines[i]))) {
        const m = (ordered ? RE_OL : RE_UL).exec(lines[i])!
        items.push(m[1])
        i++
      }
      out.push({ type: 'list', ordered, items })
      continue
    }
    if (RE_QUOTE.test(line)) {
      const buf: string[] = []
      while (i < lines.length && RE_QUOTE.test(lines[i])) {
        buf.push(RE_QUOTE.exec(lines[i])![1])
        i++
      }
      out.push({ type: 'quote', text: buf.join('\n') })
      continue
    }
    // paragraf: kumpulin sampe baris kosong / blok baru
    const buf: string[] = [line]
    i++
    while (
      i < lines.length &&
      lines[i].trim() &&
      !RE_FENCE.test(lines[i]) &&
      !RE_HEAD.test(lines[i]) &&
      !RE_UL.test(lines[i]) &&
      !RE_OL.test(lines[i]) &&
      !RE_QUOTE.test(lines[i]) &&
      !RE_HR.test(lines[i])
    ) {
      buf.push(lines[i])
      i++
    }
    out.push({ type: 'para', text: buf.join('\n') })
  }
  return out
}

const RE_INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|\*[^*\n]+\*)/g

function renderInline(text: string, prefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = []
  let last = 0
  let m: RegExpExecArray | null
  let n = 0
  RE_INLINE.lastIndex = 0
  while ((m = RE_INLINE.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index))
    const t = m[0]
    const key = `${prefix}-${n++}`
    if (t.startsWith('**')) {
      nodes.push(<strong key={key}>{renderInline(t.slice(2, -2), key)}</strong>)
    } else if (t.startsWith('`')) {
      nodes.push(<code key={key}>{t.slice(1, -1)}</code>)
    } else if (t.startsWith('[')) {
      const lm = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(t)
      if (lm) {
        nodes.push(
          <a
            key={key}
            href={lm[2]}
            className="md-link"
            onClick={(e) => {
              e.preventDefault()
              void window.geminimux.openExternal(lm[2])
            }}
          >
            {lm[1]}
          </a>
        )
      } else nodes.push(t)
    } else {
      nodes.push(<em key={key}>{t.slice(1, -1)}</em>)
    }
    last = m.index + t.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

function CodeBlock({ code, lang }: { code: string; lang: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <div className="md-code">
      <div className="md-code-head">
        <span>{lang || 'code'}</span>
        <button
          className="md-copy"
          onClick={() => {
            void window.geminimux.copyText(code)
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? 'disalin' : 'salin'}
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  )
}

export function Markdown({ text, className }: { text: string; className?: string }): React.JSX.Element {
  const blocks = parseBlocks(text || '')
  return (
    <div className={`md ${className || ''}`}>
      {blocks.map((b, i) => {
        if (b.type === 'code') return <CodeBlock key={i} code={b.code} lang={b.lang} />
        if (b.type === 'heading') {
          const Tag = (`h${Math.min(4, b.level)}` as unknown) as 'h1'
          return (
            <Tag key={i} className="md-h">
              {renderInline(b.text, 'h' + i)}
            </Tag>
          )
        }
        if (b.type === 'list') {
          const Tag = b.ordered ? 'ol' : 'ul'
          return (
            <Tag key={i} className="md-list">
              {b.items.map((it, j) => (
                <li key={j}>{renderInline(it, `l${i}-${j}`)}</li>
              ))}
            </Tag>
          )
        }
        if (b.type === 'quote') return <blockquote key={i}>{renderInline(b.text, 'q' + i)}</blockquote>
        if (b.type === 'hr') return <hr key={i} />
        return (
          <p key={i} className="md-p">
            {renderInline(b.text, 'p' + i)}
          </p>
        )
      })}
    </div>
  )
}
