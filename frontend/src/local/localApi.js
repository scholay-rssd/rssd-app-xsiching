// 本地模式的 API 层：APP 里没有 FastAPI，由它在 WebView 内接管 /api/*。
//
//   · 对话（POST /api/v2/agent/conversations/{id}/messages）——真跑 Agent，
//     把 Agent 帧翻译成前端认得的公开事件。翻译规则逐条对照 backend/app/agentic.py
//     的 _run_agent_turn_generic：切句/分段、工具等待层、盘面卡片、仪式挂起与应答、
//     敏感表单只落同意回执、签条选项。
//   · 其余接口（账号、案卷列表、修行、图鉴…）——复用 dev/mockApi.js 的路由，
//     数据存在本机 localStorage。
//
// 前端代码一行不用改：它照常 fetch('/api/...')，只是这次应答的是手机自己。
import { initLocalAgent, applyModelConfig, runLocalTurn, traceLabel, callEngine } from './agentLoader.js'
import { readModelConfig, hasUsableConfig, getHouse, PLATFORM_KEY } from './config.js'
import { Rhythm, splitDone, stripTags } from './sayStream.js'
import { compatFetch } from './providerCompat.js'
import { platformModelFetch } from '../miniapp/modelBridge.js'
import { createSiteModelFetch } from '../site/modelBridge.js'
import { describeModelFailure, takeModelFailure, trackModelFetch } from './modelFailure.js'
import { getPlatform, inPlatform, platformDisplayName } from '../miniapp/platform.js'
import { visionAnalyze, visionCapabilities } from './localVision.js'
import { createMockDatabase } from '../dev/mockFixtures.js'
import {
  dispatchMockRoute,
  conversationDetail,
  updateConversationRow,
  sseBlock,
  syncGraph,
} from '../dev/mockApi.js'

const DB_KEY = 'xj_local_db_v1'
const ASK_DONE_MARK = '【缘主已完成】'
const ASK_MISMATCH_MSG = '缘主，这一步与贫道案上的仪式对不上号——回到方才那一步，或把所问之事再说一遍便是。'
const HISTORY_LIMIT = 16
const MINIAPP = import.meta.env.VITE_MINIAPP === '1'
const SITE = import.meta.env.VITE_SITE_MODE === '1'
// 手机应用：登录本站后对话走本站的 /api/ai，也可以填自己的密钥直连（见 config.js 的 setHouse）
const APP = !MINIAPP && !SITE
// 微应用 iframe 是不透明源，location.origin 为 "null"，不能拿来当相对地址的基准
const URL_BASE = 'https://app.invalid'
const nowIso = () => new Date().toISOString()
const SAMPLE_CREATED_AT = '2025-10-08T08:00:00+08:00'
const SERVER_ONLY = ['/api/admin', '/api/auth/sms', '/api/auth/passkey', '/api/entitlement', '/api/cultivation/stats', '/api/account']

const json = (data, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8' },
})

// ── 本机数据库 ─────────────────────────────────────────────────────────

function freshDatabase() {
  const db = createMockDatabase('empty')
  db.user = {
    ...db.user,
    nickname: (MINIAPP && platformDisplayName()) || null,
    phone_masked: null,
    email: 'local@device',
    created_at: nowIso(),
    login_methods: [],
  }
  db.local = {}
  return db
}

function loadDatabase() {
  try {
    const stored = JSON.parse(localStorage.getItem(DB_KEY) || 'null')
    if (stored && typeof stored === 'object') {
      const base = freshDatabase()
      const db = { ...base, ...stored, local: stored.local || {}, pendingAsks: stored.pendingAsks || {} }
      // 早先的版本把开发样例里的注册时间存进了本机，那不是这位缘主的；换成这次启动的时间
      if (db.user?.created_at === SAMPLE_CREATED_AT) db.user = { ...db.user, created_at: base.user.created_at }
      return db
    }
  } catch { /* 坏数据就当首次启动 */ }
  return freshDatabase()
}

let runtime = null

function persist() {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(runtime.db))
  } catch (error) {
    console.warn('[local] 本机数据保存失败', error)
  }
}

/** 每卷对话给模型看的那部分状态：历史消息与已公开的盘（artifact）。 */
function modelState(db, id) {
  db.local[id] ||= { history: [], artifacts: [] }
  return db.local[id]
}

// ── 仪式与敏感资料（对照 agentic.py 的同名函数）──────────────────────────

function minimizeAskResult(pending, askResult) {
  const policy = pending?.policy || {}
  if (!policy.sensitive) return [askResult, null]
  const kept = {
    consent: askResult.consent === true,
    handling: String(policy.retention || 'ephemeral'),
  }
  for (const field of policy.publicFields || []) {
    if (typeof field === 'string' && askResult[field] !== undefined && askResult[field] !== null && askResult[field] !== '') {
      kept[field] = askResult[field]
    }
  }
  if (askResult.birth_profile_id) kept.from_profile = true
  return [kept, askResult]
}

function pendingAskPayload(askId, asked) {
  const payload = {
    ask_id: askId,
    kind: String(asked.kind || ''),
    prompt: stripTags(String(asked.prompt || '')),
    method: asked.method,
    subject: String(asked.subject || '').slice(0, 500),
    policy: asked.policy && typeof asked.policy === 'object' ? asked.policy : {},
    agent_state: asked.state && typeof asked.state === 'object' ? asked.state : {},
    client: asked.client && typeof asked.client === 'object' ? asked.client : {},
  }
  if (asked.replayed) payload.replayed = true
  return payload
}

function publicAsk(payload) {
  const hidden = new Set(['policy', 'agent_state', 'client', 'subject'])
  const out = Object.fromEntries(Object.entries(payload).filter(([key]) => !hidden.has(key)))
  for (const [key, value] of Object.entries(payload.client || {})) {
    if (!(key in out)) out[key] = value
  }
  return out
}

const dedupeArtifacts = (items) => {
  const seen = new Set()
  return items.filter((item) => {
    const id = item?.artifactId
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
}

// ── 一轮对话 ──────────────────────────────────────────────────────────

function streamTurn(id, body) {
  const db = runtime.db
  const detail = conversationDetail(db, id)
  if (!detail) return json({ detail: '這筆問卦記錄不存在或已被刪除。' }, 404)

  const cfg = readModelConfig()
  if (!hasUsableConfig(cfg)) {
    if (!APP) return json({ detail: '还没有配置模型密钥。请先点顶栏的钥匙图标填写 API Key。' }, 503)
    // 手机应用：没登录也没填密钥。把账号面板打开，免得缘主还要自己去找
    window.dispatchEvent(new CustomEvent('xj:open-local-settings'))
    return json({ detail: '与道长对话要先登录。登录后每天有免费的次数；排盘、图鉴和黄历不登录也能用。' }, 503)
  }

  const pending = db.pendingAsks[id] || null
  if (body.ask_id && (!pending || pending.ask_id !== body.ask_id)) {
    return json({ detail: ASK_MISMATCH_MSG }, 409)
  }
  if (detail.turn_busy) return json({ detail: '上一回合仍在进行，请稍后再问。' }, 409)

  const encoder = new TextEncoder()
  let controller = null
  let streamOpen = true
  const stream = new ReadableStream({
    start(c) { controller = c },
    cancel() { streamOpen = false }, // 缘主离开页面：本轮照常跑完并落库，回来时从详情回放
  })

  const startSeq = detail.events.reduce((max, item) => Math.max(max, item.seq || 0), 0)
  let seq = startSeq
  const send = (type, data, s) => {
    if (!streamOpen) return
    try {
      controller.enqueue(encoder.encode(sseBlock(type, s, data)))
    } catch {
      streamOpen = false
    }
  }
  const emit = (type, data = {}) => {
    seq += 1
    detail.events.push({ seq, event: type, data, created_at: nowIso() })
    send(type, data, seq)
  }

  send('start', { start_seq: startSeq }, 0)
  detail.turn_busy = true
  runTurn({ id, body, cfg, pending, detail, emit })
    .catch((error) => {
      console.error('[local] turn failed', error)
      emit('error', { message: `道长这一卦没能算完：${String(error?.message || error).slice(0, 160)}` })
      emit('done', {})
    })
    .finally(() => {
      detail.turn_busy = false
      syncGraph(db)
      persist()
      if (streamOpen) {
        try { controller.close() } catch { /* 已关闭 */ }
      }
    })

  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' },
  })
}

// Agent 交来的密钥是不是那枚占位串：是，就说明这位缘主没填自己的密钥
function usesPlaceholderKey(input, init) {
  const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined))
  return (headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim() === PLATFORM_KEY
}

function isModelChatUrl(url) {
  return url.protocol === 'https:' && /\/chat\/completions\/?$/.test(url.pathname)
}

async function runTurn({ id, body, cfg, pending, detail, emit }) {
  const db = runtime.db
  // 转发端点只认论坛登录用户（平台 JWT），访客问不了；排盘、图鉴、黄历仍可随便看
  if (MINIAPP && inPlatform() && !getPlatform().user) {
    emit('say', { text: '缘主还没登录 linux.do。登录后回到这里，再与贫道细说。', emotion: 'calm', action: 'none', sep: false })
    emit('done', {})
    return
  }
  takeModelFailure() // 清掉上一回合遗留的失败记录
  await initLocalAgent()
  const problem = applyModelConfig(cfg)
  if (problem) {
    emit('say', { text: `模型配置有误：${problem}。请到设置里检查 Base URL 与模型名。`, emotion: 'calm', action: 'none', sep: false })
    emit('done', {})
    return
  }

  const state = modelState(db, id)
  const text = String(body.text || '').trim()
  const hasAnswer = Boolean(body.ask_id && pending)
  let content = text
  let carried = null
  if (hasAnswer) {
    const [safe, raw] = minimizeAskResult(pending, body.ask_result || {})
    carried = raw
    content = `${text}\n${ASK_DONE_MARK}${JSON.stringify(safe)}`
  }

  // 用户消息：给模型的历史 + 给案卷的消息列表
  const view = body.client_view && typeof body.client_view === 'object' ? body.client_view : null
  state.history.push({ role: 'user', content })
  const baseMessage = detail.messages.reduce((max, item) => Math.max(max, item.seq || 0), 0)
  detail.messages.push({
    seq: baseMessage + 1,
    role: 'user',
    content,
    meta: { ...(hasAnswer ? { ask_id: pending.ask_id } : {}), ...(view ? { client_view: view } : {}) },
    created_at: nowIso(),
  })
  const readerLine = String(view?.text || view?.receipt?.title || text || '').trim()
  if (!detail.title && readerLine) detail.title = readerLine.slice(0, 24)

  // 盘的三条通道：挂起仪式里密封的盘、本卷已公开的盘、本轮授权
  const agentState = pending?.agent_state || {}
  const sealed = Array.isArray(agentState.artifacts) ? agentState.artifacts : []
  const resumed = hasAnswer ? sealed : []
  const sealedForTurn = hasAnswer ? [] : sealed
  const replay = dedupeArtifacts([...resumed, ...state.artifacts])
  const grants = []
  const policy = hasAnswer ? (pending.policy || {}) : {}
  const consentOk = !policy.requiresConsent || body.ask_result?.consent === true
  const allowed = (policy.allowedTools || []).filter((name) => typeof name === 'string' && name)
  if (typeof policy.dataClass === 'string' && policy.dataClass && consentOk && allowed.length) {
    grants.push({ dataClass: policy.dataClass, scopeId: String(id), askId: String(pending.ask_id), allowedTools: allowed })
  }
  const askId = String(pending?.ask_id || crypto.randomUUID().replace(/-/g, ''))
  if (hasAnswer) delete db.pendingAsks[id]

  const history = state.history
    .filter((m) => m.content)
    .slice(-HISTORY_LIMIT)
    .map((m) => ({ role: m.role, content: m.content }))
  if (carried) {
    history.push({
      role: 'user',
      content: '【本轮临时资料：仅用于当前工具执行，完成后丢弃，不要复述】' + JSON.stringify(carried),
    })
  }

  // ── Agent 帧 → 公开事件 ──
  const rhythm = new Rhythm()
  let buf = ''
  let roundMark = null
  let asked = null
  let offered = []
  let saidAny = false
  let failure = null

  const speak = (sentences) => {
    for (const sentence of sentences) {
      const say = rhythm.emit(sentence)
      if (say) {
        emit('say', say)
        saidAny = true
      }
    }
  }

  const acceptArtifact = (artifact) => {
    if (!artifact || typeof artifact !== 'object') return
    if (state.artifacts.some((a) => a.artifactId === artifact.artifactId)) return
    state.artifacts.push(artifact)
    const p = artifact.presentation
    if (p && typeof p === 'object' && typeof p.card_type === 'string' && p.payload && typeof p.payload === 'object') {
      emit('card', { ...p })
    }
  }

  const sink = {
    toolStart: (name) => {
      const label = traceLabel(name, 'start', true)
      if (label) emit('trace', { tool: name, phase: 'start', label })
    },
    toolEnd: (name, _modelContent, ok, artifact) => {
      const okay = ok !== false
      const label = traceLabel(name, 'end', okay)
      if (label) emit('trace', { tool: name, phase: okay ? 'end' : 'failed', label })
      if (artifact) acceptArtifact(artifact)
    },
    error: (message) => { failure = new Error(message) },
    frame: (f) => {
      if (f.type === 'content_delta' && typeof f.text === 'string') {
        buf += f.text
        const [done, rest] = splitDone(buf)
        buf = rest
        speak(done)
      } else if (f.type === 'status' && f.state === 'thinking') {
        // 新的一个工具往返开始：先把上一段收口，再记还原点
        const [done, rest] = splitDone(buf, { final: true })
        buf = rest
        speak(done)
        roundMark = rhythm.mark()
      } else if (f.type === 'round_discarded') {
        buf = ''
        if (roundMark) rhythm.rollback(roundMark)
        else rhythm.rollback([0, false, false])
        emit('rewind', { kept: rhythm.text })
      } else if (f.type === 'choices') {
        offered = (Array.isArray(f.items) ? f.items : []).map((v) => stripTags(String(v))).filter(Boolean)
      } else if (f.type === 'ask') {
        asked = { ...f }
        if (asked.kind) db.pendingAsks[id] = pendingAskPayload(askId, asked)
      } else if (f.type === 'system_notification' && f.kind === 'output_truncated') {
        speak(['这一段说到了上限，未尽之意，缘主唤贫道接着讲便是。'])
      } else if (f.type === 'error' && typeof f.message === 'string') {
        failure = new Error(f.message)
      }
    },
  }

  emit('thinking', { hint: '道长凝神参详' })
  try {
    await runLocalTurn({
      sessionId: String(id),
      askId,
      // 服务器版在这里另加一条 system 挂会话摘要与长期记忆；本地模式两者都没有，
      // 人设与口径由 Agent 自己的 always Skill 拼进 system，不另发空 system。
      messages: history,
      artifacts: replay,
      sealedArtifacts: sealedForTurn,
      grants,
      sink,
    })
  } catch (error) {
    failure = error
  }

  const [tail] = splitDone(buf, { final: true })
  speak(tail)
  const fullText = rhythm.text

  if (failure) {
    const msg = String(failure?.message || failure)
    // Agent 只会说「回答服务暂时异常」；真正的原因（密钥错、欠费、额度…）由发请求那层记下
    // 手机应用没填自己的密钥时走的是本站的 AI，失败的说法也用本站那一套
    const viaHouse = APP && !cfg.apiKey
    const friendly = describeModelFailure(takeModelFailure(), { miniapp: MINIAPP, site: SITE || viaHouse, app: viaHouse })
      || (/401|invalid.?api.?key|Incorrect API key|unauthori|Authentication/i.test(msg)
        ? '模型服务拒绝了这把 API Key（401）。请到设置里检查密钥是否正确、是否已开通该模型。'
        : SITE || viaHouse ? '道长这一卦没能算完，请稍后再试。' : `道长这一卦没能算完：${msg.slice(0, 200)}`)
    emit('error', { message: friendly })
  }

  if (fullText) state.history.push({ role: 'assistant', content: fullText })
  detail.messages.push({
    seq: baseMessage + 2,
    role: 'assistant',
    content: fullText,
    meta: asked?.kind ? { pending_ask: db.pendingAsks[id] } : { turn: 'agentic' },
    created_at: nowIso(),
  })

  if (offered.length) {
    emit('choices', { items: offered.map((value, index) => ({ id: `opt:${index + 1}`, text: value })) })
  }

  const preview = String(readerLine || fullText || '已完成方才的仪式').slice(0, 48)
  detail.preview = preview
  detail.updated_at = nowIso()
  detail.title ||= preview.slice(0, 24) || '未题之卷'
  updateConversationRow(db, detail, preview)

  if (asked?.kind && db.pendingAsks[id]) {
    emit('ask', publicAsk(db.pendingAsks[id]))
    emit('done', { awaiting: 'ask' })
    return
  }
  if (!saidAny && !failure && !state.artifacts.length) {
    emit('say', { text: '贫道一时无言，缘主再说一遍便是。', emotion: 'calm', action: 'none', sep: false })
  }
  emit('done', {})
}

// ── 黄历：与 backend/app/routers/huangli.py 一样，只是透传确定性引擎 ─────────

const localDateKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * 生辰换算：公历 → 农历文案 + 四柱。与 backend/app/routers/huangli.py 的 birth_convert 同口径：
 * 没给时辰就不给时柱（引擎缺 hour 时按正午算，照原样回传等于替缘主认下一个「午时」）。
 */
async function localBirth(url) {
  const date = url.searchParams.get('date') || ''
  const time = url.searchParams.get('time')
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const probe = day ? new Date(Date.UTC(+day[1], +day[2] - 1, +day[3])) : null
  if (!probe || probe.getUTCFullYear() !== +day[1] || probe.getUTCMonth() !== +day[2] - 1 || probe.getUTCDate() !== +day[3]) {
    throw json({ detail: '日期格式不正确，请使用 YYYY-MM-DD。' }, 422)
  }
  let hour = 12
  let minute = 0
  if (time !== null && time !== '') {
    const clock = /^(\d{2}):(\d{2})$/.exec(time)
    if (!clock || +clock[1] > 23 || +clock[2] > 59) throw json({ detail: '时间格式不正确，请使用 24 小时制，例如 09:30。' }, 422)
    hour = +clock[1]
    minute = +clock[2]
  }
  const hourKnown = time !== null && time !== ''
  const result = await callEngine('/calendar/birth', { year: +day[1], month: +day[2], day: +day[3], hour, minute })
  result.hourKnown = hourKnown
  if (!hourKnown) {
    result.pillars = (result.pillars || []).filter((pillar) => pillar.name !== '时柱')
    result.pillarsText = result.pillars.map((pillar) => pillar.ganzhi).join(' ')
    result.solar = { ...result.solar, hour: null, minute: null, text: `${+day[1]}年${+day[2]}月${+day[3]}日` }
  }
  return result
}

async function localHuangli(url) {
  try {
    if (url.pathname === '/api/huangli/today') {
      return json(await callEngine('/huangli/day', { date: localDateKey(), monthZhi: null }))
    }
    if (url.pathname === '/api/huangli') {
      const date = url.searchParams.get('date') || localDateKey()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ detail: 'date 须为 YYYY-MM-DD' }, 422)
      return json(await callEngine('/huangli/day', { date, monthZhi: null }))
    }
    if (url.pathname === '/api/huangli/month') {
      const year = Number(url.searchParams.get('year'))
      const month = Number(url.searchParams.get('month'))
      return json(await callEngine('/huangli/month', { year, month }))
    }
    if (url.pathname === '/api/huangli/birth') return json(await localBirth(url))
  } catch (error) {
    if (error instanceof Response) return error
    console.error('[local] 黄历引擎出错', error)
    return json({ detail: '黄历暂时排不出来。' }, 500)
  }
  // 没有别的黄历接口。不落到开发用的 Mock 上：那边的黄历和生辰是写死的样例。
  return json({ detail: 'Not Found' }, 404)
}

// ── 安装 ──────────────────────────────────────────────────────────────

const MESSAGES_RE = /^\/api\/v2\/agent\/conversations\/([^/]+)\/messages$/

// 换上本机应答的 fetch。直接赋值不行时（宿主把 window.fetch 设成只读）再试 defineProperty；
// 两样都不行就明说，免得后面每个 /api 请求都以「连不上」的面目失败、查不出原因。
function installFetch(handler) {
  try {
    window.fetch = handler
    if (window.fetch === handler) return
  } catch {
    // 落到下面
  }
  try {
    Object.defineProperty(window, 'fetch', { configurable: true, writable: true, value: handler })
  } catch (error) {
    throw new Error(`无法接管 window.fetch：${error?.message || error}`)
  }
}

// 首屏的资源取完、页面空下来再做。Safari 没有 requestIdleCallback，用计时器代替
function afterFirstScreen(task) {
  const idle = () => (window.requestIdleCallback ? window.requestIdleCallback(task, { timeout: 2000 }) : setTimeout(task, 300))
  if (document.readyState === 'complete') idle()
  else window.addEventListener('load', idle, { once: true })
}

export function installLocalApi() {
  if (runtime) return runtime
  // 微应用沙箱里原生 fetch 可能被拿掉；那里也用不到它（模型走平台通道），给个会报错的替身
  const nativeFetch = typeof window.fetch === 'function'
    ? window.fetch.bind(window)
    : () => Promise.reject(new TypeError('fetch is unavailable here'))
  runtime = {
    db: loadDatabase(),
    originalFetch: nativeFetch,
    trackedFetch: trackModelFetch(nativeFetch),
    siteModelFetch: SITE ? createSiteModelFetch(nativeFetch) : null,
  }
  syncGraph(runtime.db)

  installFetch(async (input, init = {}) => {
    const rawUrl = input instanceof Request ? input.url : String(input)
    const relative = rawUrl.startsWith('/') && !rawUrl.startsWith('//')
    const base = window.location.origin && window.location.origin !== 'null' ? window.location.origin : URL_BASE
    const url = new URL(rawUrl, base)
    // 只接管本 APP 自己的 /api/*；发往千问等外部地址的请求原样放行。
    // 不比 origin：capacitor:// 这类自定义协议在部分 WebKit 上 origin 是 "null"。
    const sameApp = relative || (url.protocol === window.location.protocol && url.host === window.location.host)
    // 网站版：/api/ai/* 和 /api/account/* 是本站真实的接口（站点转给 RSSD Center），不由页面应答
    if (SITE && sameApp && (url.pathname.startsWith('/api/ai/') || url.pathname.startsWith('/api/account/'))) return runtime.originalFetch(input, init)
    if (!sameApp || !url.pathname.startsWith('/api/')) {
      // 网站版：Agent 发往模型的对话请求改走本站的 /api/ai（见 site/modelBridge.js）
      if (SITE && isModelChatUrl(url)) return runtime.siteModelFetch(input, init)
      // 微应用里浏览器不能直连厂商：只有发往模型的对话请求改走平台 HTTP 通道到我们的
      // 转发端点（见 modelBridge.js）；别的请求（平台 SDK 自己的、blob:、data:）原样放行。
      if (MINIAPP && inPlatform()) {
        return isModelChatUrl(url)
          ? compatFetch(platformModelFetch, input, init)
          : runtime.originalFetch(input, init)
      }
      // 手机应用：没填自己的密钥时，对话带着登录令牌走本站的 /api/ai（见 site/modelBridge.js）
      if (APP && isModelChatUrl(url) && usesPlaceholderKey(input, init)) {
        const { modelFetch } = getHouse()
        if (modelFetch) return modelFetch(input, init)
      }
      // 发往模型厂商的请求过一道兼容层（DeepSeek 需要回传思考内容，见 providerCompat.js）；
      // 对话请求另记下成败，失败时好告诉缘主是密钥错了还是欠费了
      return compatFetch(isModelChatUrl(url) ? runtime.trackedFetch : runtime.originalFetch, input, init)
    }
    const method = String(init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const messageId = url.pathname.match(MESSAGES_RE)?.[1]
    if (messageId && method === 'POST') {
      let body = {}
      try { body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') } catch { body = {} }
      return streamTurn(decodeURIComponent(messageId), body)
    }
    // 首页「刚才有人起了一卦」灯带：本机只有一位缘主，没有「别人」的动态。
    // mock 里那几条是开发用示例，放进 APP 就成了编造的社交证明——返回空，灯带自动不出现。
    if (method === 'GET' && url.pathname === '/api/activity') {
      return json({ items: [], window_hours: 24 })
    }
    if (method === 'GET' && url.pathname.startsWith('/api/huangli')) {
      return localHuangli(url)
    }
    // 图观：真的把图交给模型看（见 localVision.js）。本机不存图，所以没有「已保存的照片」。
    if (url.pathname === '/api/v2/vision/capabilities' && method === 'GET') return visionCapabilities()
    if (url.pathname === '/api/v2/vision/analyze' && method === 'POST') {
      const form = init.body instanceof FormData ? init.body : (input instanceof Request ? await input.clone().formData() : new FormData())
      return visionAnalyze(Object.fromEntries(form.entries()), init.signal || (input instanceof Request ? input.signal : undefined))
    }
    if (url.pathname === '/api/v2/vision/photos' && method === 'GET') return json({ retention_days: 0, photos: [] })
    if (url.pathname.startsWith('/api/v2/vision/')) return json({ detail: 'Not Found' }, 404)
    // 这些接口属于网页后端（管理台、手机号和微信登录、会员额度、全站起卦统计）。本机没有它们，
    // 开发用的 Mock 却会给出一套编好的样例数据——一律答「没有」，让页面走各自的空状态。
    // 本机没有可绑定的登录方式，也没有别的已登录设备（APP 的账号页读这三条）
    if (method === 'GET' && url.pathname === '/api/auth/methods') return json({ phone: false, wechat: false, passkey: false, password: false })
    if (method === 'GET' && (url.pathname === '/api/account/identities' || url.pathname === '/api/account/sessions')) return json([])
    if (SERVER_ONLY.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))) {
      return json({ detail: 'Not Found' }, 404)
    }
    // 图鉴：各册内容随包带着（codex-data.json，由 tools/data/build-codex-data.mjs 从知识库数据生成）。
    // 网页后端里它出自 codex_entries 表；这里没有那张表，从前这条请求落到开发用的 Mock 上，
    // 每一册都只有一条占位的「乾」——首页的今日一签也因此天天是乾。
    if (method === 'GET' && url.pathname.startsWith('/api/codex/')) {
      const book = decodeURIComponent(url.pathname.slice('/api/codex/'.length))
      const books = (await import('./codex-data.json')).default
      if (!Object.hasOwn(books, book)) return json({ detail: '没有这一册' }, 404)
      return json({ entries: books[book].map((entry) => ({ img: null, data: {}, ...entry })) })
    }
    try {
      const response = await dispatchMockRoute(runtime, url, method, input, init)
      // 本机没有的接口：不把开发工具的「尚未声明」提示交给页面
      return response.headers.get('x-8tri-mock-unhandled') ? json({ detail: 'Not Found' }, 404) : response
    } finally {
      syncGraph(runtime.db)
      persist()
    }
  })

  // 提前加载 Agent，首轮不必再等。网站版要从网上取，让首屏的图片和字体先走
  const warm = () => initLocalAgent().catch((error) => console.error('[local] Agent 加载失败', error))
  if (SITE) afterFirstScreen(warm)
  else warm()
  return runtime
}

export function resetLocalData() {
  localStorage.removeItem(DB_KEY)
  if (runtime) runtime.db = loadDatabase()
}
