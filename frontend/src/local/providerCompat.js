// 本地模式的模型厂商兼容层。Agent 的 OpenAI 适配器是照千问写的；换成 DeepSeek 时，
// 唯一过不去的是这一条（2026-11 实测 deepseek-flash / V4.1）：
//
//   思考模式下，带 tool_calls 的 assistant 消息在下一次请求里必须原样带回
//   reasoning_content，否则 400「The `reasoning_content` in the thinking mode must be
//   passed back to the API」。
//
// 千问不要求这个，所以适配器解析了思考增量却不回传。这里在网络边界补上：
// 收响应时按 tool_call id 记下那一轮的思考，发请求时补回对应的 assistant 消息。
// 记不全（极少见：例如刷新页面后续跑旧轮）就对这一次请求关思考，宁可浅想也不 400。
//
// 其余字段（数组形态的 content、enable_thinking、thinking_budget、
// max_completion_tokens…）DeepSeek 实测都能接受或忽略，不做改写。

const DEEPSEEK_HOST = 'api.deepseek.com'
const MAX_REMEMBERED = 256
const reasoningByCall = new Map()

export const isDeepSeekUrl = (url) => {
  try { return new URL(String(url)).host === DEEPSEEK_HOST } catch { return false }
}

/** 本地模式接受的 DeepSeek 端点：https://api.deepseek.com（可带 /v1） */
export const isTrustedDeepSeekEndpoint = (value) =>
  /^https:\/\/api\.deepseek\.com(?:\/v1)?\/?$/.test(String(value ?? '').trim().toLowerCase())

function remember(id, reasoning) {
  if (!id) return
  reasoningByCall.set(id, reasoning)
  while (reasoningByCall.size > MAX_REMEMBERED) reasoningByCall.delete(reasoningByCall.keys().next().value)
}

function patchRequestBody(raw) {
  let body
  try { body = JSON.parse(raw) } catch { return raw }
  if (!Array.isArray(body.messages)) return raw
  let missing = false
  for (const msg of body.messages) {
    if (msg?.role !== 'assistant' || !Array.isArray(msg.tool_calls) || !msg.tool_calls.length) continue
    if (typeof msg.reasoning_content === 'string') continue
    const found = msg.tool_calls.map((c) => reasoningByCall.get(c?.id)).find((r) => typeof r === 'string')
    if (found !== undefined) msg.reasoning_content = found
    else missing = true
  }
  if (missing) body.thinking = { type: 'disabled' }
  return JSON.stringify(body)
}

/** 从流式 SSE（或一次性 JSON）里收集本轮思考与 tool_call id。 */
async function harvest(response, streaming) {
  if (!streaming) {
    const data = await response.json().catch(() => null)
    const msg = data?.choices?.[0]?.message
    for (const call of msg?.tool_calls || []) remember(call.id, String(msg.reasoning_content || ''))
    return
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let reasoning = ''
  const ids = []
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      let chunk
      try { chunk = JSON.parse(payload) } catch { continue }
      const delta = chunk?.choices?.[0]?.delta
      if (!delta) continue
      if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content
      for (const call of delta.tool_calls || []) if (call?.id) ids.push(call.id)
    }
  }
  for (const id of ids) remember(id, reasoning)
}

/** 包一层 fetch：只动发往 DeepSeek 的 chat/completions，其余原样放行。 */
export async function compatFetch(baseFetch, input, init = {}) {
  const url = input instanceof Request ? input.url : String(input)
  if (!isDeepSeekUrl(url) || !/\/chat\/completions$/.test(new URL(url).pathname) || typeof init.body !== 'string') {
    return baseFetch(input, init)
  }
  const patched = patchRequestBody(init.body)
  const streaming = (() => { try { return JSON.parse(patched).stream === true } catch { return false } })()
  const response = await baseFetch(input, { ...init, body: patched })
  if (!response.ok || !response.body) return response
  // 一份给适配器原样消费，一份旁路收集思考；旁路出错不影响主流
  const [forAgent, forHarvest] = response.body.tee()
  harvest(new Response(forHarvest), streaming).catch(() => {})
  return new Response(forAgent, { status: response.status, statusText: response.statusText, headers: response.headers })
}
