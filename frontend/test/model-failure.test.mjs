import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  describeModelFailure,
  noteModelResponse,
  takeModelFailure,
  trackModelFetch,
} from '../src/local/modelFailure.js'

const jsonError = (status, error) =>
  new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } })

test('失败的响应记下状态码与错误码，且原样交还错误体', async () => {
  takeModelFailure()
  const res = await noteModelResponse(jsonError(401, { code: 'invalid_api_key', message: 'Incorrect API key provided.' }))
  assert.equal(res.status, 401)
  assert.equal((await res.json()).error.code, 'invalid_api_key')
  assert.deepEqual(takeModelFailure(), { status: 401, code: 'invalid_api_key' })
  assert.equal(takeModelFailure(), null, '取一次即清')
})

test('DeepSeek 用 type 而不是 code 也认得', async () => {
  await noteModelResponse(jsonError(401, { type: 'authentication_error', message: 'Authentication Fails' }))
  assert.deepEqual(takeModelFailure(), { status: 401, code: 'authentication_error' })
})

test('重试成功会清掉之前的失败', async () => {
  await noteModelResponse(jsonError(429, { code: 'Throttling' }))
  await noteModelResponse(new Response('data: [DONE]\n\n', { status: 200 }))
  assert.equal(takeModelFailure(), null)
})

test('连不上记为 transport，用户中止不算失败', async () => {
  takeModelFailure()
  const down = trackModelFetch(() => Promise.reject(new TypeError('Failed to fetch')))
  await assert.rejects(down('https://x/chat/completions'))
  assert.deepEqual(takeModelFailure(), { status: 0, code: 'transport' })

  const aborted = trackModelFetch(() => Promise.reject(new DOMException('aborted', 'AbortError')))
  await assert.rejects(aborted('https://x/chat/completions'))
  assert.equal(takeModelFailure(), null)
})

test('APP：密钥错、欠费、模型不对、限流各有说法，认不出的交给调用方', () => {
  assert.match(describeModelFailure({ status: 401, code: 'invalid_api_key' }), /拒绝了这把 API Key/)
  assert.match(describeModelFailure({ status: 400, code: 'Arrearage' }), /欠费或余额不足/)
  assert.match(describeModelFailure({ status: 402, code: null }), /欠费或余额不足/)
  assert.match(describeModelFailure({ status: 404, code: 'model_not_found' }), /模型名不对/)
  assert.match(describeModelFailure({ status: 429, code: null }), /太频繁/)
  assert.match(describeModelFailure({ status: 0, code: 'transport' }), /检查网络/)
  assert.equal(describeModelFailure({ status: 500, code: 'InternalError' }), null)
  assert.equal(describeModelFailure(null), null)
})

test('微应用：转发端点的错误码优先，自带密钥被拒给出改用代付的出路', () => {
  const opts = { miniapp: true }
  assert.match(describeModelFailure({ status: 403, code: 'ai_daily_limit' }, opts), /免费次数用完.*自己的千问或 DeepSeek 密钥/)
  assert.match(describeModelFailure({ status: 403, code: 'ai_site_budget' }, opts), /额度用完/)
  assert.match(describeModelFailure({ status: 401, code: 'platform_auth_failed' }, opts), /linux\.do 的授权没有通过/)
  assert.match(describeModelFailure({ status: 503, code: 'platform_auth_unavailable' }, opts), /暂时验不了/)
  assert.match(describeModelFailure({ status: 403, code: 'service_unavailable' }, opts), /还没开张/)
  assert.match(describeModelFailure({ status: 403, code: 'ai_own_key_disabled' }, opts), /暂时不能用自己的密钥/)
  assert.match(describeModelFailure({ status: 403, code: 'ai_own_key_endpoint' }, opts), /模型地址道观不支持/)
  assert.match(describeModelFailure({ status: 401, code: 'ai_own_key_rejected' }, opts), /改用道观的每日次数/)
  assert.match(describeModelFailure({ status: 502, code: 'ai_upstream_error' }, opts), /开不了口/)
  // 厂商自己的错误码（自带密钥时原样回来）仍然认得
  assert.match(describeModelFailure({ status: 401, code: 'invalid_api_key' }, opts), /改用道观的每日次数/)
  assert.match(describeModelFailure({ status: 404, code: null }, opts), /还没开张/)
  assert.match(describeModelFailure({ status: 0, code: 'transport' }, opts), /转发服务/)
  // 微应用的错误码在 APP 里不会出现，也不该被当成别的说法
  assert.doesNotMatch(describeModelFailure({ status: 403, code: 'ai_daily_limit' }) || '', /免费次数/)
})
