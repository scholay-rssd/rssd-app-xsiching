// 够用就好的 markdown 渲染：笔记正文由大师按受限语法产出，不引解析库。
// 支持 # 标题、- 列表、1. 有序、> 引用、**粗** *斜* `码`、[[双链]]。
// 全程走 React 文本节点，不碰 dangerouslySetInnerHTML。
import { Fragment } from 'react'

const INLINE = /(\[\[[^[\]|]+\]\]|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g

/** 行内片段 → React 节点；遇到 [[名字]] 交给 onWikiLink 变成可点的链 */
function renderInline(text, keyPrefix, onWikiLink) {
  const parts = String(text).split(INLINE).filter((part) => part !== '')
  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`
    if (part.startsWith('[[') && part.endsWith(']]')) {
      const name = part.slice(2, -2).trim()
      return (
        <button
          key={key}
          type="button"
          className="st-md-link"
          onClick={() => onWikiLink?.(name)}
        >
          {name}
        </button>
      )
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={key}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={key}>{part.slice(1, -1)}</code>
    }
    return <Fragment key={key}>{part}</Fragment>
  })
}

/** 把整篇 markdown 切成块级元素 */
export function renderMarkdown(source, { onWikiLink } = {}) {
  const lines = String(source || '').replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let list = null // { ordered, items: [] }
  let paragraph = []

  const flushParagraph = () => {
    if (!paragraph.length) return
    const key = `p-${blocks.length}`
    blocks.push(<p key={key}>{renderInline(paragraph.join(' '), key, onWikiLink)}</p>)
    paragraph = []
  }
  const flushList = () => {
    if (!list) return
    const key = `l-${blocks.length}`
    const Tag = list.ordered ? 'ol' : 'ul'
    blocks.push(
      <Tag key={key}>
        {list.items.map((item, index) => (
          <li key={`${key}-${index}`}>{renderInline(item, `${key}-${index}`, onWikiLink)}</li>
        ))}
      </Tag>,
    )
    list = null
  }

  for (const raw of lines) {
    const line = raw.trimEnd()
    if (!line.trim()) {
      flushParagraph()
      flushList()
      continue
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading) {
      flushParagraph()
      flushList()
      const level = Math.min(heading[1].length + 2, 6)
      const Tag = `h${level}`
      const key = `h-${blocks.length}`
      blocks.push(<Tag key={key}>{renderInline(heading[2], key, onWikiLink)}</Tag>)
      continue
    }

    const bullet = /^[-*·]\s+(.*)$/.exec(line)
    const ordered = /^\d+[.、)]\s+(.*)$/.exec(line)
    if (bullet || ordered) {
      flushParagraph()
      const isOrdered = Boolean(ordered)
      if (!list || list.ordered !== isOrdered) {
        flushList()
        list = { ordered: isOrdered, items: [] }
      }
      list.items.push((bullet || ordered)[1])
      continue
    }

    const quote = /^>\s?(.*)$/.exec(line)
    if (quote) {
      flushParagraph()
      flushList()
      const key = `q-${blocks.length}`
      blocks.push(
        <blockquote key={key}>{renderInline(quote[1], key, onWikiLink)}</blockquote>,
      )
      continue
    }

    if (/^([-—–]{2,}|\*{3,})$/.test(line.trim())) {
      flushParagraph()
      flushList()
      blocks.push(<hr key={`hr-${blocks.length}`} />)
      continue
    }

    flushList()
    paragraph.push(line.trim())
  }
  flushParagraph()
  flushList()
  return blocks
}

/** 摘出正文里所有 [[双链]] 名字 */
export function wikiLinksOf(source) {
  const found = []
  const re = /\[\[([^[\]|]{1,40})\]\]/g
  let match = re.exec(String(source || ''))
  while (match) {
    const name = match[1].trim()
    if (name && !found.includes(name)) found.push(name)
    match = re.exec(String(source || ''))
  }
  return found
}
