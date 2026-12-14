import test from 'node:test'
import assert from 'node:assert/strict'

import { createSiteModelFetch, portableRequest, CHAT_PATH, SESSION_PATH } from '../src/site/modelBridge.js'
import { describeModelFailure, takeModelFailure } from '../src/local/modelFailure.js'

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json' },
})
const refusal = (status, code) => json({ error: { code, message: code } }, status)
const session = (csrf = 'csrf-1') => json({ csrf, limit: 3, remaining: 2, signedIn: false, models: ['m'], defaultModel: 'm' })

// 假的站点：按顺序应答 /api/ai/chat，记下每一次请求
function site(chatAnswers, { sessions = [session()] } = {}) {
  const calls = []
  const fetch = async (url, init = {}) => {
    calls.push({ url, init })
    if (url === SESSION_PATH) return sessions.length > 1 ? sessions.shift() : sessions[0].clone()
    assert.equal(url, CHAT_PATH)
    return chatAnswers.shift()
  }
  return { calls, fetch }
}

const ask = (fetch, body = {}) => fetch('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', {
  method: 'POST',
  headers: { authorization: 'Bearer placeholder', 'content-type': 'application/json' },
  body: JSON.stringify({ model: 'qwen3.7-flash', stream: true, messages: [{ role: 'user', content: '问' }], ...body }),
})

test('对话请求改发本站的 /api/ai/chat，带 CSRF，不带密钥和千问专有参数', async () => {
  const { calls, fetch } = site([new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })])
  const response = await ask(createSiteModelFetch(fetch), { enable_thinking: true, thinking_budget: 1024, enable_search: false, tool_stream: false, max_completion_tokens: 900 })
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'data: [DONE]\n\n')
  assert.deepEqual(calls.map((call) => call.url), [SESSION_PATH, CHAT_PATH])
  const chat = calls[1].init
  assert.equal(chat.headers['x-rssd-csrf'], 'csrf-1')
  assert.equal(chat.headers.authorization, undefined)
  assert.equal(chat.credentials, 'same-origin')
  const sent = JSON.parse(chat.body)
  assert.equal(sent.enable_thinking, undefined)
  assert.equal(sent.thinking_budget, undefined)
  assert.deepEqual(Object.keys(sent).sort(), ['max_completion_tokens', 'messages', 'model', 'stream'])
  assert.equal(sent.max_completion_tokens, 900)
  assert.equal(sent.stream, true)
})

test('会话只取一次；访客 cookie 失效时重取一次再发', async () => {
  const ok = () => new Response('{}', { headers: { 'content-type': 'application/json' } })
  const { calls, fetch } = site([ok(), refusal(403, 'ai_session_required'), ok()], { sessions: [session('a'), session('b'), session('b')] })
  const bridge = createSiteModelFetch(fetch)
  await ask(bridge)
  const second = await ask(bridge)
  assert.equal(second.status, 200)
  assert.deepEqual(calls.map((call) => call.url), [SESSION_PATH, CHAT_PATH, CHAT_PATH, SESSION_PATH, CHAT_PATH])
  assert.equal(calls[4].init.headers['x-rssd-csrf'], 'b')
  assert.equal(takeModelFailure(), null)
})

test('今天的次数用完：不让适配器重试，并对访客说清楚', async () => {
  const { fetch } = site([refusal(429, 'ai_daily_limit')])
  const response = await ask(createSiteModelFetch(fetch))
  assert.equal(response.status, 403)
  assert.equal((await response.json()).error.code, 'ai_daily_limit')
  const failure = takeModelFailure()
  assert.deepEqual(failure, { status: 429, code: 'ai_daily_limit' })
  assert.match(describeModelFailure(failure, { site: true }), /今天的次数用完了/)
})

test('限速仍是 429，留给适配器稍后重试', async () => {
  const { fetch } = site([refusal(429, 'ai_rate_limited')])
  assert.equal((await ask(createSiteModelFetch(fetch))).status, 429)
  takeModelFailure()
})

test('站点没开 AI 服务时，会话请求的拒绝原样交还', async () => {
  const { calls, fetch } = site([], { sessions: [refusal(403, 'service_unavailable')] })
  const response = await ask(createSiteModelFetch(fetch))
  assert.equal(response.status, 403)
  assert.equal(calls.length, 1)
  assert.match(describeModelFailure(takeModelFailure(), { site: true }), /还没有开张/)
})

test('连不上时抛 TypeError，并记为连接失败', async () => {
  const bridge = createSiteModelFetch(async () => { throw new Error('offline') })
  await assert.rejects(() => ask(bridge), TypeError)
  assert.match(describeModelFailure(takeModelFailure(), { site: true }), /连不上道观的服务/)
})

test('网站版的说法里不提密钥', () => {
  for (const failure of [{ status: 401, code: 'ai_upstream_rejected' }, { status: 502, code: null }, { status: 404, code: null }]) {
    assert.doesNotMatch(describeModelFailure(failure, { site: true }), /密钥|Key|钥匙/)
  }
})

test('剩余次数取自会话', async () => {
  const { fetch } = site([])
  assert.deepEqual(await createSiteModelFetch(fetch).allowance(), { limit: 3, remaining: 2, signedIn: false })
})

test('内容块上的 cache_control 不带过去，其余内容原样', () => {
  const picture = { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
  const sent = portableRequest({
    model: 'x',
    messages: [
      { role: 'system', content: [{ type: 'text', text: '规矩', cache_control: { type: 'ephemeral' } }] },
      { role: 'user', content: [{ type: 'text', text: '看图' }, picture] },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '结果' },
    ],
    tools: [{ type: 'function', function: { name: 'f', parameters: { type: 'object' } } }],
    preserve_thinking: false,
  })
  assert.deepEqual(sent.messages[0].content, [{ type: 'text', text: '规矩' }])
  assert.deepEqual(sent.messages[1].content[1], picture)
  assert.equal(sent.messages[2].tool_calls[0].id, 'c1')
  assert.equal(sent.messages[3].tool_call_id, 'c1')
  assert.equal(sent.tools.length, 1)
  assert.equal(sent.preserve_thinking, undefined)
})
