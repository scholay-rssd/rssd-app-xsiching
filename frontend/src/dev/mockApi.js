import { devMockDatabaseKey, pushDevRequestLog, readDevConfig } from './devStore.js'
import {
  adminDashboardFixture,
  caseNoteFor,
  createMockDatabase,
  dateKey,
  mockHuangli,
  monthFixture,
  nowIso,
  renderCaseMarkdown,
} from './mockFixtures.js'

const RUNTIME_KEY = '__8TRI_DEV_MOCK_RUNTIME__'
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-8tri-mock': '1' }

const clone = (value) => (value === undefined ? undefined : structuredClone(value))

function jwtFor(user) {
  const encode = (value) => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub: String(user.id), role: user.role, exp: 4102444800 })}.mock`
}

function json(data, status = 200, headers = {}) {
  return new Response(status === 204 ? null : JSON.stringify(data ?? {}), {
    status,
    headers: { ...JSON_HEADERS, ...headers },
  })
}

const noContent = () => json(null, 204)

async function requestBody(input, init) {
  const body = init?.body
  if (typeof body === 'string') {
    try { return JSON.parse(body) } catch { return {} }
  }
  if (body instanceof FormData) return Object.fromEntries(body.entries())
  if (body instanceof URLSearchParams) return Object.fromEntries(body.entries())
  if (body instanceof Blob) {
    try { return JSON.parse(await body.text()) } catch { return {} }
  }
  if (input instanceof Request) {
    const type = input.headers.get('content-type') || ''
    try {
      if (type.includes('application/json')) return await input.clone().json()
      if (type.includes('multipart/form-data')) return Object.fromEntries((await input.clone().formData()).entries())
    } catch { return {} }
  }
  return {}
}

function wait(ms, signal) {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  if (!ms) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      window.clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }, { once: true })
  })
}

const FIXTURE_SEED = 10

function loadMockDatabase(scenario) {
  const fallback = createMockDatabase(scenario)
  fallback._fixtureSeed = FIXTURE_SEED
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(devMockDatabaseKey(scenario)) || 'null')
    if (!stored || typeof stored !== 'object') return fallback

    // 空状态场景：尊重已落盘的空库。
    if (scenario === 'empty') {
      return {
        ...fallback,
        ...stored,
        pendingAsks: stored.pendingAsks || {},
        cultivation: { ...fallback.cultivation, ...stored.cultivation },
        adminConfigs: { ...fallback.adminConfigs, ...stored.adminConfigs },
        adminUsers: Array.isArray(stored.adminUsers) ? stored.adminUsers : fallback.adminUsers,
        _fixtureSeed: FIXTURE_SEED,
      }
    }

    // 丰富场景：seed 过期，或记忆库被掏空（旧 bug / 误点清空），一律回灌 fixtures。
    const notesEmpty = !Array.isArray(stored.notes) || stored.notes.length === 0
    const factsEmpty = !Array.isArray(stored.facts) || stored.facts.length === 0
    const summaryEmpty = !String(stored.memorySummary?.summary || '').trim()
    const seedStale = stored._fixtureSeed !== FIXTURE_SEED
    if (seedStale || (notesEmpty && factsEmpty && summaryEmpty)) {
      return fallback
    }

    return {
      ...fallback,
      ...stored,
      pendingAsks: stored.pendingAsks || {},
      cultivation: { ...fallback.cultivation, ...stored.cultivation },
      adminConfigs: { ...fallback.adminConfigs, ...stored.adminConfigs },
      adminUsers: Array.isArray(stored.adminUsers) ? stored.adminUsers : fallback.adminUsers,
      // 单独把记忆库字段在「笔记被掏空」时救回来，避免只剩总览壳。
      notes: notesEmpty ? fallback.notes : stored.notes,
      facts: factsEmpty ? fallback.facts : stored.facts,
      memorySummary: summaryEmpty ? fallback.memorySummary : stored.memorySummary,
      relationships: Array.isArray(stored.relationships) && stored.relationships.length
        ? stored.relationships
        : fallback.relationships,
      graph: stored.graph?.nodes?.length > 1 ? stored.graph : fallback.graph,
      _fixtureSeed: FIXTURE_SEED,
    }
  } catch {
    return fallback
  }
}

function persistMockDatabase(runtime) {
  try {
    window.sessionStorage.setItem(runtime.databaseKey, JSON.stringify(runtime.db))
  } catch { /* sessionStorage 不可用时退回单页内存 Mock */ }
}

/** 若 Dev 面板已切换场景而页面尚未重载，把运行时库切到对应场景，避免继续读旧空库。 */
function ensureRuntimeScenario(runtime, scenario) {
  const nextKey = devMockDatabaseKey(scenario)
  const sameSlot = runtime.databaseKey === nextKey && runtime.scenario === scenario
  const needsHeal = scenario !== 'empty' && !runtime.db?.notes?.length
  if (sameSlot && !needsHeal) return
  try {
    if (runtime.databaseKey && !sameSlot) persistMockDatabase(runtime)
  } catch { /* 切库前尽力落盘旧场景 */ }
  runtime.scenario = scenario
  runtime.databaseKey = nextKey
  runtime.db = loadMockDatabase(scenario)
  syncGraph(runtime.db)
}

function routeId(path, pattern) {
  const match = path.match(pattern)
  return match ? decodeURIComponent(match[1]) : null
}

function publicUser(user) {
  return clone(user)
}

function scenarioUser(scenario) {
  return createMockDatabase(scenario).user
}

function cultivationSummary(db) {
  const cultivation = db.cultivation
  const next = cultivation.next_threshold
  const progress = next === null
    ? 1
    : Math.max(0, Math.min(1, (cultivation.dao_merit - cultivation.cur_threshold) / (next - cultivation.cur_threshold)))
  return {
    ...clone(cultivation),
    progress: Number(progress.toFixed(3)),
    dex: db.books.map((book) => ({ codex: book.codex, label: book.label, have: book.lit, total: book.total })),
    decorations: [],
    daily_remaining: Math.max(0, cultivation.daily_cap - cultivation.today_earned),
  }
}

function addBookEntry(db, codex, key, way, extra = {}) {
  const book = db.books.find((item) => item.codex === codex)
  if (!book) return { book: null, entry: null, already: false }
  const existing = book.entries.find((item) => item.key === key)
  if (existing) return { book, entry: existing, already: true }
  const entry = { key, way, at: nowIso(), ...extra }
  book.entries.push(entry)
  book.lit += 1
  if (way === '研习') book.studied += 1
  return { book, entry, already: false }
}

function syncGraph(db) {
  const nodes = [{ id: 'self', type: 'self', label: '我', data: {} }]
  const edges = []
  const personIds = new Set()
  for (const relation of db.relationships) {
    const person = relation.person || {}
    if (!person.id || personIds.has(person.id)) continue
    personIds.add(person.id)
    nodes.push({ id: `person:${person.id}`, type: 'person', label: person.display_name || '未命名关系', data: { person_id: person.id, relation_type: relation.relation_type, status: relation.status } })
    edges.push({ id: `relationship:${relation.id}`, type: 'relationship', source: 'self', target: `person:${person.id}`, data: { relationship_id: relation.id } })
  }
  for (const note of db.notes) {
    // kind="case" 是往事案卷在「记忆」里的镜像（见 caseNoteFor / syncCaseNote），下方已经从
    // db.conversations 直接画出同一件事的 case: 节点，这里跳过以免重复画两枚节点/悬边。
    if (note.kind === 'case') continue
    nodes.push({
      id: `note:${note.id}`,
      type: 'note',
      label: note.title || '未命名笔记',
      data: {
        note_id: note.id,
        kind: note.kind,
        status: note.status,
        source_type: note.source_type,
        source_ref: note.source_ref || null,
        slug: note.slug || null,
      },
    })
    if (note.source_ref === 'birth') {
      edges.push({ id: `self-birth-note:${note.id}`, type: 'mentions', source: 'self', target: `note:${note.id}`, data: {} })
    } else if (note.source_ref && db.details[note.source_ref]) {
      edges.push({ id: `note-case:${note.id}`, type: 'mentions', source: `note:${note.id}`, target: `case:${note.source_ref}`, data: {} })
    }
    if (note.person_id && personIds.has(note.person_id)) {
      edges.push({ id: `note-person:${note.id}`, type: 'mentions', source: `note:${note.id}`, target: `person:${note.person_id}`, data: {} })
    }
  }
  for (const fact of db.facts) {
    nodes.push({ id: `fact:${fact.id}`, type: 'fact', label: fact.content || fact.category, data: { fact_id: fact.id, fact_status: fact.status, category: fact.category } })
    if (fact.person_id && personIds.has(fact.person_id)) edges.push({ id: `person-fact:${fact.id}`, type: 'has_fact', source: `person:${fact.person_id}`, target: `fact:${fact.id}`, data: {} })
    else edges.push({ id: `self-fact:${fact.id}`, type: 'has_fact', source: 'self', target: `fact:${fact.id}`, data: {} })
    if (fact.source_ref && db.details[fact.source_ref]) edges.push({ id: `case-fact:${fact.id}`, type: 'supports', source: `case:${fact.source_ref}`, target: `fact:${fact.id}`, data: {} })
  }
  for (const conversation of db.conversations) {
    nodes.push({ id: `case:${conversation.id}`, type: 'case', label: conversation.title || '未题之卷', data: { conversation_id: conversation.id, verify: conversation.verify } })
  }
  db.graph = { nodes, edges, stats: { nodes: nodes.length, edges: edges.length, pending_notes: db.notes.filter((note) => note.status === 'pending').length } }
}

function makeVisual(kind = 'liuyao') {
  const huangli = kind === 'huangli'
  return {
    layout_type: huangli ? 'huangli_almanac' : 'liuyao_transition',
    title: huangli ? '今日黄历' : '六爻卦盘',
    summary: {
      name: huangli ? '今日气机' : '风雷益',
      sub: huangli ? '成日 · 立秋' : '初九动',
      verdict: huangli ? '宜整理、会友与稳步推进' : '利有攸往，守正而行',
      tags: huangli ? ['宜稳', '宜会友', '忌冒进'] : ['可进', '先试'],
      yao: huangli ? null : [true, false, false, false, true, true],
      moving: huangli ? [] : [1],
      seal: huangli ? '历' : '卦',
      art: huangli ? '/dao-flat/scene-huangli.webp' : '/dao-flat/scene-liuyao.webp',
    },
    semantic_graph: {
      nodes: [
        { id: 'root', kind: huangli ? 'day' : 'hexagram', label: huangli ? '庚寅成日' : '风雷益', detail: 'Mock Agent 已形成的确定性展示节点。' },
        { id: 'advice', kind: 'insight', label: '先做可逆的小步', detail: '留下观察与复盘空间。' },
      ],
      edges: [{ source: 'root', target: 'advice', relation: '提示' }],
    },
    details: huangli
      ? [{ label: '日干支', value: '庚寅' }, { label: '建除', value: '成' }, { label: '节气', value: '立秋' }]
      : [{ label: '本卦', value: '风雷益' }, { label: '动爻', value: '初九' }, { label: '取用', value: '先试后定' }],
    insight_layers: [],
  }
}

function sseBlock(type, seq, data) {
  return `id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify(data || {})}\n\n`
}

function sseResponse(events, signal) {
  const encoder = new TextEncoder()
  let timer = 0
  let cancelled = false
  return new Response(new ReadableStream({
    start(controller) {
      let index = 0
      const finishWithAbort = () => {
        if (cancelled) return
        cancelled = true
        window.clearTimeout(timer)
        try { controller.error(new DOMException('Aborted', 'AbortError')) } catch { /* body 已关闭 */ }
      }
      signal?.addEventListener('abort', finishWithAbort, { once: true })
      const pump = () => {
        if (cancelled) return
        if (signal?.aborted) { finishWithAbort(); return }
        if (index >= events.length) {
          cancelled = true
          controller.close()
          return
        }
        const event = events[index]
        index += 1
        controller.enqueue(encoder.encode(sseBlock(event.type, event.seq, event.data)))
        timer = window.setTimeout(pump, index === 1 ? 24 : 42)
      }
      pump()
    },
    cancel() { cancelled = true; window.clearTimeout(timer) },
  }), {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      'x-8tri-mock': '1',
    },
  })
}

function createConversationDetail(db, id) {
  const row = { id, title: null, preview: '', verify: 'pending', updated_at: nowIso(), reader_summary: {} }
  const detail = { ...row, created_at: nowIso(), turn_status: 'idle', messages: [], events: [] }
  db.details[id] = detail
  db.conversations.unshift(row)
  return detail
}

function conversationDetail(db, id) {
  return db.details[id] || null
}

function updateConversationRow(db, detail, preview) {
  const row = db.conversations.find((item) => item.id === detail.id)
  if (row) Object.assign(row, {
    title: detail.title,
    preview,
    verify: detail.verify,
    reader_summary: detail.reader_summary,
    updated_at: detail.updated_at,
  })
}

/** 镜像 backend 的 sync_case_note：把这一卷的 reader_summary 投影/刷新成 kind=case 笔记。 */
function syncCaseNote(db, conv) {
  const summary = conv.reader_summary || {}
  if (Object.keys(summary).length === 0) return null
  let note = db.notes.find((item) => item.kind === 'case' && item.source_ref === conv.id)
  if (note?.status === 'rejected') return note
  const at = nowIso()
  if (!note) {
    note = caseNoteFor(conv, ++db.counters.note)
    db.notes.unshift(note)
    return note
  }
  note.title = summary.question || conv.title || note.title
  note.body_md = renderCaseMarkdown(summary)
  note.verify = null
  note.updated_at = at
  note.last_seen_at = at
  return note
}

function saveTurn(db, id, body, events, { answer = '', pendingAsk = null } = {}) {
  const detail = conversationDetail(db, id)
  if (!detail) return
  const baseMessage = detail.messages.reduce((max, item) => Math.max(max, item.seq || 0), 0)
  const baseTime = Date.now()
  const rawText = String(body.text || '').trim()
  const view = body.client_view && typeof body.client_view === 'object' ? clone(body.client_view) : null
  const safeResult = body.ask_id ? clone(body.ask_result || {}) : null
  const content = body.ask_id
    ? `${rawText}\n【缘主已完成】${JSON.stringify(safeResult)}`
    : rawText
  const userMeta = {
    ...(body.ask_id ? { ask_id: body.ask_id } : {}),
    ...(view ? { client_view: view } : {}),
  }
  detail.messages.push({
    seq: baseMessage + 1,
    role: 'user',
    content,
    meta: userMeta,
    created_at: new Date(baseTime).toISOString(),
  })
  detail.events.push(...events.map((event, index) => ({
    seq: event.seq,
    event: event.type,
    data: event.data,
    created_at: new Date(baseTime + (index + 1) * 12).toISOString(),
  })))
  if (pendingAsk) {
    detail.messages.push({
      seq: baseMessage + 2,
      role: 'assistant',
      content: '',
      meta: { pending_ask: clone(pendingAsk) },
      created_at: new Date(baseTime + (events.length + 1) * 12).toISOString(),
    })
  } else if (answer) {
    detail.messages.push({
      seq: baseMessage + 2,
      role: 'assistant',
      content: answer,
      meta: { turn: 'agentic' },
      created_at: new Date(baseTime + (events.length + 1) * 12).toISOString(),
    })
  }
  const preview = String(view?.text || view?.receipt?.title || rawText || '已完成方才的仪式').slice(0, 48)
  detail.title ||= preview.slice(0, 24) || '未题之卷'
  detail.preview = preview
  detail.updated_at = new Date(baseTime + (events.length + 2) * 12).toISOString()
  updateConversationRow(db, detail, preview)
}

/** 与前端 thread.ritualPayload / 铜钱组件同形：index + value(0阴|1阳) + moving。 */
const MOCK_LIUYAO_LINES = [
  { index: 1, value: 1, moving: false },
  { index: 2, value: 0, moving: true },
  { index: 3, value: 0, moving: false },
  { index: 4, value: 0, moving: false },
  { index: 5, value: 1, moving: false },
  { index: 6, value: 1, moving: false },
]

function makePendingAsk(kind) {
  const askId = `mock-ask-${Date.now()}`
  if (kind === 'meihua_numbers') {
    return {
      ask_id: askId,
      kind,
      prompt: '请凭直觉报出三个 1 到 999 之间的数字。',
      agent_state: { artifacts: [] },
      policy: {},
    }
  }
  if (kind === 'birth_form') {
    return {
      ask_id: askId,
      kind,
      prompt: '請填寫出生年月日時，以便為你排盤。',
      method: 'bazi',
      agent_state: { artifacts: [] },
      policy: { sensitive: true, requiresConsent: true },
    }
  }
  if (kind === 'fengshui_form') {
    return {
      ask_id: askId,
      kind,
      prompt: '请说明宅之坐向，并确认是否同意使用生辰资料。',
      method: 'fengshui',
      agent_state: { artifacts: [] },
      policy: { sensitive: true, requiresConsent: true },
    }
  }
  if (kind === 'qian_tube') {
    return {
      ask_id: askId,
      kind,
      prompt: '请摇动签筒，待一签落下。',
      agent_state: { artifacts: [] },
      policy: {},
    }
  }
  // 默认六爻：必须带齐 6 爻，铜钱组件缺一爻都不摇
  return {
    ask_id: askId,
    kind: 'liuyao_shake',
    prompt: '請靜心搖動六次。手機握穩，心裡默念要問的事。',
    lines: clone(MOCK_LIUYAO_LINES),
    agent_state: { artifacts: [] },
    policy: {},
  }
}

/** 决定本轮要不要先挂起仪式。六爻在完整回答模式下也要先摇铜钱，不能直接跳到断语。 */
function resolveAskKind(question, mode, hasAskReply) {
  if (hasAskReply) return null
  const text = String(question || '')
  if (/梅花|报数|三个数|三数/.test(text)) return 'meihua_numbers'
  if (/八字|生辰|紫微/.test(text)) return 'birth_form'
  if (/风水|宅相|坐向|方位/.test(text)) return 'fengshui_form'
  if (/求签|签筒/.test(text)) return 'qian_tube'
  if (/六爻|铜钱|摇卦|起一卦|起卦/.test(text)) return 'liuyao_shake'
  // 「结构化追问」模式：没点名术数时默认走六爻铜钱，便于本地验摇卦 UI
  if (mode === 'ask') return 'liuyao_shake'
  return null
}

function streamFor(db, id, body, mode, signal) {
  if (mode === 'quota') return json({ detail: '今天的問卦次數已用完，明日會自動恢復。' }, 429)
  if (mode === 'conflict') return json({ detail: '上一回合仍在进行，请稍后再问。' }, 409)
  const detail = conversationDetail(db, id)
  if (!detail) return json({ detail: '這筆問卦記錄不存在或已被刪除。' }, 404)
  const pending = db.pendingAsks[id]
  if (body.ask_id && (!pending || pending.ask_id !== body.ask_id)) {
    return json({ detail: '這一步與剛才的操作不一致，請重新開始。' }, 409)
  }
  if (body.ask_id) delete db.pendingAsks[id]
  const start = detail.events.reduce((max, item) => Math.max(max, item.seq || 0), 0)
  const question = String(body.text || '').trim() || '已完成方才的仪式'
  const events = [{ type: 'start', seq: 0, data: { start_seq: start } }]
  let seq = start
  const add = (type, data) => events.push({ type, seq: ++seq, data })
  add('thinking', {})
  add('trace', { tool: 'mock_skill', phase: 'running', label: '正在读取 Dev Mock 口径' })
  if (mode === 'error') {
    add('error', { message: 'Dev Mock：模拟 Agent 流式失败。' })
    saveTurn(db, id, body, events.filter((event) => event.type !== 'start'))
    return sseResponse(events, signal)
  }
  const askKind = (mode === 'ask' || mode === 'answer')
    ? resolveAskKind(question, mode, Boolean(body.ask_id))
    : null
  if (askKind) {
    const ask = makePendingAsk(askKind)
    db.pendingAsks[id] = ask
    add('ask', ask)
    add('done', { awaiting: 'ask' })
    saveTurn(db, id, body, events.filter((event) => event.type !== 'start'), { pendingAsk: ask })
    return sseResponse(events, signal)
  }
  const isDaily = /今日|黄历|宜忌/.test(question)
  const visual = makeVisual(isDaily ? 'huangli' : 'liuyao')
  const answer = isDaily
    ? '今日气机宜先整后进。适合整理计划、会友沟通与完成已有承诺；不宜在信息不足时仓促定约。把今天当作校准方向的一日，比追求一次定局更合时。'
    : '此象重在“益”而不在冒进。先完成一项可逆的小步，让真实反馈替你筛掉猜测；若对方回应清楚，再逐层加码，若回应含混，便先守住边界。'
  add('card', { card_type: 'chart', payload: visual })
  add('say', { text: answer.slice(0, Math.ceil(answer.length / 2)), sep: false })
  add('say', { text: answer.slice(Math.ceil(answer.length / 2)), sep: false })
  add('meta', { merit: { gained: 10, dao_merit: db.cultivation.dao_merit, realm_name: db.cultivation.realm_name } })
  add('done', {})
  saveTurn(db, id, body, events.filter((event) => event.type !== 'start'), { answer })
  return sseResponse(events, signal)
}

function adminOverview() {
  return {
    stats: { users: 128, admins: 2, castings: 476, today_castings: 18, readings: 452, agent_runs: 389, kb_chunks: 824 },
    quality: { consistent: 431, inconsistent: 7, stub: 14, consistency_rate: 0.984 },
    systems: { liuyao: 182, meihua: 96, bazi: 74, ziwei: 38, huangli: 52, fengshui: 21, qiufu: 13 },
    agent_phases: { casting: 2, ready: 5, reading: 3, completed: 221, followup: 18 },
    agent_run_statuses: { awaiting_input: 4, ready: 2, running: 3, completed: 373, cancelled: 4, failed: 3 },
    services: {
      deterministic_engine: { ready: true, engines: ['liuyao', 'meihua', 'bazi', 'ziwei', 'huangli', 'fengshui', 'qiufu', 'qimen', 'liuren'] },
      agent: { ready: true, model: 'qwen3.7-flash' },
      // 与后端迁移期兼容字段一致：视觉状态来自同一个多模态 Qwen provider。
      vision: { ready: true, model: 'qwen3.7-flash' },
      embeddings: { ready: true, model: 'mock-embedding-v3' },
    },
  }
}

function adminDashboardResponse(url, db) {
  const start = url.searchParams.get('start') || undefined
  const end = url.searchParams.get('end') || undefined
  const granularity = url.searchParams.get('granularity') || 'day'
  const parseDay = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null
    const date = new Date(`${value}T00:00:00.000Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null
  }
  if (!['day', 'week', 'month'].includes(granularity)) {
    return json({ detail: 'granularity 只支持 day、week 或 month' }, 422)
  }
  const startDate = start ? parseDay(start) : null
  const endDate = end ? parseDay(end) : null
  if ((start && !startDate) || (end && !endDate)) {
    return json({ detail: 'start 和 end 须为有效的 YYYY-MM-DD 日期' }, 422)
  }
  const resolvedEnd = endDate || parseDay(dateKey())
  const resolvedStart = startDate || new Date(resolvedEnd.getTime() - 29 * 86400000)
  const days = Math.floor((resolvedEnd.getTime() - resolvedStart.getTime()) / 86400000) + 1
  if (days < 1) return json({ detail: '开始日期不能晚于结束日期' }, 422)
  if (days > 366) return json({ detail: '一次最多查看 366 天' }, 422)
  const dashboard = adminDashboardFixture({ start, end, granularity })
  const harness = db.adminConfigs.harness
  const embeddings = db.adminConfigs.embeddings
  const wechat = db.adminConfigs.wechat
  const sms = db.adminConfigs.sms
  const agentReady = Boolean(harness.enabled && harness.active)
  const embeddingsReady = Boolean(embeddings.enabled && embeddings.base_url && embeddings.model)
  dashboard.health.services.agent = { ready: agentReady, model: harness.model || '' }
  dashboard.health.services.embeddings = { ready: embeddingsReady, model: embeddings.model || '' }
  dashboard.config_status = {
    agent: { configured: Boolean(harness.enabled), active: Boolean(harness.active), model: harness.model || '' },
    embeddings: { configured: embeddingsReady, model: embeddings.model || '' },
    wechat: { configured: Boolean(wechat.enabled), enabled: Boolean(wechat.enabled) },
    sms: {
      configured: Boolean(sms.enabled),
      enabled: Boolean(sms.enabled),
      provider: sms.provider || 'aliyun',
      skip_verify: Boolean(sms.skip_verify),
    },
  }
  return json(dashboard)
}

async function dispatch(runtime, url, method, input, init) {
  const db = runtime.db
  const path = url.pathname
  const body = await requestBody(input, init)

  if (path === '/api/auth/refresh' && method === 'POST') return json({ access_token: jwtFor(db.user), token_type: 'bearer' })
  if (path === '/api/auth/guest' && method === 'POST') {
    db.user = scenarioUser('guest')
    return json({ access_token: jwtFor(db.user), token_type: 'bearer' })
  }
  if (path === '/api/auth/migrate-guest' && method === 'POST') return json({ migrated: true, summary: { conversations: db.conversations.length } })
  // 公开的邮箱口令注册/登录已从后端删除（管理员另有其门），mock 也跟着不认。
  if (['/api/auth/login', '/api/auth/register'].includes(path) && method === 'POST') {
    return json({ detail: 'Not Found' }, 404)
  }
  if (['/api/auth/sms/login', '/api/auth/passkey/login/verify'].includes(path) && method === 'POST') {
    db.user = { ...scenarioUser('member'), email: 'yuan@example.com' }
    return json({ access_token: jwtFor(db.user), token_type: 'bearer', migrated: true, migration_summary: { message: 'Mock 已合并本机卦历。' } })
  }
  // ── 后台那扇门（与缘主登录互不通用）────────────────────────
  if (path === '/api/admin/login' && method === 'POST') {
    // mock 里口令随便填，但账号仍要像个管理员——好让「拿缘主身份进后台」
    // 这条路在开发时也是走不通的，与线上行为一致。
    db.admin = { ...scenarioUser('admin'), email: String(body.username || 'admin') }
    return json({ access_token: jwtFor(db.admin), token_type: 'bearer' })
  }
  if (path === '/api/admin/refresh' && method === 'POST') {
    if (!db.admin) return json({ detail: '后台登录已过期，请重新登录' }, 401)
    return json({ access_token: jwtFor(db.admin), token_type: 'bearer' })
  }
  if (path === '/api/admin/logout' && method === 'POST') { db.admin = null; return noContent() }
  if (path === '/api/admin/me' && method === 'GET') {
    if (!db.admin) return json({ detail: '请从后台登录入口进入' }, 403)
    return json({ id: db.admin.id, username: db.admin.email, role: 'admin' })
  }
  if (path === '/api/auth/logout' && method === 'POST') { db.user = scenarioUser('guest'); return noContent() }
  if (path === '/api/auth/methods' && method === 'GET') return json({ phone: true, wechat: true, passkey: false, password: true, sms_provider: 'mock' })
  if (path === '/api/auth/sms/send' && method === 'POST') return json({ ok: true, expires_in: 300, dev_code: '123456' })
  if (/^\/api\/auth\/passkey\/(login|register)\/options$/.test(path) && method === 'POST') return json({
    token: 'mock-passkey-token',
    options: {
      challenge: 'bW9jay1jaGFsbGVuZ2U',
      timeout: 60000,
      rpId: location.hostname,
      rp: { id: location.hostname, name: '数字算师 Dev Mock' },
      user: { id: 'bW9jay11c2VyLTQy', name: db.user.email, displayName: db.user.nickname || db.user.email },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      userVerification: 'preferred',
    },
  })
  if (path === '/api/auth/passkey/register/verify' && method === 'POST') {
    const identity = { provider: 'passkey', ident: 'mock-passkey-81', label: body.nickname || 'Mock Touch ID', bound_at: nowIso(), is_last: false, removable: true }
    if (!db.identities.some((item) => item.provider === 'passkey')) db.identities.push(identity)
    db.user.login_methods = [...new Set([...(db.user.login_methods || []), 'passkey'])]
    return json({ ok: true, id: 81, nickname: identity.label })
  }
  if (path === '/api/users/me' && method === 'GET') return json(publicUser(db.user))
  if (path === '/api/users/me' && method === 'DELETE') {
    db.user = scenarioUser('guest')
    db.conversations = []
    db.details = {}
    db.facts = []
    db.relationships = []
    db.births = []
    db.notes = []
    db.favorites = []
    return noContent()
  }

  if (path === '/api/activity' && method === 'GET') return json({ items: [{ action: '剛才有人起了一卦六爻', ago: '片刻前' }, { action: '有人點亮了「益」卦', ago: '一刻前' }, { action: '有人完成了今日簽到', ago: '半個時辰前' }, { action: '有人回看了一筆問卦記錄', ago: '一時前' }], window_hours: 24 })
  if (path === '/api/entitlement/me' && method === 'GET') return json({ tier: 'member', turns_left: 8, deep_readings_enabled: true, vision_left: 3 })

  // 图鉴内容的事实源是 codex_entries；Mock 下没有库，给一册最小可用数据，
  // 好让开发态的书架/条目卡有东西可渲染（真实内容以库为准）。
  if (path.startsWith('/api/codex/') && method === 'GET') {
    return json({
      entries: [{
        key: '乾',
        title: '乾 · Mock',
        summary: 'Dev Mock 图鉴条目',
        body: '真实内容来自 codex_entries 表。',
        source: 'Dev Mock',
        data: { lower: '乾', upper: '乾', guaci: '元亨利贞。' },
      }],
    })
  }
  if (path === '/api/v2/vision/capabilities' && method === 'GET') return json({ enabled: true, consent_version: 'vision-sensitive-image-v2', vision_max_pixels: 2621440, vision_high_resolution: false, max_upload_bytes: 6291456, supported_image_mimes: ['image/jpeg', 'image/png', 'image/webp'], ui_capabilities: [
    { purpose: 'palm', label: '看手相', title: '掌纹观察', description: '上传完整手掌照片，Mock 会返回中性观察。', placeholder: '想重点看什么？', capture: 'user' },
    { purpose: 'face', label: '看面相', title: '面部三停观察', description: '上传正面照片，Mock 不做身份识别。', placeholder: '想重点看什么？', capture: 'user' },
    { purpose: 'fengshui', label: '看风水', title: '空间气机观察', description: '上传房间或户型照片。', placeholder: '请补充方位。', capture: 'environment' },
  ] })
  // 图观留下的相片：Dev Mock 下给两条假数据，好让账号页那一栏有东西可看。
  // 真实链路是「字节在 MinIO，索引在 stored_objects」，这里只演界面。
  if (path === '/api/v2/vision/photos' && method === 'GET') {
    if (!db.visionPhotos) {
      const day = 86400000
      db.visionPhotos = [
        { id: 9001, size_bytes: 48213, created_at: new Date(Date.now() - 2 * day).toISOString(), expires_at: new Date(Date.now() + 28 * day).toISOString() },
        { id: 9002, size_bytes: 61180, created_at: new Date(Date.now() - 26 * day).toISOString(), expires_at: new Date(Date.now() + 4 * day).toISOString() },
      ]
    }
    return json({ retention_days: 30, photos: db.visionPhotos })
  }
  if (/^\/api\/v2\/vision\/photos\/\d+\/content$/.test(path) && method === 'GET') {
    // 生产链路由 backend 鉴权后流字节。Mock 同样回媒体 body，不伪造对象存储直链。
    return new Response(
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="100%" height="100%" fill="#17140f"/><text x="50%" y="50%" fill="#d5b06a" text-anchor="middle" font-size="28">Dev Mock 图观</text></svg>',
      {
        headers: {
          'content-type': 'image/svg+xml; charset=utf-8',
          'cache-control': 'private, no-store, max-age=0',
          'content-disposition': 'inline; filename="vision-photo-mock.svg"',
          'x-8tri-mock': '1',
        },
      },
    )
  }
  if (/^\/api\/v2\/vision\/photos\/\d+$/.test(path) && method === 'DELETE') {
    const id = Number(path.split('/').pop())
    db.visionPhotos = (db.visionPhotos || []).filter((p) => p.id !== id)
    return noContent()
  }
  if (path === '/api/v2/vision/analyze' && method === 'POST') {
    if (body.consent !== 'true' || body.consent_version !== 'vision-sensitive-image-v2') {
      return json({ detail: '请先明确同意当前版本的图片处理说明。' }, 422)
    }
    return json({ purpose: String(body.purpose || 'palm'), stub: false, analysis: { observations: ['画面清晰', '主要区域可辨'], confidence: 0.88 }, handoff: '请结合这次 Mock 图像观察继续参详，重点说明可行动的建议。', record: { summary: 'Mock 最小化视觉观察记录' }, presentation: { title: 'Mock 图像观察', cover: '/dao-flat/scene-xiangshu.webp', details: [{ label: '清晰度', value: '良好' }, { label: '整体倾向', value: '线条舒展，节律均衡' }, { label: '提醒', value: '仅作传统文化观察' }], receipt: { title: '图像观察已呈', chips: ['留 30 天', 'Mock 结果'], note: '可继续向道长追问。' } }, data_handling: { raw_image_stored: false, analysis_stored: true, notice: 'Dev Mock 未上传图片；仅在内存中生成演示结果。' } })
  }

  if (path === '/api/huangli/today' && method === 'GET') return json(mockHuangli())
  if (path === '/api/huangli' && method === 'GET') return json(mockHuangli(url.searchParams.get('date') || dateKey()))
  if (path === '/api/huangli/month' && method === 'GET') return json(monthFixture(Number(url.searchParams.get('year')), Number(url.searchParams.get('month'))))
  if (path === '/api/huangli/birth' && method === 'GET') {
    const date = url.searchParams.get('date') || dateKey()
    const time = url.searchParams.get('time') || ''
    const [y, m, d] = date.split('-').map(Number)
    const [hour = 12, minute = 0] = time ? time.split(':').map(Number) : [12, 0]
    const shichenIndex = Math.floor((((Number.isFinite(hour) ? hour : 12) + 1) % 24) / 2)
    const shichenNames = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']
    const hourPillars = ['甲子', '乙丑', '丙寅', '丁卯', '戊辰', '己巳', '庚午', '辛未', '壬申', '癸酉', '甲戌', '乙亥']
    const hourPillar = time ? hourPillars[shichenIndex] : '——'
    const solarText = time
      ? `${y}年${m}月${d}日 ${shichenNames[shichenIndex]}时（${time}）`
      : `${y}年${m}月${d}日`
    return json({
      engineVersion: 'birth-convert@mock',
      method: '生辰·公历转农历与四柱',
      solar: { year: y, month: m, day: d, hour: time ? hour : null, minute: time ? minute : null, text: solarText },
      lunar: { year: y, month: m, day: d, isLeap: false, text: `${y}年${m}月（农）初八` },
      dayGanzhi: '甲子',
      dayMaster: '甲',
      pillars: [
        { name: '年柱', ganzhi: '甲子' },
        { name: '月柱', ganzhi: '丙寅' },
        { name: '日柱', ganzhi: '戊午' },
        { name: '时柱', ganzhi: hourPillar },
      ],
      pillarsText: time
        ? `甲子 丙寅 戊午 ${hourPillar}`
        : '甲子 丙寅 戊午',
    })
  }

  if (path === '/api/cultivation/me' && method === 'GET') return json(cultivationSummary(db))
  if (path === '/api/cultivation/signin' && method === 'POST') {
    const already = db.cultivation.signed_today
    if (!already) {
      db.cultivation.dao_merit += 5
      db.cultivation.today_earned += 5
      db.cultivation.streak_days += 1
      db.cultivation.signed_today = true
      addBookEntry(db, 'jianchu', '成', '时令')
    }
    return json({ ...cultivationSummary(db), reward: already ? null : { gained: 5, dex_unlocked: ['成'], jianchu: '成' } })
  }
  if (path === '/api/cultivation/dex' && method === 'GET') return json({ books: clone(db.books) })
  if (path === '/api/cultivation/stats' && method === 'GET') return json({ top_gua: [{ key: '益', count: 6 }, { key: '乾', count: 4 }, { key: '谦', count: 3 }], wuxing: { 木: 8, 火: 3, 土: 5, 金: 4, 水: 2 }, total_casts: 22 })
  if (path === '/api/cultivation/dex/study' && method === 'POST') {
    const result = addBookEntry(db, String(body.codex || ''), String(body.key || ''), '研习')
    if (!result.book) return json({ detail: 'Mock 图鉴册不存在' }, 404)
    if (!result.already) db.cultivation.dao_merit = Math.max(0, db.cultivation.dao_merit - 10)
    return json({ codex: body.codex, key: body.key, already: result.already, cost: result.already ? 0 : 10, dao_merit: db.cultivation.dao_merit, realm: db.cultivation.realm, realm_name: db.cultivation.realm_name, lit: result.book.lit })
  }
  if (path === '/api/cultivation/dex/jieqi/checkin' && method === 'POST') {
    const signed = db.cultivation.signed_today
    if (!signed) {
      db.cultivation.dao_merit += 5
      db.cultivation.today_earned += 5
      db.cultivation.signed_today = true
      db.cultivation.streak_days += 1
      addBookEntry(db, 'jianchu', '成', '时令')
    }
    const result = addBookEntry(db, 'jieqi', '立秋', '时令')
    const gained = (signed ? 0 : 5) + (result.already ? 0 : 20)
    if (!result.already) {
      db.cultivation.dao_merit += 20
      db.cultivation.today_earned += 20
    }
    return json({ ...cultivationSummary(db), jieqi: { term: '立秋', newly: !result.already, gained } })
  }
  if (path === '/api/cultivation/yulu' && method === 'POST') {
    const text = String(body.text || '').trim()
    const book = db.books.find((item) => item.codex === 'yulu')
    const existing = book?.entries.find((item) => item.text === text)
    if (existing) return json({ key: existing.key, already: true }, 201)
    const key = `mock-${Date.now().toString(36)}`
    addBookEntry(db, 'yulu', key, '遇见', { text, conversation_id: body.conversation_id || null })
    return json({ key, already: false }, 201)
  }

  if (path === '/api/me/profile') {
    if (method === 'GET') return json(clone(db.profile))
    if (method === 'PATCH') { Object.assign(db.profile, body, { updated_at: nowIso() }); return json(clone(db.profile)) }
  }
  if (path === '/api/me/memory/summary') {
    if (method === 'GET') return json(clone(db.memorySummary))
    if (method === 'PUT') { Object.assign(db.memorySummary, { summary: body.summary || '', status: body.confirmed ? 'confirmed' : 'draft', confirmed_at: body.confirmed ? nowIso() : null, updated_at: nowIso() }); return json(clone(db.memorySummary)) }
    if (method === 'DELETE') { Object.assign(db.memorySummary, { summary: null, status: 'draft', confirmed_at: null }); return noContent() }
  }
  if (path === '/api/me/memory/consent') {
    if (method === 'GET') return json(clone(db.memoryConsent))
    if (method === 'PUT') { db.memoryConsent = { enabled: Boolean(body.enabled), granted_at: body.enabled ? nowIso() : db.memoryConsent.granted_at, revoked_at: body.enabled ? null : nowIso() }; return json(clone(db.memoryConsent)) }
  }
  if (path === '/api/me/memory/pending-supersedes' && method === 'GET') return json([])
  if (path === '/api/me/memory/export' && method === 'GET') return json({ exported_at: nowIso(), profile: db.profile, memory: db.memorySummary, facts: db.facts, relationships: db.relationships, notes: db.notes })
  if (path === '/api/me/memory/all' && method === 'DELETE') { db.facts = []; db.relationships = []; db.notes = []; db.memorySummary = { summary: null, status: 'draft', confirmed_at: null, updated_at: nowIso(), confirmed_fact_count: 0, case_summary_count: 0, facts_by_category: {}, recent_cases: [] }; db.graph = { nodes: [{ id: 'self', type: 'self', label: '我', data: {} }], edges: [], stats: { nodes: 1, edges: 0 } }; return noContent() }
  if (path === '/api/me/memory/graph' && method === 'GET') return json(clone(db.graph))

  if (path === '/api/me/memory/facts') {
    if (method === 'GET') return json(clone(db.facts))
    if (method === 'POST') { const row = { id: ++db.counters.fact, person_id: body.person_id || null, category: body.category || '未分类', content: body.content || '', source_type: 'user', source_ref: null, status: 'confirmed', importance: Number(body.importance || 3), correction_count: 0, quote: null, authority: 100, valid_to: null, confirmed_at: nowIso(), created_at: nowIso(), updated_at: nowIso() }; db.facts.unshift(row); return json(clone(row), 201) }
  }
  const factAction = path.match(/^\/api\/me\/memory\/facts\/(\d+)(?:\/(confirm|accept-supersede|reject-supersede))?$/)
  if (factAction) {
    const id = Number(factAction[1]); const action = factAction[2]; const row = db.facts.find((item) => item.id === id)
    if (!row) return json({ detail: 'Mock 记忆不存在' }, 404)
    if (method === 'DELETE') { db.facts = db.facts.filter((item) => item.id !== id); return noContent() }
    if (method === 'PATCH') Object.assign(row, body, { correction_count: (row.correction_count || 0) + 1, authority: 100, updated_at: nowIso() })
    if (method === 'POST' && action) Object.assign(row, { status: action === 'reject-supersede' ? 'rejected' : 'confirmed', confirmed_at: nowIso(), updated_at: nowIso() })
    return json(clone(row))
  }

  if (path === '/api/me/relationships') {
    if (method === 'GET') return json(clone(db.relationships))
    if (method === 'POST') { const personId = ++db.counters.relationship; const row = { id: personId, person: { id: personId, display_name: body.display_name, alias: body.alias || null, notes: body.person_notes || null }, relation_type: body.relation_type, status: 'active', closeness: Number(body.closeness || 3), notes: body.notes || null, created_at: nowIso(), updated_at: nowIso() }; db.relationships.unshift(row); return json(clone(row), 201) }
  }
  const relationshipId = routeId(path, /^\/api\/me\/relationships\/(\d+)$/)
  if (relationshipId) {
    const row = db.relationships.find((item) => item.id === Number(relationshipId))
    if (!row) return json({ detail: 'Mock 关系不存在' }, 404)
    if (method === 'DELETE') { db.relationships = db.relationships.filter((item) => item !== row); return noContent() }
    if (method === 'PATCH') { if (body.display_name) row.person.display_name = body.display_name; Object.assign(row, { relation_type: body.relation_type ?? row.relation_type, status: body.status ?? row.status, closeness: body.closeness ?? row.closeness, notes: body.notes ?? row.notes, updated_at: nowIso() }); return json(clone(row)) }
  }

  if (path === '/api/me/birth-profiles') {
    if (method === 'GET') return json(clone(db.births))
    if (method === 'POST') {
      const dossier = body.dossier && typeof body.dossier === 'object' ? body.dossier : null
      const row = {
        id: ++db.counters.birth,
        label: body.label,
        is_self: body.is_self !== false,
        source_type: 'user',
        fields_present: [
          'birth_date',
          ...(body.hour === null || body.hour === undefined ? [] : ['birth_time']),
          ...(body.place ? ['birth_place'] : []),
          ...(body.gender ? ['gender'] : []),
        ],
        encryption_version: 'aes-gcm-v1',
        notes: body.notes || dossier?.notes || '',
        dossier,
        consented_at: nowIso(),
        created_at: nowIso(),
        updated_at: nowIso(),
      }
      db.births.push(row)
      return json(clone(row), 201)
    }
  }
  const birthId = routeId(path, /^\/api\/me\/birth-profiles\/(\d+)$/)
  if (birthId) {
    const row = db.births.find((item) => item.id === Number(birthId))
    if (!row) return json({ detail: 'Mock 生辰档不存在' }, 404)
    if (method === 'DELETE') { db.births = db.births.filter((item) => item !== row); return noContent() }
    if (method === 'PATCH') { Object.assign(row, body, { updated_at: nowIso() }); return json(clone(row)) }
  }

  if (path === '/api/me/favorites') {
    if (method === 'GET') return json(clone(db.favorites))
    if (method === 'POST') { const row = { id: ++db.counters.favorite, target_type: body.target_type, target_key: body.target_key, title: body.title || body.target_key, meta: body.meta || {}, created_at: nowIso() }; db.favorites.push(row); return json(clone(row), 201) }
  }
  const favoriteId = routeId(path, /^\/api\/me\/favorites\/(\d+)$/)
  if (favoriteId && method === 'DELETE') { db.favorites = db.favorites.filter((item) => item.id !== Number(favoriteId)); return noContent() }

  if (path === '/api/me/graph' && method === 'GET') return json(clone(db.graph))
  if (path === '/api/me/notes') {
    if (method === 'GET') return json(clone(db.notes))
    if (method === 'POST') {
      if (body.kind === 'case') return json({ detail: '问卦记录不可手建' }, 422)
      const row = {
        id: ++db.counters.note,
        title: body.title,
        slug: body.source_ref === 'birth' ? `birth-note-${db.counters.note}` : `mock-note-${db.counters.note}`,
        kind: body.kind,
        body_md: body.body_md || '',
        status: 'active',
        source_type: 'user',
        source_ref: body.source_ref || null,
        person_id: body.person_id || null,
        quote: null,
        importance: Number(body.importance || 3),
        mention_count: 0,
        verify: body.kind === 'prophecy' ? 'pending' : null,
        confirmed_at: nowIso(),
        last_seen_at: nowIso(),
        created_at: nowIso(),
        updated_at: nowIso(),
      }
      db.notes.unshift(row)
      syncGraph(db)
      return json(clone(row), 201)
    }
  }
  const noteAction = path.match(/^\/api\/me\/notes\/(\d+)(?:\/(confirm))?$/)
  if (noteAction) {
    const row = db.notes.find((item) => item.id === Number(noteAction[1]))
    if (!row) return json({ detail: '這條筆記不存在或已被刪除。' }, 404)
    if (row.kind === 'case' && (method === 'DELETE' || method === 'PATCH')) {
      return json({ detail: '問卦記錄不可直接編輯；請打開回放繼續提問，或刪除整筆記錄。' }, 403)
    }
    if (method === 'DELETE') { db.notes = db.notes.filter((item) => item !== row); return noContent() }
    if (method === 'PATCH') {
      if (body.verify != null) {
        if (row.kind !== 'prophecy') return json({ detail: '只有可核驗判斷可以更新核對狀態。' }, 422)
        row.verify = body.verify
        if (Object.keys(body).every((key) => key === 'verify')) {
          row.updated_at = nowIso()
          return json(clone(row))
        }
      }
      Object.assign(row, body, { updated_at: nowIso() })
      if (body.kind === 'prophecy' && row.verify == null) row.verify = 'pending'
      if (body.kind && body.kind !== 'prophecy') row.verify = null
    }
    if (method === 'POST') Object.assign(row, { status: 'active', confirmed_at: nowIso(), updated_at: nowIso() })
    return json(clone(row))
  }

  if (path === '/api/account/identities' && method === 'GET') return json(clone(db.identities))
  if (path === '/api/account/identities/phone/bind' && method === 'POST') { const label = String(body.phone || '13900000000').replace(/(\d{3})\d+(\d{4})/, '$1****$2'); db.identities = db.identities.filter((item) => item.provider !== 'phone'); db.identities.unshift({ provider: 'phone', ident: 'phone-hash-new', label, bound_at: nowIso(), is_last: false, removable: true }); db.user.phone_masked = label; db.user.login_methods = [...new Set([...(db.user.login_methods || []), 'phone'])]; return json(clone(db.identities)) }
  const identityMatch = path.match(/^\/api\/account\/identities\/([^/]+)\/([^/]+)$/)
  if (identityMatch && method === 'DELETE') { const provider = decodeURIComponent(identityMatch[1]); db.identities = db.identities.filter((item) => !(item.provider === provider && item.ident === decodeURIComponent(identityMatch[2]))); db.user.login_methods = (db.user.login_methods || []).filter((item) => item !== provider); if (provider === 'phone') db.user.phone_masked = null; return json(clone(db.identities)) }
  if (path === '/api/account/wechat/bind' && method === 'GET') return json({ url: `${location.origin}/account?bind=ok` })
  if (path === '/api/account/sessions' && method === 'GET') return json(clone(db.sessions))
  if (path === '/api/account/sessions' && method === 'DELETE') { db.sessions = db.sessions.filter((item) => item.is_current); return json({ revoked: 1, self_revoked: false, sessions: clone(db.sessions) }) }
  const accountSessionId = routeId(path, /^\/api\/account\/sessions\/(\d+)$/)
  if (accountSessionId && method === 'DELETE') { const target = db.sessions.find((item) => item.id === Number(accountSessionId)); if (!target) return json({ detail: 'Mock 设备会话不存在' }, 404); db.sessions = db.sessions.filter((item) => item !== target); if (target.is_current) db.user = scenarioUser('guest'); return json({ revoked: 1, self_revoked: Boolean(target.is_current), sessions: clone(db.sessions) }) }

  if (path === '/api/v2/agent/conversations' && method === 'GET') return json(clone(db.conversations))
  if (path === '/api/v2/agent/conversations' && method === 'POST') { const id = `mock-${++db.counters.conversation}`; createConversationDetail(db, id); return json({ conversation_id: id }, 201) }
  const messageId = routeId(path, /^\/api\/v2\/agent\/conversations\/([^/]+)\/messages$/)
  if (messageId && method === 'POST') return streamFor(db, messageId, body, runtime.streamMode || readDevConfig().streamMode, init?.signal || (input instanceof Request ? input.signal : undefined))
  const conversationId = routeId(path, /^\/api\/v2\/agent\/conversations\/([^/]+)$/)
  if (conversationId) {
    const detail = conversationDetail(db, conversationId)
  if (!detail) return json({ detail: '這筆問卦記錄不存在或已被刪除。' }, 404)
    if (method === 'GET') { const after = Number(url.searchParams.get('after') || 0); return json({ ...clone(detail), events: detail.events.filter((event) => (event.seq || 0) > after) }) }
    if (method === 'PATCH') {
      if (body.verify) detail.verify = body.verify
      if (body.reader_summary) { detail.reader_summary = body.reader_summary; detail.verify = body.reader_summary.verification || detail.verify }
      updateConversationRow(db, detail, detail.preview)
      syncCaseNote(db, detail)
      return json({ verify: detail.verify, reader_summary: clone(detail.reader_summary), merit: { gained: 20, dao_merit: db.cultivation.dao_merit } })
    }
    if (method === 'DELETE') {
      db.conversations = db.conversations.filter((item) => item.id !== conversationId)
      delete db.details[conversationId]
      delete db.pendingAsks[conversationId]
      // 案卷整卷删除时，一并清掉它在「记忆」里的 kind=case 镜像笔记（镜像 backend 的 delete_case_note）。
      db.notes = db.notes.filter((note) => !(note.kind === 'case' && note.source_ref === conversationId))
      return noContent()
    }
  }

  if (path === '/api/admin/harness/probe' && method === 'POST') {
    // Mock 里连接总是「配好的」，所以试连恒通；真实后端会去打千问。
    const harness = db.adminConfigs.harness
    return json(harness.enabled
      ? { ok: true, error: '', message: '', model: harness.model }
      : { ok: false, error: 'not_configured', message: '连接信息不完整或已停用，尚无可探测的配置。', model: harness.model })
  }
  if (path === '/api/admin/dashboard' && method === 'GET') return adminDashboardResponse(url, db)
  if (path === '/api/admin/overview' && method === 'GET') return json(adminOverview())
  const adminConfigMatch = path.match(/^\/api\/admin\/(harness|embeddings|wechat|sms)$/)
  if (adminConfigMatch && ['GET', 'PUT'].includes(method)) {
    const key = adminConfigMatch[1]
    const config = db.adminConfigs[key]
    if (method === 'PUT') {
      // 与 backend 的 HarnessConfigIn 同形：连接三项 + 紧急停用开关。
      // 其余一律丢弃——运行策略定死在 agent/src/agent/config/qwenPolicy.ts。
      const harnessFields = new Set(['base_url', 'model', 'api_key', 'active'])
      const secretKeys = ['api_key', 'app_secret', 'access_key_secret']
      Object.entries(body).forEach(([field, value]) => {
        if (key === 'harness' && !harnessFields.has(field)) return
        if (!secretKeys.includes(field)) config[field] = value
        else if (value) {
          const prefix = field === 'app_secret' ? 'wx' : (field === 'access_key_secret' ? 'ak' : 'sk')
          config[`${field}_set`] = true
          config[`${field}_masked`] = `${prefix}-***mock-updated`
          config[`${field}_broken`] = false
        }
      })
      if (key === 'harness') {
        config.enabled = !config.migration_required && Boolean(config.base_url && config.api_key_set)
      }
    }
    return json(clone(config))
  }
  if (path === '/api/admin/users' && method === 'GET') {
    const search = String(url.searchParams.get('search') || '').toLowerCase()
    const role = url.searchParams.get('role') || ''
    return json(clone(db.adminUsers.filter((user) => (!search || user.email.toLowerCase().includes(search)) && (!role || user.role === role))))
  }
  const adminUserId = routeId(path, /^\/api\/admin\/users\/(\d+)$/)
  if (adminUserId && method === 'PATCH') { const user = db.adminUsers.find((item) => item.id === Number(adminUserId)); if (!user) return json({ detail: 'Mock 用户不存在' }, 404); Object.assign(user, body); return json({ ok: true, user: clone(user) }) }
  const turnRows = [
    {
      run_id: 'turn-c01-completed',
      conversation_id: 'conversation-career',
      conversation_title: '事业方向怎么选',
      user: { id: 42, email: 'yuan@example.com' },
      question: '请结合我的情况，帮我判断接下来应该先留任还是尝试新的方向。',
      status: 'completed',
      attempts: 1,
      event_count: 5,
      is_stale: false,
      error: null,
      lease_until: null,
      created_at: new Date(Date.now() - 5400000).toISOString(),
      started_at: new Date(Date.now() - 5380000).toISOString(),
      updated_at: new Date(Date.now() - 5200000).toISOString(),
      completed_at: new Date(Date.now() - 5200000).toISOString(),
    },
    {
      run_id: 'turn-f02-failed',
      conversation_id: 'conversation-relationship',
      conversation_title: '近期关系如何推进',
      user: { id: 57, email: 'member57@example.com' },
      question: '这段关系最近反复卡住，我现在适合主动沟通吗？',
      status: 'failed',
      attempts: 3,
      event_count: 3,
      is_stale: false,
      error: '连续重试后仍未完成，最后一次模型请求超时。',
      lease_until: null,
      created_at: new Date(Date.now() - 86400000).toISOString(),
      started_at: new Date(Date.now() - 86360000).toISOString(),
      updated_at: new Date(Date.now() - 86180000).toISOString(),
      completed_at: new Date(Date.now() - 86180000).toISOString(),
    },
    {
      run_id: 'turn-r03-running',
      conversation_id: 'conversation-almanac',
      conversation_title: '本周行程安排',
      user: { id: 63, email: 'member63@example.com' },
      question: '请帮我看看本周哪一天适合签约。',
      status: 'running',
      attempts: 1,
      event_count: 2,
      is_stale: false,
      error: null,
      lease_until: new Date(Date.now() + 70000).toISOString(),
      created_at: new Date(Date.now() - 90000).toISOString(),
      started_at: new Date(Date.now() - 70000).toISOString(),
      updated_at: new Date(Date.now() - 12000).toISOString(),
      completed_at: null,
    },
  ]
  if (path === '/api/admin/agent-turns' && method === 'GET') {
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase()
    const status = url.searchParams.get('status') || ''
    const start = url.searchParams.get('start') || ''
    const end = url.searchParams.get('end') || ''
    const parseDate = (value) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
      const parsed = new Date(`${value}T00:00:00`)
      return Number.isNaN(parsed.getTime()) ? null : parsed
    }
    const startDate = start ? parseDate(start) : null
    const endDate = end ? parseDate(end) : null
    if ((start && !startDate) || (end && !endDate)) return json({ detail: '日期格式不正确' }, 422)
    if (startDate && endDate && startDate > endDate) return json({ detail: '开始日期不能晚于结束日期' }, 422)
    if (startDate && endDate && (endDate - startDate) / 86400000 + 1 > 366) return json({ detail: '一次最多查看 366 天' }, 422)
    const endExclusive = endDate ? new Date(endDate.getTime() + 86400000) : null
    return json(clone(turnRows.filter((row) => {
      const haystack = `${row.run_id} ${row.user.email} ${row.question} ${row.conversation_title} ${row.conversation_id}`.toLowerCase()
      const createdAt = new Date(row.created_at)
      return (!search || haystack.includes(search))
        && (!status || row.status === status)
        && (!startDate || createdAt >= startDate)
        && (!endExclusive || createdAt < endExclusive)
    })))
  }
  const turnId = routeId(path, /^\/api\/admin\/agent-turns\/([^/]+)$/)
  if (turnId && method === 'GET') {
    const row = turnRows.find((item) => item.run_id === turnId)
    if (!row) return json({ detail: 'Agent 运行不存在' }, 404)
    const started = new Date(row.started_at || row.created_at).getTime()
    const eventAt = (offset) => new Date(started + offset).toISOString()
    const events = row.status === 'failed'
      ? [
          { seq: 1, type: 'start', summary: '任务已由运行队列接收。', created_at: eventAt(0) },
          { seq: 2, type: 'trace', summary: '正在调用 Agent 生成本轮回复。', created_at: eventAt(60000) },
          { seq: 3, type: 'error', summary: '多次重试后仍未完成，本轮已经安全结束。', created_at: row.completed_at },
        ]
      : [
          { seq: 1, type: 'start', summary: '任务已由运行队列接收。', created_at: eventAt(0) },
          { seq: 2, type: 'trace', summary: '正在分析用户请求并选择所需能力。', created_at: eventAt(25000) },
          ...(row.status === 'completed'
            ? [
                { seq: 3, type: 'card', summary: '已形成一份可展示的结果卡片。', created_at: eventAt(85000) },
                { seq: 4, type: 'say', summary: '已向用户输出回复内容。', created_at: eventAt(140000) },
                { seq: 5, type: 'done', summary: '本轮处理已完成。', created_at: row.completed_at },
              ]
            : []),
        ]
    return json({ ...clone(row), events })
  }
  const runRow = { run_id: 'run-mock-001', user: { id: 42, email: 'yuan@example.com' }, goal: '为“事业方向怎么选”形成一份可验证的六爻建议', system: 'liuyao', status: 'completed', phase: 'completed', steps: 3, events: 6, created_at: new Date(Date.now() - 5400000).toISOString(), updated_at: new Date(Date.now() - 5200000).toISOString() }
  if (path === '/api/admin/agent-runs' && method === 'GET') {
    const search = String(url.searchParams.get('search') || '').toLowerCase()
    const status = url.searchParams.get('run_status') || ''
    const rows = [runRow].filter((row) => (!search || `${row.run_id} ${row.user.email} ${row.goal}`.toLowerCase().includes(search)) && (!status || row.status === status))
    return json(clone(rows))
  }
  const runId = routeId(path, /^\/api\/admin\/agent-runs\/([^/]+)$/)
  if (runId && method === 'GET') return json({ ...clone(runRow), run_id: runId, budget: { llm_calls_used: 2, max_llm_calls: 4 }, input: { text: '事业方向怎么选' }, state: { artifacts: [{ kind: 'casting', name: '风雷益' }] }, result: { visual: makeVisual('liuyao') }, error: null, steps: [{ seq: 1, step_type: 'intent', status: 'completed', payload: { system: 'liuyao' }, created_at: new Date(Date.now() - 5390000).toISOString() }, { seq: 2, step_type: 'tool', status: 'completed', payload: { tool: 'cast_liuyao', result: '风雷益' }, created_at: new Date(Date.now() - 5350000).toISOString() }, { seq: 3, step_type: 'verification', status: 'completed', payload: { consistent: true }, created_at: new Date(Date.now() - 5300000).toISOString() }], events: [{ seq: 1, type: 'thinking', payload: {}, created_at: new Date(Date.now() - 5390000).toISOString() }, { seq: 2, type: 'card', payload: { card_type: 'chart' }, created_at: new Date(Date.now() - 5320000).toISOString() }, { seq: 3, type: 'say', payload: { text: '先试后定。' }, created_at: new Date(Date.now() - 5280000).toISOString() }, { seq: 4, type: 'done', payload: {}, created_at: new Date(Date.now() - 5260000).toISOString() }] })
  const sessionRow = { session_id: 'session-mock-001', user: { id: 42, email: 'yuan@example.com' }, question: '旧会话样本', system: 'meihua', phase: 'completed', revealed_count: 6, messages: 2, created_at: new Date(Date.now() - 86400000).toISOString(), updated_at: new Date(Date.now() - 86000000).toISOString() }
  if (path === '/api/admin/agent-sessions' && method === 'GET') {
    const search = String(url.searchParams.get('search') || '').toLowerCase()
    const phase = url.searchParams.get('phase') || ''
    const rows = [sessionRow].filter((row) => (!search || `${row.session_id} ${row.user.email} ${row.question}`.toLowerCase().includes(search)) && (!phase || row.phase === phase))
    return json(clone(rows))
  }
  const agentSessionId = routeId(path, /^\/api\/admin\/agent-sessions\/([^/]+)$/)
  if (agentSessionId && method === 'GET') return json({ ...clone(sessionRow), session_id: agentSessionId, chart: { primary: { name: '风雷益' }, changed: { name: '山雷颐' } }, messages: [{ id: 1, role: 'user', content: '旧会话样本' }, { id: 2, role: 'assistant', content: '先定一项最小验证，再看回音。' }] })
  const castingReading = { id: 1, interpretation: '风雷益贵在以小步增益，不宜一次押上全部筹码。先试后定，并在三日后复盘真实反馈。', is_stub: false, consistent: true, created_at: new Date(Date.now() - 5200000).toISOString() }
  const castingRow = { cast_id: 'casting-mock-001', system: 'liuyao', chart_name: '风雷益', user: { id: 42, email: 'yuan@example.com' }, question: '事业方向怎么选', latest: castingReading, readings: 1, created_at: new Date(Date.now() - 5400000).toISOString() }
  if (path === '/api/admin/castings' && method === 'GET') {
    const search = String(url.searchParams.get('search') || '').toLowerCase()
    const system = url.searchParams.get('system') || ''
    const quality = url.searchParams.get('quality') || ''
    const qualityMatches = !quality || (quality === 'consistent' && castingReading.consistent) || (quality === 'inconsistent' && castingReading.consistent === false) || (quality === 'stub' && castingReading.is_stub)
    return json(clone([castingRow].filter((row) => (!search || `${row.cast_id} ${row.user.email} ${row.question}`.toLowerCase().includes(search)) && (!system || row.system === system) && qualityMatches)))
  }
  const castingId = routeId(path, /^\/api\/admin\/castings\/([^/]+)$/)
  if (castingId && method === 'GET') return json({ ...clone(castingRow), cast_id: castingId, chart: { primary: { name: '风雷益', upper: '巽', lower: '震' }, changed: { name: '山雷颐' }, moving_lines: [1] }, readings: [clone(castingReading)] })
  if (path === '/api/admin/stats' && method === 'GET') return json(adminOverview().stats)
  if (path === '/api/admin/kb/stats' && method === 'GET') return json({ chunks: 824 })
  if (path === '/api/admin/kb/reindex' && method === 'POST') return json({ files: 18, chunks: 824 })
  if (path === '/api/admin/kb/documents' && method === 'GET') return json({ total: 2, documents: [{ source: 'zhouyi.md', title: '周易选读', system: 'liuyao', characters: 12800, indexed_chunks: 42, collections: { liuyao: 42 }, modified_at: nowIso() }, { source: 'dili.md', title: '地理辨正摘录', system: 'general', characters: 7600, indexed_chunks: 21, collections: { fengshui: 21 }, modified_at: nowIso() }] })
  const documentSource = routeId(path, /^\/api\/admin\/kb\/documents\/(.+)$/)
  if (documentSource && method === 'GET') return json({ source: documentSource, title: 'Mock 策展文档', system: 'general', content: '# Mock 文档\n\n这是供开发面板走查的策展内容。', characters: 32, indexed_chunks: 1, collections: { general: 1 } })
  if (path === '/api/admin/kb/structured' && method === 'GET') return json({ total: 2, datasets: [{ name: 'hexagrams-full.json', title: '六十四卦结构化事实', description: '六十四卦结构化事实', items: 64, bytes: 48231, collections: { liuyao: 64 } }, { name: 'jieqi.json', title: '二十四节气事实', description: '节气数据', items: 24, bytes: 6210, collections: { huangli: 24 } }] })
  const datasetName = routeId(path, /^\/api\/admin\/kb\/structured\/(.+)$/)
  if (datasetName && method === 'GET') return json({ name: datasetName, title: datasetName === 'jieqi.json' ? '二十四节气事实' : '六十四卦结构化事实', bytes: datasetName === 'jieqi.json' ? 6210 : 48231, collections: datasetName === 'jieqi.json' ? { huangli: 24 } : { liuyao: 64 }, data: { mock: true, items: [{ name: '益', guaci: '利有攸往，利涉大川。' }] } })
  if (path === '/api/admin/kb/chunks' && method === 'GET') {
    const offset = Number(url.searchParams.get('offset') || 0)
    const limit = Number(url.searchParams.get('limit') || 30)
    const search = String(url.searchParams.get('search') || '').toLowerCase()
    const system = url.searchParams.get('system') || ''
    const source = url.searchParams.get('source') || ''
    const all = [{ id: 1, title: '益卦卦辞', source: 'zhouyi.md', system: 'liuyao', collection: '周易', text: '益，利有攸往，利涉大川。', characters: 15, embedding_dimensions: 1536, metadata: {} }, { id: 2, title: '藏风聚气', source: 'dili.md', system: 'general', collection: '风水', text: '气乘风则散，界水则止。', characters: 14, embedding_dimensions: 1536, metadata: {} }]
    const filtered = all.filter((chunk) => (!search || `${chunk.title} ${chunk.text} ${chunk.source}`.toLowerCase().includes(search)) && (!system || chunk.system === system) && (!source || chunk.source === source))
    return json({ total: filtered.length, offset, limit, sources: ['zhouyi.md', 'dili.md'], items: filtered.slice(offset, offset + limit) })
  }

  return json({ detail: `Dev Mock 尚未声明：${method} ${path}`, method, path }, 501, { 'x-8tri-mock-unhandled': '1' })
}

export function createMockRuntime(scenario = 'member', { streamMode = 'answer' } = {}) {
  const runtime = { db: createMockDatabase(scenario), streamMode }
  syncGraph(runtime.db)
  return runtime
}

export async function dispatchMockRequest(runtime, path, { method = 'GET', body, signal } = {}) {
  const init = {
    method,
    signal,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
  }
  const response = await dispatch(runtime, new URL(path, 'http://mock.local'), method.toUpperCase(), path, init)
  syncGraph(runtime.db)
  return response
}

export function installMockApi() {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null
  if (window[RUNTIME_KEY]?.installed) {
    // HMR / 重复安装：强制按当前场景重新读库，走 loadMockDatabase 回灌，避免旧空库钉死在内存。
    const runtime = window[RUNTIME_KEY]
    const config = readDevConfig()
    const scenario = config.scenario || 'member'
    runtime.scenario = scenario
    runtime.databaseKey = devMockDatabaseKey(scenario)
    runtime.db = loadMockDatabase(scenario)
    syncGraph(runtime.db)
    return runtime
  }
  const config = readDevConfig()
  const runtime = {
    installed: true,
    mockEnabled: config.enabled,
    originalFetch: window.fetch.bind(window),
    scenario: config.scenario,
    databaseKey: devMockDatabaseKey(config.scenario),
    db: loadMockDatabase(config.scenario),
  }
  syncGraph(runtime.db)
  window[RUNTIME_KEY] = runtime
  if (window.location.pathname === '/__dev_mock__/wechat-authorize') {
    runtime.db.user = scenarioUser('member')
    runtime.db.user.login_methods = [...new Set([...(runtime.db.user.login_methods || []), 'wechat'])]
    if (!runtime.db.identities.some((item) => item.provider === 'wechat')) {
      runtime.db.identities.push({ provider: 'wechat', ident: 'wx-openid-mock', label: '清和微信', bound_at: nowIso(), is_last: false, removable: true })
    }
    persistMockDatabase(runtime)
    const requested = new URLSearchParams(window.location.search).get('redirect') || '/'
    let target = '/'
    try {
      const parsed = new URL(requested, window.location.origin)
      if (parsed.origin === window.location.origin) target = `${parsed.pathname}${parsed.search}${parsed.hash}`
    } catch { /* 非法回跳一律回首页 */ }
    window.history.replaceState(window.history.state, '', target)
  }
  window.fetch = async (input, init = {}) => {
    const current = readDevConfig()
    const rawUrl = input instanceof Request ? input.url : String(input)
    const url = new URL(rawUrl, window.location.origin)
    if (!current.enabled || !url.pathname.startsWith('/api/')) return runtime.originalFetch(input, init)
    ensureRuntimeScenario(runtime, current.scenario || 'member')
    const method = String(init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const started = performance.now()
    let response
    let failure
    try {
      await wait(Number(current.latency) || 0, init.signal || (input instanceof Request ? input.signal : undefined))
      if (current.responseMode === 'offline') throw new TypeError('Dev Mock：模拟断网')
      if (current.responseMode === 'http500') response = json({ detail: 'Dev Mock：模拟全局 500。' }, 500)
      else response = await dispatch(runtime, url, method, input, init)
      return response
    } catch (error) {
      failure = error
      throw error
    } finally {
      syncGraph(runtime.db)
      persistMockDatabase(runtime)
      pushDevRequestLog({
        method,
        path: `${url.pathname}${url.search}`,
        status: response?.status || (failure ? 'ERR' : 0),
        duration: Math.round(performance.now() - started),
        unhandled: response?.headers?.get('x-8tri-mock-unhandled') === '1',
      })
    }
  }
  return runtime
}

// 本地模式（APP 内直接跑 Agent，见 src/local/localApi.js）复用这里的路由与会话结构；
// 它只接管对话这一条，其余接口仍由本文件应答。
export { dispatch as dispatchMockRoute, conversationDetail, updateConversationRow, sseBlock, syncGraph }
