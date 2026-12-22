import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FINAL_LIMITS, relayRequest } from '../src/miniapp/relayRequest.js'

const adapterBody = {
  model: 'qwen-plus',
  stream: true,
  enable_thinking: true,
  tool_stream: true,
  messages: [{ role: 'user', content: [{ type: 'text', text: '问一卦', cache_control: { type: 'ephemeral' } }] }],
  tools: [{ type: 'function', function: { name: 'cast' } }],
}

test('代付：请求体就是对话请求本身，只带通用的字段', () => {
  const body = relayRequest(adapterBody, null, 'https://dashscope.aliyuncs.com/compatible-mode/v1')
  assert.deepEqual(Object.keys(body).sort(), ['messages', 'model', 'stream', 'tools'])
  assert.deepEqual(body.messages[0].content[0], { type: 'text', text: '问一卦' })
  // 不再包一层 payload，也不带密钥相关的字段
  assert.equal('payload' in body, false)
  assert.equal('api_key' in body, false)
  assert.equal('base_url' in body, false)
})

test('自带密钥：原样带上请求，密钥和厂商地址是顶层字段', () => {
  const body = relayRequest(adapterBody, 'sk-user', 'https://api.deepseek.com/v1/')
  assert.equal(body.api_key, 'sk-user')
  assert.equal(body.base_url, 'https://api.deepseek.com/v1')
  assert.equal(body.enable_thinking, true)
  assert.equal(body.model, 'qwen-plus')
  assert.equal(body.messages, adapterBody.messages)
})

test('清单里的转发接口是本站给论坛用户的那条路，等多久都不会好的 429 不该重试', () => {
  const manifest = JSON.parse(readFileSync(new URL('../miniapp/manifest.json', import.meta.url), 'utf8'))
  assert.deepEqual(manifest.endpoints.chat, {
    url: '${MINI_APP_API_ORIGIN}/api/ai/platform/linuxdo/chat',
    method: 'POST',
    auth: 'platform',
  })
  assert.deepEqual([...FINAL_LIMITS].sort(), ['ai_daily_limit', 'ai_site_budget'])
})
