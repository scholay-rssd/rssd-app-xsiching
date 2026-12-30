// 网站版里的「调模型」：把 Agent 发往模型厂商的请求改走本站的 /api/ai。
//
// 网站版没有自己的后端。站点把 /api/ai/* 转给 RSSD Center，由 Center 核对访客身份和
// 每日次数、决定实际用哪个模型，再转给上游。模型密钥只在服务器上，页面里没有。
//
//   GET  /api/ai/session  发访客 cookie，返回 CSRF 值、今日剩余次数、本站可用的模型
//   POST /api/ai/chat     OpenAI 兼容的 chat completions，流式原样返回
//
// 这里接住 Agent 适配器原本的 fetch(`${baseUrl}/chat/completions`, …)，换成上面两步；
// 响应原样交还，适配器的 SSE 解析和错误处理不用改。
import { noteModelResponse, noteTransportFailure } from '../local/modelFailure.js'

export const SESSION_PATH = '/api/ai/session'
export const CHAT_PATH = '/api/ai/chat'

// 适配器是照千问写的，请求里带着只有千问认的参数（enable_thinking、enable_search、tool_stream、
// 内容块上的 cache_control…）。本站用哪个模型由 Center 决定，别的模型遇到不认识的参数可能直接拒绝，
// 所以只带下面这些通用的字段过去，其余一律不发。
const PASSED = [
  'model', 'messages', 'tools', 'tool_choice', 'parallel_tool_calls',
  'stream', 'stream_options', 'max_completion_tokens', 'max_tokens',
  'temperature', 'top_p', 'stop', 'seed', 'response_format',
]

const plainPart = (part) => {
  if (!part || typeof part !== 'object' || !('cache_control' in part)) return part
  const { cache_control: _dropped, ...rest } = part
  return rest
}

/** 从适配器的请求体里取出通用的那部分。 */
export function portableRequest(body) {
  const out = {}
  for (const name of PASSED) if (body[name] !== undefined) out[name] = body[name]
  if (Array.isArray(out.messages)) {
    out.messages = out.messages.map((message) => (
      Array.isArray(message?.content) ? { ...message, content: message.content.map(plainPart) } : message
    ))
  }
  return out
}

// 这两种 429 等多久都不会好，适配器却会把 429 当成临时故障重试；改成 403 让它直接停。
const FINAL_LIMITS = new Set(['ai_daily_limit', 'ai_site_budget'])

const errorCode = async (response) => {
  try {
    const data = await response.clone().json()
    const code = data?.error?.code ?? data?.code
    return typeof code === 'string' ? code : null
  } catch {
    return null
  }
}

/** baseFetch：浏览器原生的 fetch（window.fetch 在本地模式下已被 localApi 接管，不能用它）。 */
export function createSiteModelFetch(baseFetch) {
  let session = null

  const openSession = () => {
    session = baseFetch(SESSION_PATH, { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) return { failed: response }
        const data = await response.json()
        if (typeof data?.csrf !== 'string' || !data.csrf) throw new TypeError('本站的 AI 服务没有返回会话')
        return data
      })
    // 失败的不留着，下一次请求重新取
    session.catch(() => { session = null })
    return session
  }

  const send = (csrf, payload, signal) => baseFetch(CHAT_PATH, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      accept: payload.stream ? 'text/event-stream' : 'application/json',
      'x-rssd-csrf': csrf,
    },
    body: JSON.stringify(payload),
    signal,
  })

  async function siteModelFetch(input, init = {}) {
    let payload
    try {
      payload = portableRequest(JSON.parse(typeof init.body === 'string' ? init.body : ''))
    } catch {
      throw new TypeError('模型请求格式不对')
    }
    const signal = init.signal || undefined

    try {
      let current = await (session || openSession())
      if (current.failed) {
        session = null
        return noteModelResponse(current.failed)
      }
      let response = await send(current.csrf, payload, signal)
      // 访客 cookie 过期或被清掉：重新取一次会话再发，只重来一次
      if (response.status === 403 && (await errorCode(response)) === 'ai_session_required') {
        current = await openSession()
        if (current.failed) {
          session = null
          return noteModelResponse(current.failed)
        }
        response = await send(current.csrf, payload, signal)
      }
      const noted = await noteModelResponse(response)
      if (noted.status === 429 && FINAL_LIMITS.has(await errorCode(noted))) {
        return new Response(await noted.text(), { status: 403, headers: noted.headers })
      }
      return noted
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error
      noteTransportFailure()
      // 适配器把 TypeError 当成网络错误，会在响应头到来前重试
      throw error instanceof TypeError ? error : new TypeError(String(error?.message || error))
    }
  }

  /** 今日还能问几次；取不到返回 null。给界面提示用，不影响发问。 */
  siteModelFetch.allowance = async () => {
    try {
      const current = await openSession()
      if (current.failed) return null
      return { limit: current.limit, remaining: current.remaining, signedIn: Boolean(current.signedIn) }
    } catch {
      return null
    }
  }
  return siteModelFetch
}

/**
 * 手机应用里的「调模型」：同一个 /api/ai/chat，只是应用不是本站的页面，
 * 不带 cookie 和 CSRF，带的是这位用户登录后拿到的访问令牌（见 app/client.js）。
 * client.authFetch 负责带令牌、令牌过期时刷新；没登录时它应答 401。
 */
export function createClientModelFetch(client) {
  return async function clientModelFetch(input, init = {}) {
    let payload
    try {
      payload = portableRequest(JSON.parse(typeof init.body === 'string' ? init.body : ''))
    } catch {
      throw new TypeError('模型请求格式不对')
    }
    const signal = init.signal || undefined
    try {
      const response = await client.authFetch(CHAT_PATH, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: payload.stream ? 'text/event-stream' : 'application/json',
        },
        body: JSON.stringify(payload),
        signal,
      })
      const noted = await noteModelResponse(response)
      if (noted.status === 429 && FINAL_LIMITS.has(await errorCode(noted))) {
        return new Response(await noted.text(), { status: 403, headers: noted.headers })
      }
      return noted
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error
      noteTransportFailure()
      throw error instanceof TypeError ? error : new TypeError(String(error?.message || error))
    }
  }
}
