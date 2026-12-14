// 大殿会话客户端（后端 v2 agent conversations 契约）。
// 职责：懒建会话（首条消息才 POST）、SSE 流式收发（fetch+ReadableStream，
// EventSource 带不了 Authorization 头）、断线以 ?after=seq 从详情接口续取。
// 鉴权统一交给设备会话层：access token 过期会静默续期并只重试一次。
import { ensureAccessToken, sessionFetch } from '../../core/session.js'
import {
  eventBelongsToTurn,
  selectTurnEventPage,
} from './turn-recovery.js'

const BASE = import.meta.env.VITE_API_BASE || ''
const CONV_KEY = 'st_hall_conv'

export const ensureToken = ensureAccessToken

// 进殿时应续用的会话：URL ?conv= 优先（分享/深链续聊），其次本 tab 已记的会话。
export function resumeConvId() {
  const fromUrl = SYNC_URL ? new URLSearchParams(window.location.search).get('conv') : null
  if (fromUrl) {
    sessionStorage.setItem(CONV_KEY, fromUrl)
    return { id: fromUrl, fromUrl: true }
  }
  const stored = sessionStorage.getItem(CONV_KEY)
  return stored ? { id: stored, fromUrl: false } : null
}

// 微应用跑在论坛的沙箱 iframe 里：地址栏是论坛的，改它要么抛 SecurityError、
// 要么改到论坛页面上去。会话只记在 sessionStorage，不同步到 URL。
const SYNC_URL = import.meta.env.VITE_MINIAPP !== '1'

export function startFreshConversation() {
  sessionStorage.removeItem(CONV_KEY)
  if (!SYNC_URL) return
  const url = new URL(window.location.href)
  if (url.searchParams.has('conv')) {
    url.searchParams.delete('conv')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }
}

/** 记下当前会话，并同步到 URL ?conv=（便于分享 / 刷新续聊） */
export function adoptConversation(id) {
  const next = String(id || '')
  if (!next) return
  sessionStorage.setItem(CONV_KEY, next)
  if (!SYNC_URL) return
  const url = new URL(window.location.href)
  url.searchParams.set('conv', next)
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
}

/** 案卷列表：与 Archive 同源 GET /api/v2/agent/conversations */
export function listConversations() {
  return jsonReq('/api/v2/agent/conversations')
}

async function jsonReq(path, opts = {}) {
  const res = await sessionFetch(BASE + path, {
    ...opts,
    headers: opts.body ? { 'content-type': 'application/json' } : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(
    (typeof data.detail === 'string' && data.detail.trim())
      ? data.detail
      : '問卦記錄暫時無法更新，請稍後再試。',
  )
  return data
}

// 懒建会话：id 记入 sessionStorage，刷新后同一炉香接着烧。
export async function ensureConversation() {
  const existing = sessionStorage.getItem(CONV_KEY)
  if (existing) return existing
  const data = await jsonReq('/api/v2/agent/conversations', { method: 'POST', body: '{}' })
  const id = data.conversation_id
  if (id) sessionStorage.setItem(CONV_KEY, String(id))
  return id
}

export function getConversation(id, after, turnToken) {
  const query = new URLSearchParams()
  if (after) query.set('after', String(after))
  if (turnToken) query.set('turn_token', String(turnToken))
  const encoded = query.toString()
  const suffix = encoded ? `?${encoded}` : ''
  return jsonReq(`/api/v2/agent/conversations/${encodeURIComponent(id)}${suffix}`)
}

// 验印后端化：PATCH {"verify": "pending"|"hit"|"miss"}（案卷阁「验」印共用）
export function patchVerify(id, verify) {
  return jsonReq(`/api/v2/agent/conversations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ verify }),
  })
}

// 大师语录收藏：POST /api/cultivation/yulu（后端幂等，重复收藏不重复计数）
export function collectYulu(text) {
  const convId = sessionStorage.getItem(CONV_KEY)
  return jsonReq('/api/cultivation/yulu', {
    method: 'POST',
    body: JSON.stringify(convId ? { text, conversation_id: convId } : { text }),
  })
}

// 额度：GET /api/entitlement/me → {tier, turns_left, deep_readings_enabled}
export function getEntitlement() {
  return jsonReq('/api/entitlement/me')
}

// —— SSE 解析：id: / event: / data:（data 可多行拼接），空行分块 ——
function parseBlock(block) {
  let type = 'message'
  let seq = 0
  const dataLines = []
  for (const raw of block.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (line.startsWith('event:')) type = line.slice(6).trim()
    else if (line.startsWith('id:')) seq = parseInt(line.slice(3).trim(), 10) || 0
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
  }
  if (type === 'message' && !dataLines.length) return null
  let data = {}
  try { data = dataLines.length ? JSON.parse(dataLines.join('\n')) : {} } catch { data = {} }
  return { type, seq: seq || data.seq || 0, data }
}

async function* parseSSE(stream) {
  const reader = stream.getReader()
  const dec = new TextDecoder()
  let buf = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      const blocks = buf.split('\n\n')
      buf = blocks.pop()
      for (const block of blocks) {
        const evt = parseBlock(block)
        if (evt) yield evt
      }
    }
    if (buf.trim()) {
      const evt = parseBlock(buf)
      if (evt) yield evt
    }
  } finally {
    try { reader.releaseLock() } catch { /* 已释放 */ }
  }
}

// 详情接口存的事件宽容归一：{seq,type,data} / {id,event,...} 都吃得下
function normalizeStored(raw) {
  if (!raw || typeof raw !== 'object') return null
  const type = raw.type || raw.event || 'message'
  const seq = raw.seq ?? raw.id ?? 0
  const data = raw.data && typeof raw.data === 'object' ? raw.data : raw
  return {
    type,
    seq,
    data,
    turnToken: raw.turn_token ?? raw.turnToken ?? null,
  }
}

// 断线续取：轮询 GET 详情 ?after=seq 补齐事件，直到 done/error。
// 后端的轮子在后台跑、事件先落库——断线只断「搬运」，不断轮子，
// 所以只要事件还在长就一直续。静默容忍 180 秒：executor 的流空闲看门狗
// （首事件 310s 之外的间隔 ≤130s）会先落 error 事件，180s 静默必是轮子真死了。
const RESUME_IDLE_MAX = 180

async function* resumeAfter(convId, after, initialTurnToken = null) {
  let seq = after
  let turnToken = initialTurnToken
  let idle = 0
  // 先告诉界面「断了，正在接回」。这一段从前完全沉默：气泡停在半句话，
  // 尾部的闪烁光标与正常流式期间**一模一样**，缘主只看得出「卡住了」，
  // 而输入框还锁着，最长三分钟。这是伪事件（不落库），与 quota/conflict 同一手法。
  yield { type: 'reconnecting', seq, data: {} }
  while (idle < RESUME_IDLE_MAX) {
    await new Promise((resolve) => { setTimeout(resolve, 1000) })
    let detail
    try {
      detail = await getConversation(convId, seq, turnToken)
    } catch {
      idle += 1
      continue
    }
    // A POST may have committed but lost the connection before fetch received either its
    // response header or start frame.  The owned conversation detail is then the only
    // trusted place from which to recover the active logical identity.
    if (!turnToken && detail.turn_status === 'running' && detail.active_turn_token) {
      turnToken = detail.active_turn_token
    }
    const page = selectTurnEventPage(detail, seq, turnToken)
    let progressed = false
    for (const raw of page.events) {
      const evt = normalizeStored(raw)
      if (!evt) continue
      if (evt.seq) seq = evt.seq
      // Backend already filters when given a token; keep this client-side check as a
      // rolling-deploy guard for an older replica that still returns the unfiltered page.
      if (!eventBelongsToTurn(raw, turnToken)) continue
      if (!progressed) yield { type: 'reconnected', seq, data: {} }
      progressed = true
      yield evt
      if (evt.type === 'done' || evt.type === 'error') return
    }
    seq = Math.max(seq, page.cursor)
    // The conversation may already belong to a newer turn in another tab.  Do not keep
    // the obsolete recovery loop alive merely because that different turn is running.
    const requestedStillRunning = detail.turn_status === 'running'
      && (!turnToken || !detail.active_turn_token || detail.active_turn_token === turnToken)
    // 服务端说这一卷没有轮在飞了——不必再空等到 180 秒。
    // 从前只能自己数静默秒数，数到 180 就宣布「没接回来」，而服务端要 600 秒才认尸锁；
    // 缘主照着提示再问一次，撞回一句「方才那一问还在细看」，两条话互相打脸。
    if (!progressed && !requestedStillRunning) {
      yield { type: 'error', seq, data: { message: '這次解讀沒有完成，請重新發送問題。' } }
      return
    }
    idle = progressed ? 0 : idle + 1
  }
  yield { type: 'error', seq, data: { message: '連線中斷，未能恢復這次回答。請稍後重新發送。' } }
}

// 重进时接上仍在飞的轮：后台轮不随连接存活、事件还在长——回放完存量后
// 从最后一个 seq 继续尾随，直到 done/error。刷新/换端不再丢后半段断语。
export async function* tailConversation(convId, after, turnToken = null) {
  yield* resumeAfter(convId, after, turnToken)
}

// 发一条消息，返回事件异步迭代器：{type, seq, data}。
// 流中途断开且未见 done 时，自动转入 ?after=seq 续取。
// ask 模式（仪式交互应答）：带 {askId, askResult} 时 text 可为空串，
// body 依契约附 ask_id / ask_result；done 事件的 data.awaiting 原样透传给消费方。
export async function* sendAndStream(convId, { text, choiceId, askId, askResult, clientView, resumeFrom = 0, signal } = {}) {
  // 断线续取的水位。**绝不能从 0 起步**：POST 到首帧之间断一次网，续取就会从整卷
  // 开头重放——上一轮的断语被逐字打进缘主刚开的这只气泡，撞到上一轮的 done 就收口，
  // 界面还不报错。缘主眼里是「道长把上次的话原样重说了一遍，我刚问的没人理」。
  //
  // 起步值由调用方给（本卷已折出的最大 seq，见 thread.lastEventSeq），
  // 随后服务端的 start 帧会用它自己的水位纠正——以服务端为准。
  let lastSeq = Number(resumeFrom) || 0
  let turnToken = null
  let closed = false
  try {
    const body = { text: text || '' }
    if (choiceId) body.choice_id = choiceId
    if (askId) {
      body.ask_id = askId
      body.ask_result = askResult
    }
    // 缘主这条气泡该显示什么。发给模型的 text 有时是机器载荷（图观摘要、
    // 组件排出的盘），照着渲染就成了「缘主自己打了一整段摘要」。
    if (clientView) body.client_view = clientView
    const res = await sessionFetch(`${BASE}/api/v2/agent/conversations/${encodeURIComponent(convId)}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      // 缘主按了停止键就真的停。**注意这只停搬运，不停轮子**——
      // 后台那一轮照跑照落库，缘主回来还能续上；停的只是「现在别念给我听」。
      signal,
    })
    if (!res.ok || !res.body) {
      await res.json().catch(() => ({}))
      if (res.status === 429) {
        // 对话超额：detail 即大师话术，交给大殿以道长气泡念出，不走报错文案
        yield { type: 'quota', seq: 0, data: { message: '今天的問卦次數已用完，請明天再來。' } }
        return
      }
      if (res.status === 409) {
        // 仪式应答对不上挂起的问（ask_id 不符）：detail 是大师话术，同样由道长亲口说
        yield { type: 'conflict', seq: 0, data: { message: '目前步驟已失效，請重新開始本次問卦。' } }
        return
      }
      yield { type: 'error', seq: 0, data: { message: '這次請求未完成，請稍後再試。' } }
      return
    }
    turnToken = res.headers.get('X-Turn-Token') || null
    for await (const evt of parseSSE(res.body)) {
      // 服务端的起始水位（不落库、不占 seq，只是连接级握手）。以它为准并吞掉——
      // 消费方不需要认识这一帧。
      if (evt.type === 'start') {
        // 服务端权威水位：**无条件采用**，包括往下修正。只向上取的话，
        // 调用方传来一个过大的陈旧值（切卷失败等）会让续取永远取空，
        // 缘主干等三分钟然后收到「没接回这段话」。
        const given = Number(evt.data?.start_seq)
        if (Number.isFinite(given)) lastSeq = given
        if (evt.data?.turn_token) turnToken = String(evt.data.turn_token)
        continue
      }
      if (evt.seq > lastSeq) lastSeq = evt.seq
      if (evt.type === 'done' || evt.type === 'error') closed = true
      yield evt
      if (closed) return
    }
  } catch (err) {
    // 缘主主动停的：**不要转续取**，那等于没停。
    if (err?.name === 'AbortError' || signal?.aborted) return
    // 其余是网络断流 → 落到下方续取
  }
  if (signal?.aborted) return
  if (!closed) yield* resumeAfter(convId, lastSeq, turnToken)
}
