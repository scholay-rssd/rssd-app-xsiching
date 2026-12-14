// 道长台词的切句与清洗。逐条移植自 backend/app/daozhang.py 与 agentic.py 的 Rhythm：
// 本地模式没有 FastAPI 在中间，同样的「一句一个 say 事件、按模型给的空行分段、
// 剥掉情绪标签与工具残渣」得在 APP 里做一遍，前端 reducer 才认得。
export const EMOTIONS = new Set(['calm', 'muse', 'surprise', 'grave', 'delight', 'admonish', 'smile', 'solemn'])
export const ACTIONS = new Set(['none', 'nod', 'shake', 'tremble', 'zoom', 'aside'])

const SOLO_WORDS = [...EMOTIONS, ...ACTIONS].sort().join('|')
const TAG_RE = /^\s*[[【]\s*([a-zA-Z]+)\s*[|｜]\s*([a-zA-Z]+)\s*(?:[|｜]\s*([a-zA-Z]+)\s*)*[\]】]/
const TAG_ALL_RE = /[[【]\s*[a-zA-Z]+(?:\s*[|｜]\s*[a-zA-Z]+)+\s*[\]】]/g
const TAG_LOOSE_RE = /^\s*[[【][^[\]【】。！？\n]{1,12}(?:[|｜][^[\]【】。！？\n]{1,12})+[\]】]\s*/
const TAG_SOLO_RE = new RegExp(`[[【]\\s*(${SOLO_WORDS})\\s*[\\]】]\\s*`, 'gi')
const TOOL_BRACKET_RE = /[[【]\s*[a-z][a-z0-9]*(?:_[a-z0-9]+)+\s*(?:[:：][^[\]【】\n]{0,80})?[\]】]\s*/g
const TOOL_ATTRS_RE = /[[【]\s*[a-zA-Z_][\w-]*\s*=\s*["'][^"']*["'](?:\s*,?\s*[a-zA-Z_][\w-]*\s*=\s*["'][^"']*["'])*\s*[\]】]\s*/g
const TOOL_XML_RE = /<\/?(?:function_calls|function_results|invoke|parameter|tool_call)\b[^>]*>\s*/gi
const MD_RE = /(\*\*|__|\*|`|#{1,6}\s*|~~)/g
const RULE_RE = /^[\s\-—–_=*·~。、，]*$/
const SENTENCE_ENDS = '。！？!?\n'
const CLOSERS = '」』】）〕》”’"\')'

const stripMd = (t) => t.replace(MD_RE, '')

export function stripTags(text) {
  return stripMd(
    String(text)
      .replace(TAG_ALL_RE, '')
      .replace(TAG_LOOSE_RE, '')
      .replace(TAG_SOLO_RE, '')
      .replace(TOOL_BRACKET_RE, '')
      .replace(TOOL_ATTRS_RE, '')
      .replace(TOOL_XML_RE, ''),
  ).trim()
}

/** 从流式缓冲切出已完整的句子；返回 [句子列表, 余量]。空串表示一个空段（分段信号）。 */
export function splitDone(buf, { final = false } = {}) {
  const sentences = []
  let start = 0
  let i = 0
  while (i < buf.length) {
    if (!SENTENCE_ENDS.includes(buf[i])) { i += 1; continue }
    let end = i + 1
    while (end < buf.length && CLOSERS.includes(buf[end])) end += 1
    if (end === buf.length && !final && buf[i] !== '\n') break
    const seg = buf.slice(start, end).trim()
    sentences.push(seg)
    start = i = end
  }
  return [sentences, buf.slice(start)]
}

/** 一句原始输出 → { text, emotion, action }；不是话（分隔线、纯标点）返回 null。 */
export function parseSay(sentence) {
  let s = sentence
  let emotion = 'calm'
  let action = 'none'
  const m = s.match(TAG_RE)
  if (m) {
    const e = m[1].toLowerCase()
    const a = m[2].toLowerCase()
    emotion = EMOTIONS.has(e) ? e : 'calm'
    action = ACTIONS.has(a) ? a : 'none'
    s = s.slice(m[0].length).trim()
  } else {
    s = s.replace(TAG_LOOSE_RE, '')
  }
  s = s.replace(TAG_SOLO_RE, (_, word) => {
    const w = word.toLowerCase()
    if (EMOTIONS.has(w) && emotion === 'calm') emotion = w
    else if (ACTIONS.has(w) && action === 'none') action = w
    return ''
  })
  s = stripMd(s.replace(TOOL_BRACKET_RE, '').replace(TOOL_XML_RE, '')).trim()
  if (!s || RULE_RE.test(s) || !/[\p{L}\p{N}]/u.test(s)) return null
  return { text: s, emotion, action }
}

/** 段落节奏：只认模型自己给的空行 / 分隔线作为换段信号。 */
export class Rhythm {
  constructor() {
    this.pending = false
    this.blanks = 0
    this.lastUnpunctuated = false
    this.parts = []
  }

  /** 返回 0 或 1 个 say 载荷。 */
  emit(sentence) {
    if (!sentence.trim()) {
      this.blanks += 1
      if (this.blanks >= (this.lastUnpunctuated ? 1 : 2)) this.pending = true
      return null
    }
    this.blanks = 0
    const parsed = parseSay(sentence)
    if (!parsed) { this.pending = true; return null }
    const sep = this.pending
    this.pending = false
    this.lastUnpunctuated = !/[。！？!?…]$/.test(parsed.text.trimEnd())
    this.parts.push((sep && this.parts.length ? '\n\n' : '') + parsed.text)
    return { ...parsed, sep }
  }

  mark() {
    return [this.parts.length, this.pending, this.lastUnpunctuated]
  }

  rollback([n, pending, lastUnpunctuated]) {
    this.parts.length = n
    this.pending = pending
    this.lastUnpunctuated = lastUnpunctuated
  }

  get text() {
    return this.parts.join('')
  }
}
