// 微应用里的「调模型」：把 Agent 发往千问 / DeepSeek 的 fetch 改走平台的 HTTP 通道。
//
// 平台只允许调 manifest 里声明的端点、请求头只能是 manifest 写死的常量（不能带
// Authorization），所以浏览器里的道长没法直连模型厂商。这里接住 Agent 适配器原本的
//
//   fetch(`${baseUrl}/chat/completions`, { headers: { authorization: `Bearer ${key}` }, body })
//
// 改成 sdk.http.stream('chat', { json: { payload, api_key?, base_url? } })，发给我们自己的
// 转发端点（backend/app/routers/miniapp.py）。用户自己填了密钥就连同 base_url 一起带上；
// 没填（密钥位是 PLATFORM_KEY 占位）就不带，由服务器用代付额度。响应的字节流原样
// 包回一个 Response，适配器的 SSE 解析、重试、错误处理一行不用改。
import { PLATFORM_KEY } from '../local/config.js'
import { noteModelResponse, noteTransportFailure } from '../local/modelFailure.js'
import { getPlatform } from './platform.js'

export const CHAT_ENDPOINT = 'chat'
const NULL_BODY_STATUS = new Set([101, 204, 205, 304])

export async function platformModelFetch(input, init = {}) {
  const { sdk } = getPlatform()
  const url = input instanceof Request ? input.url : String(input)
  const match = url.match(/^(https:\/\/[^?#]+?)\/chat\/completions\/?(?:[?#].*)?$/)
  if (!match) throw new TypeError('微应用里只能调用模型对话接口')

  const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined))
  const key = (headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim()
  let payload
  try {
    payload = JSON.parse(typeof init.body === 'string' ? init.body : '')
  } catch {
    throw new TypeError('模型请求格式不对')
  }

  const body = { payload }
  if (key && key !== PLATFORM_KEY) {
    body.api_key = key
    body.base_url = match[1]
  }

  let res
  try {
    res = await sdk.http.stream(CHAT_ENDPOINT, { json: body, signal: init.signal || undefined })
  } catch (error) {
    if (init.signal?.aborted || error?.name === 'AbortError') {
      throw new DOMException('The operation was aborted.', 'AbortError')
    }
    noteTransportFailure()
    // 适配器把 TypeError 视作网络错误、会在响应头到来前重试；这里同样抛 TypeError
    throw new TypeError(`模型转发不可用：${String(error?.code || error?.message || error).slice(0, 80)}`)
  }

  const out = new Headers()
  for (const [name, value] of Object.entries(res.headers || {})) out.set(name, value)
  const status = Number(res.status) || 502
  if (NULL_BODY_STATUS.has(status)) {
    await res.body?.cancel?.().catch(() => {})
    return new Response(null, { status, headers: out })
  }
  // 失败时记下错误码，回合失败时由 localApi 翻译给缘主（见 local/modelFailure.js）
  return noteModelResponse(new Response(res.body, { status, headers: out }))
}
