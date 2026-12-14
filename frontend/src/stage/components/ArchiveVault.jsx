// 案卷阁通用库：记忆 / 记录 / 关系 / 生辰 —— 左时间索引（点选 / 长按拖 scrub）+ 右整卡 MD 详情 + 图谱。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  FilePlus2,
  Link2,
  MessageCircle,
  Network,
  Pencil,
  Save,
  ScrollText,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { sessionFetch } from '../../core/session.js'
import { userMessage } from '../../core/userMessage.js'
import { toast } from './overlays.jsx'
import { renderMarkdown, wikiLinksOf } from '../lib/miniMarkdown.jsx'
import { ageFromBirthDate, BAZI_SHICHEN, shichenOfTime } from '../lib/baziShichen.js'
import NoteGraphPanel from './NoteGraphPanel.jsx'
import { confirmAction } from '../lib/embed.js'
import './memory-vault.css'

const BASE = import.meta.env.VITE_API_BASE || ''

// 可由缘主/composer 新建的笔记类型。
// kind="case"（问卦记录）只由后端会话同步，不在此列；
// kind="prophecy"（预言）可手建，是唯一带应验印的记忆类型。
const KIND_LABEL = {
  person: '人物',
  event: '事件',
  topic: '主題',
  insight: '發現',
  place: '地點',
  prophecy: '可核驗判斷',
}

const CASE_KIND = 'case'
const PROPHECY_KIND = 'prophecy'
// 记忆筛选栏：不含「记录」(case)；「预言」紧跟「全部」置顶。
const KIND_FILTER_ORDER = ['prophecy', 'person', 'event', 'topic', 'insight', 'place']
const KIND_LABEL_ALL = Object.fromEntries(
  KIND_FILTER_ORDER.map((kind) => [kind, KIND_LABEL[kind]]),
)
// 应验印三态：只挂在预言记忆上。印面短文案；读屏用完整态名。
const PROPHECY_VERIFY_LABEL = { pending: '待核對', hit: '符合', miss: '未符合' }
const PROPHECY_VERIFY_ARIA = { pending: '待核對', hit: '已符合', miss: '未符合' }
const PROPHECY_VERIFY_MARKS = ['pending', 'hit', 'miss']

const DOMAIN = {
  memory: {
    title: '我的筆記',
    graphTitle: '筆記關聯圖',
    backLabel: '返回我的筆記',
    graphView: 'memory',
    empty: '還沒有筆記。點上方「新建」記下想保留的內容。',
    ariaFeed: '筆記卡片',
    defaultKind: 'topic',
    showKinds: true,
    includeFacts: true,
    allowCreate: true,
    showGraph: true,
    readOnly: false,
  },
  records: {
    title: '問卦記錄',
    graphTitle: '記錄關聯圖',
    backLabel: '返回問卦記錄',
    graphView: 'memory',
    empty: '還沒有問卦記錄。完成一次問卦後，可在這裡回看。',
    ariaFeed: '問卦記錄',
    defaultKind: CASE_KIND,
    showKinds: false,
    includeFacts: false,
    allowCreate: false,
    showGraph: false,
    readOnly: true,
    onlyKind: CASE_KIND,
  },
  relations: {
    title: '關係冊',
    graphTitle: '關係圖',
    backLabel: '返回關係冊',
    graphView: 'relations',
    empty: '還沒有人物筆記。點「新建」記下一位與你有關的人。',
    ariaFeed: '關係卡片',
    defaultKind: 'person',
    showKinds: false,
    includeFacts: false,
    allowCreate: true,
    showGraph: true,
    readOnly: false,
  },
  birth: {
    title: '生辰檔',
    graphTitle: '生辰關聯圖',
    backLabel: '返回生辰檔',
    graphView: 'birth',
    empty: '還沒有生辰檔。點「新建」保存自己的生辰資料，或在取得同意後保存他人的資料。',
    ariaFeed: '生辰資料卡片',
    defaultKind: 'insight',
    showKinds: false,
    includeFacts: false,
    allowCreate: true,
    showGraph: true,
    readOnly: false,
  },
}

async function req(path, options = {}) {
  const res = await sessionFetch(`${BASE}${path}`, {
    ...options,
    headers: options.body
      ? { 'Content-Type': 'application/json', ...options.headers }
      : options.headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  if (res.status === 204) return null
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(userMessage(data, '檔案內容暫時無法載入，請稍後再試。'))
    error.status = res.status
    error.data = data
    throw error
  }
  return data
}

function previewOf(text, max = 36) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  if (!flat) return '空白筆記'
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

function formatListTime(iso) {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n) => String(n).padStart(2, '0')
  const ageMs = Date.now() - date.getTime()
  if (ageMs < 36 * 3600 * 1000 && ageMs > -3600 * 1000) {
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function itemKey(item) {
  return `${item.type}:${item.id}`
}

function bodyOf(item) {
  if (item.type === 'note') return item.note?.body_md || ''
  if (item.type === 'birth') return item.body_md || ''
  return item.fact?.content || ''
}

export function isBirthNote(note) {
  if (!note) return false
  if (note.source_ref === 'birth') return true
  if (String(note.slug || '').startsWith('birth-')) return true
  return /命盘|生辰|流年|用神|八字|日柱|大运/.test(String(note.title || ''))
}

function normalizeBirthDossier(profile) {
  const raw = profile?.dossier && typeof profile.dossier === 'object' ? profile.dossier : {}
  const birthDate = raw.birthDate || ''
  const age = raw.age != null ? raw.age : ageFromBirthDate(birthDate)
  return {
    name: raw.name || profile?.label || '未命名',
    gender: raw.gender || '',
    age,
    birthDate,
    time: raw.time || '',
    shichenName: raw.shichenName || shichenOfTime(raw.time)?.name || '',
    shichenRange: raw.shichenRange || shichenOfTime(raw.time)?.range || '',
    pillarsText: raw.pillarsText || '',
    pillars: Array.isArray(raw.pillars) ? raw.pillars : [],
    lunarText: raw.lunarText || '',
    solarText: raw.solarText || '',
    notes: raw.notes || profile?.notes || '',
  }
}

function buildRelatedMap(items) {
  const noteIndexByTitle = new Map()
  items.forEach((item, index) => {
    if (item.type === 'note' && item.note?.title) {
      noteIndexByTitle.set(item.note.title, index)
    }
  })

  const inbound = new Map()
  for (const item of items) {
    if (item.type !== 'note') continue
    for (const name of wikiLinksOf(item.note?.body_md)) {
      if (!inbound.has(name)) inbound.set(name, new Set())
      inbound.get(name).add(item.note.title)
    }
  }

  const map = new Map()
  for (const item of items) {
    const selfTitle = item.type === 'note' ? item.note?.title : null
    const seen = new Set()
    const related = []
    const add = (title) => {
      if (!title || title === selfTitle || seen.has(title)) return
      const index = noteIndexByTitle.get(title)
      if (index == null) return
      seen.add(title)
      related.push({
        index,
        title,
        kind: items[index].note?.kind || 'topic',
      })
    }
    for (const name of wikiLinksOf(bodyOf(item))) add(name)
    if (selfTitle) {
      for (const name of inbound.get(selfTitle) || []) add(name)
    }
    map.set(itemKey(item), related)
  }
  return map
}

/**
 * @param {{
 *   domain?: 'memory'|'records'|'relations'|'birth',
 *   graphRevision?: number,
 *   onGraphChange?: () => void,
 *   facts?: any[],
 *   onSaveFact?: (edit: object) => void | Promise<void>,
 *   onDeleteFact?: (fact: object) => void,
 *   categoryLabel?: (c: string) => string,
 *   relationships?: any[],
 *   relationLabel?: (t: string) => string,
 *   births?: any[],
 *   fieldLabels?: Record<string, string>,
 *   onDeleteBirth?: (profile: object) => void,
 *   onCreateBirth?: (form: object) => Promise<boolean|void>,
 *   onOpenRecord?: (note: object) => void,
 *   onContinueRecord?: (note: object) => void,
 * }} props
 */
export default function ArchiveVault({
  domain = 'memory',
  graphRevision = 0,
  onGraphChange,
  facts = [],
  onSaveFact,
  onDeleteFact,
  categoryLabel = (c) => c,
  relationships = [],
  relationLabel = (t) => t,
  births = [],
  fieldLabels = {},
  onDeleteBirth,
  onCreateBirth,
  onOpenRecord,
  onContinueRecord,
}) {
  const cfg = DOMAIN[domain] || DOMAIN.memory
  const [mode, setMode] = useState('vault')
  const [notes, setNotes] = useState([])
  const [kindFilter, setKindFilter] = useState('all')
  const [loadState, setLoadState] = useState('loading')
  const [activeIndex, setActiveIndex] = useState(0)
  const [composeMode, setComposeMode] = useState(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [draftBody, setDraftBody] = useState('')
  const [draftKind, setDraftKind] = useState(cfg.defaultKind)
  const [factEdit, setFactEdit] = useState(null)
  const [birthForm, setBirthForm] = useState({
    label: '',
    is_self: true,
    date: '',
    time: '',
    place: '',
    gender: '',
    notes: '',
    consent: false,
    preview: null,
    age: null,
  })
  const [birthPreview, setBirthPreview] = useState({ status: 'idle', data: null, error: '' })
  const [busy, setBusy] = useState(false)
  const [focusTarget, setFocusTarget] = useState(null)
  const [stampPulseId, setStampPulseId] = useState(null)

  const feedRef = useRef(null)
  const railRef = useRef(null)
  const activeIndexRef = useRef(0)
  const driverRef = useRef(null)
  const lockUntilRef = useRef(0)
  // 左侧时间索引：点选 / 长按拖动 scrub（类微信通讯录 a–z），不再做「游标居中」。
  const railPointerRef = useRef(null)
  const railAutoScrollRef = useRef(0)
  const [railScrubbing, setRailScrubbing] = useState(false)

  const composing = composeMode !== null

  const loadNotes = useCallback(async () => {
    setLoadState('loading')
    try {
      const rows = await req('/api/me/notes')
      setNotes(Array.isArray(rows) ? rows : [])
      setLoadState('ready')
    } catch (e) {
      setLoadState('error')
      toast(e.message || '筆記暫時無法載入，請稍後再試。')
    }
  }, [])

  useEffect(() => {
    loadNotes()
  }, [loadNotes, graphRevision])

  useEffect(() => {
    setDraftKind(cfg.defaultKind)
  }, [cfg.defaultKind])

  const relationshipByPerson = useMemo(() => {
    const map = new Map()
    for (const row of relationships || []) {
      const pid = row?.person?.id
      if (pid != null) map.set(pid, row)
    }
    return map
  }, [relationships])

  const items = useMemo(() => {
    const activeNotes = notes.filter((note) => note.status === 'active' || note.status === 'pending')

    if (domain === 'relations') {
      return activeNotes
        .filter((note) => note.kind === 'person')
        .map((note) => ({
          type: 'note',
          id: note.id,
          at: note.updated_at || note.created_at || '',
          title: note.title || '未命名',
          note,
          relationship: note.person_id != null ? relationshipByPerson.get(note.person_id) : null,
        }))
        .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    }

    if (domain === 'birth') {
      return (births || [])
        .map((profile) => {
          const dossier = normalizeBirthDossier(profile)
          return {
            type: 'birth',
            id: profile.id,
            at: profile.updated_at || profile.consented_at || profile.created_at || '',
            title: dossier.name,
            profile,
            dossier,
          }
        })
        .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    }

    // 「记录」域只看 kind=case；「记忆」域排除 case（问卦记录已独立成卡）。
    let memoryNotes = activeNotes
    if (cfg.onlyKind) {
      memoryNotes = activeNotes.filter((note) => note.kind === cfg.onlyKind)
    } else if (domain === 'memory') {
      memoryNotes = activeNotes.filter((note) => note.kind !== CASE_KIND)
    }
    const kindScopedNotes = kindFilter === 'all'
      ? memoryNotes
      : memoryNotes.filter((note) => note.kind === kindFilter)
    const noteItems = kindScopedNotes.map((note) => ({
      type: 'note',
      id: note.id,
      at: note.updated_at || note.created_at || '',
      title: note.title || '未命名',
      note,
    }))
    const factItems = cfg.includeFacts && (kindFilter === 'all' || kindFilter === 'fact')
      ? (facts || []).map((fact) => ({
        type: 'fact',
        id: fact.id,
        at: fact.updated_at || fact.created_at || '',
        title: previewOf(fact.content, 24),
        fact,
      }))
      : []
    return [...noteItems, ...factItems].sort((a, b) => String(b.at).localeCompare(String(a.at)))
  }, [notes, facts, domain, cfg.includeFacts, cfg.onlyKind, relationshipByPerson, births, fieldLabels, kindFilter])

  const relatedMap = useMemo(() => buildRelatedMap(items), [items])

  useEffect(() => {
    activeIndexRef.current = activeIndex
  }, [activeIndex])

  useEffect(() => {
    if (loadState !== 'ready') return
    if (items.length === 0) {
      setActiveIndex(0)
      return
    }
    if (activeIndex >= items.length) setActiveIndex(items.length - 1)
  }, [items, loadState, activeIndex])

  const current = items[activeIndex] || null

  const armLock = (driver, ms = 480) => {
    driverRef.current = driver
    lockUntilRef.current = Date.now() + ms
  }
  const isLockedBy = (other) => (
    driverRef.current === other && Date.now() < lockUntilRef.current
  )

  /** 高亮项滚进左侧索引可视区（不再居中对齐）。 */
  const ensureRailTickVisible = useCallback((index, { smooth = false } = {}) => {
    const rail = railRef.current
    const tick = rail?.querySelector(`[data-rail-index="${index}"]`)
    if (!rail || !tick) return
    const railBox = rail.getBoundingClientRect()
    const tickBox = tick.getBoundingClientRect()
    let delta = 0
    if (tickBox.top < railBox.top + 4) delta = tickBox.top - railBox.top - 4
    else if (tickBox.bottom > railBox.bottom - 4) delta = tickBox.bottom - railBox.bottom + 4
    if (Math.abs(delta) < 1) return
    if (smooth) rail.scrollBy({ top: delta, behavior: 'smooth' })
    else rail.scrollTop += delta
  }, [])

  const alignFeedTo = useCallback((index, { smooth = true } = {}) => {
    const feed = feedRef.current
    if (!feed) return
    feed.scrollTo({ top: index * feed.clientHeight, behavior: smooth ? 'smooth' : 'instant' })
  }, [])

  const goTo = useCallback((index, source = 'tap') => {
    if (composing) return
    if (index < 0 || index >= items.length) return
    if (index === activeIndexRef.current) return
    armLock(source === 'rail' || source === 'scrub' ? 'rail' : 'feed', 520)
    activeIndexRef.current = index
    setActiveIndex(index)
    if (source !== 'feed') alignFeedTo(index, { smooth: source !== 'scrub' })
    if (source !== 'rail' && source !== 'scrub') {
      ensureRailTickVisible(index, { smooth: source === 'tap' })
    }
  }, [composing, items.length, alignFeedTo, ensureRailTickVisible])

  const indexFromRailClientY = useCallback((clientY) => {
    const rail = railRef.current
    if (!rail) return -1
    let best = -1
    let bestDist = Infinity
    rail.querySelectorAll('[data-rail-index]').forEach((tick) => {
      const box = tick.getBoundingClientRect()
      const index = Number(tick.getAttribute('data-rail-index'))
      if (Number.isNaN(index)) return
      if (clientY >= box.top && clientY <= box.bottom) {
        best = index
        bestDist = 0
        return
      }
      const dist = Math.abs(box.top + box.height / 2 - clientY)
      if (dist < bestDist) {
        bestDist = dist
        best = index
      }
    })
    return best
  }, [])

  const stopRailAutoScroll = useCallback(() => {
    if (railAutoScrollRef.current) {
      cancelAnimationFrame(railAutoScrollRef.current)
      railAutoScrollRef.current = 0
    }
  }, [])

  const scrubRailAt = useCallback((clientY) => {
    const index = indexFromRailClientY(clientY)
    if (index >= 0) goTo(index, 'scrub')
  }, [goTo, indexFromRailClientY])

  /** 拖到索引上下边缘时，列表比容器长就自动滚，边滚边按指尖位置继续选中。 */
  const pumpRailAutoScroll = useCallback((clientY) => {
    const rail = railRef.current
    if (!rail) {
      stopRailAutoScroll()
      return
    }
    const edge = 36
    const state = railPointerRef.current
    if (state) state.clientY = clientY

    scrubRailAt(clientY)
    if (railAutoScrollRef.current) return

    const step = () => {
      const live = railPointerRef.current
      const node = railRef.current
      if (!live?.scrubbing || !node) {
        railAutoScrollRef.current = 0
        return
      }
      const y = live.clientY
      const rect = node.getBoundingClientRect()
      const room = node.scrollHeight - node.clientHeight
      let dy = 0
      if (room > 1 && y < rect.top + edge) {
        const t = 1 - Math.max(0, (y - rect.top) / edge)
        dy = -Math.ceil(2 + t * 14)
      } else if (room > 1 && y > rect.bottom - edge) {
        const t = 1 - Math.max(0, (rect.bottom - y) / edge)
        dy = Math.ceil(2 + t * 14)
      }
      if (!dy) {
        railAutoScrollRef.current = 0
        scrubRailAt(y)
        return
      }
      const before = node.scrollTop
      node.scrollTop = Math.max(0, Math.min(room, before + dy))
      scrubRailAt(y)
      if (node.scrollTop === before) {
        railAutoScrollRef.current = 0
        return
      }
      railAutoScrollRef.current = requestAnimationFrame(step)
    }

    const box = rail.getBoundingClientRect()
    const maxScroll = rail.scrollHeight - rail.clientHeight
    const nearEdge = maxScroll > 1 && (
      clientY < box.top + edge || clientY > box.bottom - edge
    )
    if (nearEdge) railAutoScrollRef.current = requestAnimationFrame(step)
    else stopRailAutoScroll()
  }, [scrubRailAt, stopRailAutoScroll])

  const endRailPointer = useCallback(() => {
    const state = railPointerRef.current
    if (!state) return
    if (state.timer) window.clearTimeout(state.timer)
    stopRailAutoScroll()
    try {
      state.target?.releasePointerCapture?.(state.pointerId)
    } catch { /* 已释放则无妨 */ }
    railPointerRef.current = null
    setRailScrubbing(false)
  }, [stopRailAutoScroll])

  const onRailPointerDown = useCallback((event) => {
    if (composing || items.length === 0) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const tick = event.target.closest?.('[data-rail-index]')
    const startIndex = tick
      ? Number(tick.getAttribute('data-rail-index'))
      : indexFromRailClientY(event.clientY)
    const state = {
      pointerId: event.pointerId,
      target: event.currentTarget,
      startX: event.clientX,
      startY: event.clientY,
      clientY: event.clientY,
      startIndex: Number.isNaN(startIndex) ? -1 : startIndex,
      scrubbing: false,
      moved: false,
      timer: 0,
    }
    railPointerRef.current = state
    // 长按约 180ms 进入 scrub；其间竖直拖动也会提前进入（类微信右侧清单）。
    state.timer = window.setTimeout(() => {
      if (!railPointerRef.current || railPointerRef.current !== state) return
      state.scrubbing = true
      setRailScrubbing(true)
      try { state.target.setPointerCapture(state.pointerId) } catch { /* 旧浏览器可忽略 */ }
      if (state.startIndex >= 0) goTo(state.startIndex, 'scrub')
      pumpRailAutoScroll(state.clientY)
    }, 180)
  }, [composing, items.length, indexFromRailClientY, goTo, pumpRailAutoScroll])

  const onRailPointerMove = useCallback((event) => {
    const state = railPointerRef.current
    if (!state || state.pointerId !== event.pointerId) return
    state.clientY = event.clientY
    const dx = event.clientX - state.startX
    const dy = event.clientY - state.startY
    if (!state.scrubbing) {
      if (Math.hypot(dx, dy) < 6) return
      state.moved = true
      if (Math.abs(dy) >= Math.abs(dx)) {
        window.clearTimeout(state.timer)
        state.timer = 0
        state.scrubbing = true
        setRailScrubbing(true)
        try { state.target.setPointerCapture(state.pointerId) } catch { /* 无妨 */ }
        event.preventDefault()
        pumpRailAutoScroll(event.clientY)
      } else {
        endRailPointer()
      }
      return
    }
    event.preventDefault()
    pumpRailAutoScroll(event.clientY)
  }, [pumpRailAutoScroll, endRailPointer])

  const onRailPointerUp = useCallback((event) => {
    const state = railPointerRef.current
    if (!state || state.pointerId !== event.pointerId) return
    const wasScrubbing = state.scrubbing
    const startIndex = state.startIndex
    const moved = state.moved
    endRailPointer()
    // 短按未拖：点哪高亮哪。
    if (!wasScrubbing && !moved && startIndex >= 0) goTo(startIndex, 'tap')
  }, [endRailPointer, goTo])

  useEffect(() => () => {
    const state = railPointerRef.current
    if (state?.timer) window.clearTimeout(state.timer)
    stopRailAutoScroll()
    railPointerRef.current = null
  }, [stopRailAutoScroll])

  useEffect(() => {
    const feed = feedRef.current
    if (!feed || composing || items.length === 0) return undefined

    let frame = 0
    const readIndex = () => {
      const height = feed.clientHeight || 1
      return Math.max(0, Math.min(items.length - 1, Math.round(feed.scrollTop / height)))
    }

    const commitFromFeed = () => {
      if (isLockedBy('rail')) return
      const index = readIndex()
      if (index === activeIndexRef.current) return
      armLock('feed', 420)
      activeIndexRef.current = index
      setActiveIndex(index)
      ensureRailTickVisible(index, { smooth: false })
    }

    const onScroll = () => {
      if (isLockedBy('rail')) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(commitFromFeed)
    }

    feed.addEventListener('scroll', onScroll, { passive: true })
    feed.addEventListener('scrollend', commitFromFeed)
    ensureRailTickVisible(activeIndexRef.current, { smooth: false })
    return () => {
      cancelAnimationFrame(frame)
      feed.removeEventListener('scroll', onScroll)
      feed.removeEventListener('scrollend', commitFromFeed)
    }
  }, [items, composing, loadState, ensureRailTickVisible])

  const cancelCompose = () => {
    setComposeMode(null)
    setDraftTitle('')
    setDraftBody('')
    setDraftKind(cfg.defaultKind)
    setFactEdit(null)
    setBirthPreview({ status: 'idle', data: null, error: '' })
  }

  const startNew = () => {
    if (domain === 'birth') {
      startSealBirth()
      return
    }
    setComposeMode('create')
    setDraftTitle('')
    setDraftBody('')
    setDraftKind(cfg.defaultKind)
    setFactEdit(null)
  }

  const startSealBirth = () => {
    setComposeMode('seal-birth')
    setBirthForm({
      label: '',
      is_self: true,
      date: '',
      time: '',
      place: '',
      gender: '',
      notes: '',
      consent: false,
      preview: null,
      age: null,
    })
    setBirthPreview({ status: 'idle', data: null, error: '' })
  }

  const stampProphecy = async (note) => {
    if (!note || note.kind !== PROPHECY_KIND || busy) return
    const cur = PROPHECY_VERIFY_MARKS.includes(note.verify) ? note.verify : 'pending'
    const next = PROPHECY_VERIFY_MARKS[(PROPHECY_VERIFY_MARKS.indexOf(cur) + 1) % PROPHECY_VERIFY_MARKS.length]
    setNotes((rows) => rows.map((row) => (
      row.id === note.id ? { ...row, verify: next } : row
    )))
    setStampPulseId(null)
    // 下一帧再挂 is-pulse，好让同态连点也能重播落印动画
    window.requestAnimationFrame(() => setStampPulseId(note.id))
    try {
      await req(`/api/me/notes/${note.id}`, { method: 'PATCH', body: { verify: next } })
    } catch (e) {
      setNotes((rows) => rows.map((row) => (
        row.id === note.id ? { ...row, verify: cur } : row
      )))
      setStampPulseId(null)
      toast(e.message || '核對狀態暫時無法更新，請稍後再試。')
    }
  }

  const beginNoteEdit = () => {
    if (current?.type !== 'note') return
    if (current.note.kind === CASE_KIND) return
    setComposeMode('edit-note')
    setDraftTitle(current.note.title || '')
    setDraftBody(current.note.body_md || '')
    setDraftKind(current.note.kind || cfg.defaultKind)
    setFactEdit(null)
  }

  const beginFactEdit = () => {
    if (current?.type !== 'fact') return
    setComposeMode('edit-fact')
    setFactEdit({
      id: current.fact.id,
      category: current.fact.category || '',
      content: current.fact.content || '',
      importance: String(current.fact.importance || 3),
    })
  }

  const saveNote = async () => {
    if (busy) return
    const title = draftTitle.trim() || previewOf(draftBody, 20)
    if (!title && !draftBody.trim()) {
      toast('請先填寫標題或內容。')
      return
    }
    const kind = domain === 'relations' ? 'person' : (domain === 'birth' ? (draftKind || 'insight') : draftKind)
    setBusy(true)
    try {
      if (composeMode === 'create') {
        const body = { title, kind, body_md: draftBody, importance: 3 }
        if (domain === 'birth') body.source_ref = 'birth'
        await req('/api/me/notes', { method: 'POST', body })
        toast(domain === 'relations' ? '人物筆記已保存。' : domain === 'birth' ? '生辰筆記已保存。' : '筆記已保存。')
        cancelCompose()
        await loadNotes()
        onGraphChange?.()
        setActiveIndex(0)
        window.setTimeout(() => {
          armLock('feed', 520)
          alignFeedTo(0, { smooth: true })
          ensureRailTickVisible(0, { smooth: false })
        }, 40)
        return
      }
      if (composeMode === 'edit-note' && current?.type === 'note') {
        await req(`/api/me/notes/${current.id}`, {
          method: 'PATCH',
          body: { title, kind, body_md: draftBody },
        })
        toast('修改已保存。')
        cancelCompose()
        await loadNotes()
        onGraphChange?.()
      }
    } catch (e) {
      toast(e.message || '暫時無法保存，請稍後再試。')
    } finally {
      setBusy(false)
    }
  }

  const deleteNote = async () => {
    if (current?.type === 'note' && current.note.kind === CASE_KIND) {
      toast('請先打開問卦回放，再刪除這筆記錄。')
      return
    }
    if (current?.type !== 'note') return
    if (!(await confirmAction(`確定刪除「${current.note.title}」嗎？`))) return
    setBusy(true)
    try {
      await req(`/api/me/notes/${current.id}`, { method: 'DELETE' })
      toast('已刪除。')
      cancelCompose()
      await loadNotes()
      onGraphChange?.()
    } catch (e) {
      toast(e.message || '暫時無法刪除，請稍後再試。')
    } finally {
      setBusy(false)
    }
  }

  const commitFactEdit = async () => {
    if (!factEdit || !onSaveFact) return
    const ok = await onSaveFact(factEdit)
    if (ok !== false) cancelCompose()
  }

  const commitSealBirth = async () => {
    if (!onCreateBirth || busy) return
    if (!birthForm.label.trim()) {
      toast('請填寫姓名。')
      return
    }
    if (!birthForm.gender) {
      toast('請選擇性別。')
      return
    }
    if (!birthForm.date) {
      toast('請填寫出生日期。')
      return
    }
    if (!birthForm.time) {
      toast('請選擇出生時辰。')
      return
    }
    if (!birthForm.consent) {
      toast('請先確認你同意保存這份生辰資料。')
      return
    }
    if (birthPreview.status === 'loading') {
      toast('正在換算八字，請稍候。')
      return
    }
    if (birthPreview.status !== 'ready' || !birthPreview.data?.pillarsText) {
      toast('請等待八字換算完成後再保存。')
      return
    }
    setBusy(true)
    try {
      const ok = await onCreateBirth({
        ...birthForm,
        age: ageFromBirthDate(birthForm.date),
        preview: birthPreview.data,
      })
      if (ok !== false) {
        cancelCompose()
        onGraphChange?.()
      }
    } finally {
      setBusy(false)
    }
  }

  // 生辰新建：年月日时一变就换算四柱
  useEffect(() => {
    if (composeMode !== 'seal-birth') return undefined
    if (!birthForm.date) {
      setBirthPreview({ status: 'idle', data: null, error: '' })
      return undefined
    }
    let cancelled = false
    const timer = window.setTimeout(async () => {
      setBirthPreview((cur) => ({ ...cur, status: 'loading', error: '' }))
      try {
        const q = new URLSearchParams({ date: birthForm.date })
        if (birthForm.time) q.set('time', birthForm.time)
        const data = await req(`/api/huangli/birth?${q}`)
        if (cancelled) return
        setBirthPreview({ status: 'ready', data, error: '' })
        setBirthForm((form) => ({
          ...form,
          preview: data,
          age: ageFromBirthDate(form.date),
        }))
      } catch (e) {
        if (cancelled) return
        setBirthPreview({ status: 'error', data: null, error: e.message || '暫時無法換算八字，請稍後再試。' })
      }
    }, 280)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [composeMode, birthForm.date, birthForm.time])

  const openWiki = (title) => {
    const index = items.findIndex((item) => item.type === 'note' && item.note.title === title)
    if (index >= 0) goTo(index, 'tap')
    else toast(`目前找不到「${title}」這篇筆記。`)
  }

  const openFromGraph = useCallback((target) => {
    if (!target?.type || target.id == null) return
    setFocusTarget(target)
    setMode('vault')
  }, [])

  useEffect(() => {
    if (mode !== 'vault' || !focusTarget || loadState !== 'ready') return
    const index = items.findIndex(
      (item) => item.type === focusTarget.type && item.id === focusTarget.id,
    )
    if (index < 0) {
      toast('目前找不到這則內容，可能已被刪除。')
      setFocusTarget(null)
      return
    }
    setFocusTarget(null)
    window.requestAnimationFrame(() => goTo(index, 'tap'))
  }, [mode, focusTarget, items, loadState, goTo])

  if (mode === 'graph') {
    return (
      <section className="st-arc-panel st-mem-graph-shell" aria-label={cfg.graphTitle}>
        <header className="st-mem-toolbar">
          <button type="button" className="st-mem-toolbtn" onClick={() => setMode('vault')}>
            <ArrowLeft size={15} aria-hidden="true" />
            {cfg.backLabel}
          </button>
          <b className="st-mem-toolbar-title">{cfg.graphTitle}</b>
        </header>
        <div className="st-mem-graph-body">
          <NoteGraphPanel view={cfg.graphView} revision={graphRevision} onOpenMemory={openFromGraph} />
        </div>
      </section>
    )
  }

  return (
    <section className="st-arc-panel st-mem-vault" aria-label={cfg.title}>
      <header className="st-mem-toolbar">
        <b className="st-mem-toolbar-title">{cfg.title}</b>
        <div className="st-mem-toolbar-actions">
          {cfg.allowCreate !== false && (
            <button type="button" className="st-mem-toolbtn" onClick={startNew} disabled={composing}>
              <FilePlus2 size={15} aria-hidden="true" />
              新建
            </button>
          )}
          {cfg.showGraph !== false && (
            <button
              type="button"
              className="st-mem-toolbtn st-mem-toolbtn--graph"
              onClick={() => setMode('graph')}
              disabled={composing}
            >
              <Network size={15} aria-hidden="true" />
              關聯圖
            </button>
          )}
        </div>
      </header>

      {cfg.showKinds && (
        <div className="st-mem-kinds st-mem-filters" role="group" aria-label="按類型篩選">
          <button
            type="button"
            className={kindFilter === 'all' ? 'is-on' : ''}
            onClick={() => setKindFilter('all')}
          >
            全部
          </button>
          {Object.entries(KIND_LABEL_ALL).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              className={kindFilter === kind ? 'is-on' : ''}
              onClick={() => setKindFilter(kind)}
            >
              {label}
            </button>
          ))}
          {cfg.includeFacts && (
            <button
              type="button"
              className={kindFilter === 'fact' ? 'is-on' : ''}
              onClick={() => setKindFilter('fact')}
            >
              簡記
            </button>
          )}
        </div>
      )}

      <div className={`st-mem-split${composing ? ' is-composing' : ''}`}>
        <div className="st-mem-rail-wrap">
          <aside
            className={`st-mem-rail${railScrubbing ? ' is-scrubbing' : ''}`}
            ref={railRef}
            aria-label="時間索引"
            onPointerDown={onRailPointerDown}
            onPointerMove={onRailPointerMove}
            onPointerUp={onRailPointerUp}
            onPointerCancel={onRailPointerUp}
          >
            {loadState === 'loading' && <p className="st-mem-empty">正在載入…</p>}
            {loadState === 'ready' && items.length === 0 && !composing && (
              <p className="st-mem-empty">空</p>
            )}
            {items.map((item, index) => (
              <button
                key={itemKey(item)}
                type="button"
                data-rail-index={index}
                className={`st-mem-tick${index === activeIndex && !composing ? ' is-on' : ''}${item.type === 'fact' || item.type === 'birth' ? ' is-fact' : ''}`}
                title={item.title}
                aria-label={item.title}
                aria-current={index === activeIndex ? 'true' : undefined}
              >
                <time dateTime={item.at || undefined}>{formatListTime(item.at)}</time>
              </button>
            ))}
          </aside>
        </div>

        <div className="st-mem-feed" ref={feedRef} aria-label={cfg.ariaFeed}>
          {loadState === 'ready' && items.length === 0 && !composing && (
            <div className="st-mem-card st-mem-card--empty">
              <p className="st-mem-empty">{cfg.empty}</p>
            </div>
          )}

          {items.map((item, index) => {
            const related = relatedMap.get(itemKey(item)) || []
            return (
              <article
                key={itemKey(item)}
                className="st-mem-card"
                data-mem-index={index}
                aria-label={item.title}
              >
                {item.type === 'note' && item.note.kind === CASE_KIND && (
                  <>
                    <header className="st-mem-doc-head">
                      <div className="st-mem-doc-titles">
                        <h3>{item.note.title || '未命名問卦'}</h3>
                        <p className="st-mem-doc-meta">問卦記錄 · 依當時對話整理 · 不可編輯</p>
                      </div>
                      {index === activeIndex && (
                        <div className="st-mem-case-actions">
                          <button
                            type="button"
                            className="st-arc-inline-btn"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => onOpenRecord?.(item.note)}
                          >
                            <ScrollText size={14} aria-hidden="true" />打開回放
                          </button>
                          <button
                            type="button"
                            className="st-arc-inline-btn st-arc-inline-btn-primary"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => onContinueRecord?.(item.note)}
                          >
                            <MessageCircle size={14} aria-hidden="true" />繼續問
                          </button>
                        </div>
                      )}
                    </header>
                    <div className="st-mem-md">
                      {item.note.body_md
                        ? renderMarkdown(item.note.body_md, { onWikiLink: openWiki })
                        : <p className="st-mem-empty">這筆記錄目前沒有可回看的內容。</p>}
                    </div>
                  </>
                )}

                {item.type === 'note' && item.note.kind !== CASE_KIND && (() => {
                  const isProphecy = item.note.kind === PROPHECY_KIND
                  const mark = PROPHECY_VERIFY_MARKS.includes(item.note.verify)
                    ? item.note.verify
                    : 'pending'
                  return (
                  <>
                    <header className="st-mem-doc-head">
                      <div className="st-mem-doc-titles">
                        <h3>{item.note.title || '未命名'}</h3>
                        {isProphecy && (
                          <p className="st-mem-doc-meta">可核驗判斷 · 可在回訪後更新結果</p>
                        )}
                        {item.relationship && (
                          <p className="st-mem-doc-meta">
                            {relationLabel(item.relationship.relation_type)}
                            {item.relationship.closeness
                              ? ` · 親近度 ${item.relationship.closeness}/5`
                              : ''}
                            {item.relationship.status === 'auto' ? ' · 根據對話自動關聯' : ''}
                          </p>
                        )}
                        {domain === 'birth' && (
                          <p className="st-mem-doc-meta">命盤筆記</p>
                        )}
                      </div>
                      {index === activeIndex && (
                        <div className="st-mem-doc-actions">
                          <button type="button" className="st-arc-inline-btn" onClick={beginNoteEdit}>
                            <Pencil size={14} aria-hidden="true" />編輯
                          </button>
                          <button type="button" className="st-arc-inline-btn st-arc-inline-btn-danger" disabled={busy} onClick={deleteNote}>
                            <Trash2 size={14} aria-hidden="true" />刪除
                          </button>
                        </div>
                      )}
                    </header>
                    <div className={`st-mem-md${isProphecy ? ' st-mem-md--prophecy' : ''}`}>
                      {item.note.body_md
                        ? renderMarkdown(item.note.body_md, { onWikiLink: openWiki })
                        : <p className="st-mem-empty">這篇筆記目前沒有內容。</p>}
                    </div>
                    {isProphecy && index === activeIndex && (
                      <button
                        type="button"
                        className={`st-mem-case-stamp is-${mark}${stampPulseId === item.note.id ? ' is-pulse' : ''}`}
                        aria-label={`核對狀態：目前為${PROPHECY_VERIFY_ARIA[mark]}，點按切換`}
                        onMouseDown={(event) => event.preventDefault()}
                        onAnimationEnd={() => {
                          if (stampPulseId === item.note.id) setStampPulseId(null)
                        }}
                        onClick={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          stampProphecy(item.note)
                        }}
                      >
                        <span>{PROPHECY_VERIFY_LABEL[mark]}</span>
                      </button>
                    )}
                  </>
                  )
                })()}

                {item.type === 'fact' && (
                  <>
                    <header className="st-mem-doc-head">
                      <h3>{categoryLabel(item.fact.category)}</h3>
                      {index === activeIndex && (
                        <div className="st-mem-doc-actions">
                          <button type="button" className="st-arc-inline-btn" onClick={beginFactEdit}>
                            <Pencil size={14} aria-hidden="true" />修改
                          </button>
                          <button
                            type="button"
                            className="st-arc-inline-btn st-arc-inline-btn-danger"
                            onClick={() => onDeleteFact?.(item.fact)}
                          >
                            <Trash2 size={14} aria-hidden="true" />刪除
                          </button>
                        </div>
                      )}
                    </header>
                    <div className="st-mem-md">
                      {renderMarkdown(item.fact.content, { onWikiLink: openWiki })}
                      {item.fact.quote && (
                        <blockquote className="st-arc-quote">你當時說：「{item.fact.quote}」</blockquote>
                      )}
                    </div>
                  </>
                )}

                {item.type === 'birth' && (() => {
                  const dossier = item.dossier || normalizeBirthDossier(item.profile)
                  const birthLine = [
                    dossier.birthDate || '未填日期',
                    dossier.shichenName
                      ? `${dossier.shichenName}${dossier.shichenRange ? `（${dossier.shichenRange}）` : ''}`
                      : '',
                  ].filter(Boolean).join(' · ')
                  const pillarsLine = dossier.pillarsText || '尚未換算八字'
                  return (
                    <>
                      <header className="st-mem-doc-head">
                        <div className="st-mem-doc-titles">
                          <h3>{dossier.name}</h3>
                          <p className="st-mem-doc-meta">
                            {item.profile.is_self ? '本人' : '他人'}
                            {' · '}
                            生辰檔
                            {item.profile.source_type === 'agent' ? ' · 由對話保存' : ''}
                          </p>
                        </div>
                        {index === activeIndex && onDeleteBirth && (
                          <div className="st-mem-doc-actions">
                            <button
                              type="button"
                              className="st-arc-inline-btn st-arc-inline-btn-danger"
                              onClick={() => onDeleteBirth(item.profile)}
                            >
                              <Trash2 size={14} aria-hidden="true" />刪除
                            </button>
                          </div>
                        )}
                      </header>
                      <div className="st-mem-dossier">
                        <div className="st-mem-dossier-row">
                          <span>姓名</span>
                          <strong>{dossier.name}</strong>
                        </div>
                        <div className="st-mem-dossier-row">
                          <span>性別</span>
                          <strong>{dossier.gender || '未填'}</strong>
                        </div>
                        <div className="st-mem-dossier-row">
                          <span>年齡</span>
                          <strong>{dossier.age != null ? `${dossier.age} 歲` : '—'}</strong>
                        </div>
                        <div className="st-mem-dossier-row">
                          <span>出生</span>
                          <strong>{birthLine}</strong>
                        </div>
                        <div className="st-mem-dossier-row">
                          <span>八字</span>
                          <strong className="st-mem-dossier-pillars">{pillarsLine}</strong>
                        </div>
                        {dossier.lunarText ? (
                          <div className="st-mem-dossier-row">
                            <span>農曆</span>
                            <strong>{dossier.lunarText}</strong>
                          </div>
                        ) : null}
                        <div className="st-mem-dossier-row is-notes">
                          <span>備註</span>
                          <strong>{dossier.notes || '暫無備註'}</strong>
                        </div>
                      </div>
                    </>
                  )
                })()}

                {related.length > 0 && (
                  <footer className="st-mem-related" aria-label="相關內容">
                    <small>
                      <Link2 size={12} aria-hidden="true" />
                      相關內容 {related.length}
                    </small>
                    <ul>
                      {related.slice(0, 8).map((link) => (
                        <li key={`${itemKey(item)}-${link.title}`}>
                          <button type="button" onClick={() => goTo(link.index, 'tap')}>
                            <em>{KIND_LABEL_ALL[link.kind] || '筆記'}</em>
                            {link.title}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </footer>
                )}
              </article>
            )
          })}
        </div>

        {(composeMode === 'create' || composeMode === 'edit-note') && (
          <div className="st-mem-composer" role="dialog" aria-label={composeMode === 'create' ? '新建' : '編輯'}>
            <header className="st-mem-doc-head">
              <input
                className="st-mem-title-input"
                value={draftTitle}
                onChange={(event) => setDraftTitle(event.target.value)}
                maxLength={40}
                placeholder={domain === 'relations' ? '稱呼，例如「阿青」' : domain === 'birth' ? '例如「我的命盤備忘」' : '標題'}
              />
              <div className="st-mem-doc-actions">
                <button type="button" className="st-arc-inline-btn st-arc-inline-btn-primary" disabled={busy} onClick={saveNote}>
                  <Save size={14} aria-hidden="true" />{busy ? '保存中' : '保存'}
                </button>
                <button type="button" className="st-arc-inline-btn" onClick={cancelCompose}>取消</button>
              </div>
            </header>
            {cfg.showKinds && (
              <div className="st-mem-kinds" role="group" aria-label="筆記類型">
                {Object.entries(KIND_LABEL).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    className={draftKind === kind ? 'is-on' : ''}
                    onClick={() => setDraftKind(kind)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <textarea
              className="st-mem-editor"
              value={draftBody}
              onChange={(event) => setDraftBody(event.target.value)}
              maxLength={8000}
              rows={12}
              placeholder={'可使用標題和清單；輸入 [[名稱]] 可關聯其他內容。'}
            />
          </div>
        )}

        {composeMode === 'edit-fact' && factEdit && (
          <div className="st-mem-composer" role="dialog" aria-label="修改這條內容">
            <header className="st-mem-doc-head">
              <h3>修改這條內容</h3>
              <div className="st-mem-doc-actions">
                <button type="button" className="st-arc-inline-btn st-arc-inline-btn-primary" onClick={commitFactEdit}>
                  <Save size={14} aria-hidden="true" />保存修改
                </button>
                <button type="button" className="st-arc-inline-btn" onClick={cancelCompose}>取消</button>
              </div>
            </header>
            <div className="st-arc-field-row">
              <label className="st-arc-field">
                <span>分類</span>
                <input
                  list="st-arc-fact-categories"
                  value={factEdit.category}
                  onChange={(event) => setFactEdit((edit) => ({ ...edit, category: event.target.value }))}
                  maxLength={32}
                />
              </label>
              <label className="st-arc-field">
                <span>重要程度（1 低，5 高）</span>
                <select
                  value={factEdit.importance}
                  onChange={(event) => setFactEdit((edit) => ({ ...edit, importance: event.target.value }))}
                >
                  {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>
            </div>
            <textarea
              className="st-mem-editor"
              value={factEdit.content}
              onChange={(event) => setFactEdit((edit) => ({ ...edit, content: event.target.value }))}
              maxLength={2000}
              rows={10}
            />
          </div>
        )}

        {composeMode === 'seal-birth' && (
          <div className="st-mem-composer" role="dialog" aria-label="新建生辰檔">
            <header className="st-mem-doc-head">
              <h3>新建生辰檔</h3>
              <div className="st-mem-doc-actions">
                <button type="button" className="st-arc-inline-btn st-arc-inline-btn-primary" disabled={busy} onClick={commitSealBirth}>
                  <ShieldCheck size={14} aria-hidden="true" />{busy ? '保存中' : '保存'}
                </button>
                <button type="button" className="st-arc-inline-btn" onClick={cancelCompose}>取消</button>
              </div>
            </header>
            <p className="st-mem-seal-hint">保存後會在生辰檔中顯示姓名、性別、出生年月日時與換算後的八字。</p>
            <div className="st-arc-field-row">
              <label className="st-arc-field">
                <span>姓名</span>
                <input
                  value={birthForm.label}
                  onChange={(event) => setBirthForm((form) => ({ ...form, label: event.target.value }))}
                  maxLength={80}
                  placeholder="姓名"
                  required
                />
              </label>
              <label className="st-arc-field">
                <span>性別</span>
                <select
                  value={birthForm.gender}
                  onChange={(event) => setBirthForm((form) => ({ ...form, gender: event.target.value }))}
                  required
                >
                  <option value="">請選擇</option>
                  <option value="女">女</option>
                  <option value="男">男</option>
                  <option value="其他">其他</option>
                </select>
              </label>
            </div>
            <div className="st-arc-field-row">
              <label className="st-arc-field">
                <span>資料屬於</span>
                <select
                  value={birthForm.is_self ? 'self' : 'other'}
                  onChange={(event) => setBirthForm((form) => ({ ...form, is_self: event.target.value === 'self' }))}
                >
                  <option value="self">我自己</option>
                  <option value="other">他人（已取得同意）</option>
                </select>
              </label>
              <label className="st-arc-field">
                <span>公曆出生日期</span>
                <input
                  type="date"
                  min="1800-01-01"
                  max="2200-12-31"
                  value={birthForm.date}
                  onChange={(event) => setBirthForm((form) => ({ ...form, date: event.target.value }))}
                  required
                />
              </label>
            </div>
            <label className="st-arc-field">
              <span>時辰</span>
              <select
                value={birthForm.time}
                onChange={(event) => setBirthForm((form) => ({ ...form, time: event.target.value }))}
                required
              >
                <option value="">請選擇時辰</option>
                {BAZI_SHICHEN.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.name} {item.range}
                  </option>
                ))}
              </select>
            </label>

            <label className="st-arc-field">
              <span>備註</span>
              <textarea
                value={birthForm.notes}
                onChange={(event) => setBirthForm((form) => ({ ...form, notes: event.target.value }))}
                maxLength={500}
                rows={3}
                placeholder="簡單備註，如用神提醒、作息習慣等"
              />
            </label>

            <div className="st-mem-birth-preview" aria-live="polite">
              {!birthForm.date && <p>選定日期與時辰後，八字會在此換算。</p>}
              {birthForm.date && birthPreview.status === 'loading' && <p>正在換算八字…</p>}
              {birthPreview.status === 'error' && <p className="st-arc-action-error">{birthPreview.error}</p>}
              {birthPreview.status === 'ready' && birthPreview.data && (
                <>
                  <p>
                    <b>年齡</b>
                    {ageFromBirthDate(birthForm.date) != null ? `${ageFromBirthDate(birthForm.date)} 歲` : '—'}
                    {shichenOfTime(birthForm.time) ? ` · ${shichenOfTime(birthForm.time).name}` : ''}
                  </p>
                  <p><b>農曆</b>{birthPreview.data.lunar?.text || '—'}</p>
                  <p><b>八字</b>{birthPreview.data.pillarsText || '—'}</p>
                </>
              )}
            </div>

            <label className="st-arc-check st-arc-consent">
              <input
                type="checkbox"
                checked={birthForm.consent}
                onChange={(event) => setBirthForm((form) => ({ ...form, consent: event.target.checked }))}
                required
              />
              <span>我同意保存這份生辰資料，並知悉可隨時刪除；若資料屬於他人，我已取得本人同意。</span>
            </label>
          </div>
        )}
      </div>
    </section>
  )
}
