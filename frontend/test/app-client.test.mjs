import test from 'node:test'
import assert from 'node:assert/strict'

import { createAppClient, makeVerifier, challengeOf } from '../src/app/client.js'
import { createClientModelFetch, CHAT_PATH } from '../src/site/modelBridge.js'
import { describeModelFailure, takeModelFailure } from '../src/local/modelFailure.js'

const ORIGIN = 'https://site.example'
const REDIRECT = 'xsiching://sign-in'
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const refusal = (status, code) => json({ error: { code, message: code } }, status)
const pair = (n, expiresIn = 3600) => ({ tokenType: 'Bearer', accessToken: `at-${n}`, refreshToken: `rt-${n}`, expiresIn, account: { email: 'a@b.c', identities: [], improve: true } })

function memory(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    get: async (name) => (data.has(name) ? data.get(name) : null),
    set: async (name, value) => { data.set(name, value) },
    remove: async (name) => { data.delete(name) },
  }
}

// 假的站点：handler(path, init) 给应答，记下每一次请求
function setup(handler, { store = memory(), clock = { now: 1_000_000 } } = {}) {
  const calls = []
  const opened = []
  const client = createAppClient({
    origin: ORIGIN,
    clientId: 'xsiching-app',
    redirectUri: REDIRECT,
    store,
    now: () => clock.now,
    open: async (url) => { opened.push(url) },
    fetch: async (url, init = {}) => {
      assert.ok(url.startsWith(ORIGIN + '/api/'), url)
      const path = url.slice(ORIGIN.length)
      const body = init.body ? JSON.parse(init.body) : null
      calls.push({ path, init, body })
      return handler(path, body, init)
    },
  })
  return { client, calls, opened, store, clock }
}

const signedIn = (n = 1, expiresAt = 1_000_000 + 3_600_000) => memory({
  xj_app_tokens: JSON.stringify({ accessToken: `at-${n}`, refreshToken: `rt-${n}`, expiresAt, account: { email: 'a@b.c' } }),
})

test('verifier 只含允许的字符，challenge 是它的 SHA-256', async () => {
  const verifier = makeVerifier()
  assert.match(verifier, /^[A-Za-z0-9\-._~]{64}$/)
  // RFC 7636 附录 B 的例子
  assert.equal(await challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
})

test('登录：打开本站的授权页，回跳后核对 state、用授权码换令牌并先存下来', async () => {
  const { client, calls, opened, store } = setup((path) => {
    assert.equal(path, '/api/account/token')
    return json(pair(1))
  })
  await client.signIn()
  const url = new URL(opened[0])
  assert.equal(url.origin + url.pathname, ORIGIN + '/account/authorize/')
  assert.equal(url.searchParams.get('client_id'), 'xsiching-app')
  assert.equal(url.searchParams.get('redirect_uri'), REDIRECT)
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  const pending = JSON.parse(store.data.get('xj_app_sign_in'))
  assert.equal(url.searchParams.get('code_challenge'), await challengeOf(pending.verifier))

  assert.equal(await client.complete('https://elsewhere.example/?code=x'), false)
  assert.equal(await client.complete(`${REDIRECT}?code=c-1&state=${url.searchParams.get('state')}`), true)
  assert.deepEqual(calls[0].body, { grantType: 'authorization_code', code: 'c-1', codeVerifier: pending.verifier, clientId: 'xsiching-app', redirectUri: REDIRECT })
  assert.equal(calls[0].init.headers.authorization, undefined)
  assert.equal(client.getState().signedIn, true)
  assert.equal(client.getState().account.email, 'a@b.c')
  assert.equal(JSON.parse(store.data.get('xj_app_tokens')).refreshToken, 'rt-1')
  assert.equal(store.data.has('xj_app_sign_in'), false)
})

test('回跳的 state 对不上：不换令牌；用户取消：不算出错，仍未登录', async () => {
  const wrong = setup(() => assert.fail('不该发请求'))
  await wrong.client.signIn()
  await assert.rejects(wrong.client.complete(`${REDIRECT}?code=c&state=other`), { code: 'account_state' })
  assert.equal(wrong.client.getState().signedIn, false)

  const denied = setup(() => assert.fail('不该发请求'))
  await denied.client.signIn()
  const state = new URL(denied.opened[0]).searchParams.get('state')
  assert.equal(await denied.client.complete(`${REDIRECT}?error=access_denied&state=${state}`), true)
  assert.equal(denied.client.getState().signedIn, false)
})

test('带令牌调接口；没登录时应答 401，不发请求', async () => {
  const out = setup(() => assert.fail('不该发请求'))
  const response = await out.client.authFetch('/api/ai/session')
  assert.equal(response.status, 401)
  assert.equal((await response.json()).error.code, 'account_sign_in_required')

  const { client, calls } = setup(() => json({ limit: 30, remaining: 12, signedIn: true }), { store: signedIn() })
  assert.deepEqual(await client.allowance(), { limit: 30, remaining: 12 })
  assert.equal(calls[0].init.headers.authorization, 'Bearer at-1')
  assert.equal(calls[0].init.credentials, undefined)
})

test('访问令牌快到期时先刷新；同时来的请求共用一次刷新', async () => {
  let refreshes = 0
  const { client, calls, store } = setup(async (path, body) => {
    if (path === '/api/account/token') {
      refreshes += 1
      assert.deepEqual(body, { grantType: 'refresh_token', refreshToken: 'rt-1', clientId: 'xsiching-app' })
      await new Promise((resolve) => setTimeout(resolve, 5))
      return json(pair(2))
    }
    return json({ ok: true })
  }, { store: signedIn(1, 1_000_000 + 30_000) })
  await Promise.all([client.authFetch('/api/account/me'), client.authFetch('/api/ai/session')])
  assert.equal(refreshes, 1)
  assert.deepEqual(calls.filter((call) => call.path !== '/api/account/token').map((call) => call.init.headers.authorization), ['Bearer at-2', 'Bearer at-2'])
  assert.equal(JSON.parse(store.data.get('xj_app_tokens')).refreshToken, 'rt-2')
})

test('令牌被拒（account_token_invalid）：刷新一次再发，只重来一次', async () => {
  const { client, calls } = setup((path, body, init) => {
    if (path === '/api/account/token') return json(pair(2))
    return init.headers.authorization === 'Bearer at-1' ? refusal(401, 'account_token_invalid') : json({ account: { email: 'a@b.c' }, client: { id: 'xsiching-app' } })
  }, { store: signedIn() })
  const response = await client.authFetch('/api/account/me')
  assert.equal(response.status, 200)
  assert.deepEqual(calls.map((call) => call.path), ['/api/account/me', '/api/account/token', '/api/account/me'])
})

test('刷新令牌已失效：这次登录结束，清掉本机的令牌', async () => {
  const { client, store } = setup((path) => (path === '/api/account/token' ? refusal(400, 'account_grant_invalid') : refusal(401, 'account_token_invalid')), { store: signedIn() })
  const response = await client.authFetch('/api/ai/chat', { method: 'POST' })
  assert.equal(response.status, 401)
  assert.equal(client.getState().signedIn, false)
  assert.equal(store.data.has('xj_app_tokens'), false)
})

test('刷新的应答丢在路上：令牌留着，下次照旧拿它再要', async () => {
  let attempts = 0
  const { client, store } = setup((path) => {
    if (path !== '/api/account/token') return json({ ok: true })
    attempts += 1
    if (attempts === 1) throw new TypeError('network')
    return json(pair(2))
  }, { store: signedIn(1, 0) })
  await assert.rejects(client.authFetch('/api/account/me'), TypeError)
  assert.equal(client.getState().signedIn, true)
  assert.equal(JSON.parse(store.data.get('xj_app_tokens')).refreshToken, 'rt-1')
  assert.equal((await client.authFetch('/api/account/me')).status, 200)
  assert.equal(attempts, 2)
})

test('退出：吊销刷新令牌并清掉本机；注销账号：带密码，成功后同样清掉', async () => {
  const out = setup(() => json({ revoked: true }), { store: signedIn() })
  await out.client.signOut()
  assert.deepEqual(out.calls[0].body, { refreshToken: 'rt-1' })
  assert.equal(out.calls[0].path, '/api/account/token/revoke')
  assert.equal(out.store.data.has('xj_app_tokens'), false)

  const gone = setup((path) => (path === '/api/account/delete' ? json({ deleted: true, signedIn: false, account: null }) : assert.fail(path)), { store: signedIn() })
  await gone.client.deleteAccount('secret-pass')
  assert.deepEqual(gone.calls[0].body, { password: 'secret-pass' })
  assert.equal(gone.calls[0].init.headers.authorization, 'Bearer at-1')
  assert.equal(gone.client.getState().signedIn, false)

  const wrong = setup(() => refusal(403, 'account_wrong_password'), { store: signedIn() })
  await assert.rejects(wrong.client.deleteAccount('nope'), { code: 'account_wrong_password' })
  assert.equal(wrong.client.getState().signedIn, true)
})

const ask = (fetch) => fetch('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', {
  method: 'POST',
  headers: { authorization: 'Bearer miniapp-platform-quota', 'content-type': 'application/json' },
  body: JSON.stringify({ model: 'qwen3.7-flash', stream: true, enable_thinking: true, messages: [{ role: 'user', content: '问' }] }),
})

test('应用里的对话：发本站的 /api/ai/chat，带登录令牌，不带占位密钥、cookie 和千问专有参数', async () => {
  const { client, calls } = setup(() => new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }), { store: signedIn() })
  const response = await ask(createClientModelFetch(client))
  assert.equal(await response.text(), 'data: [DONE]\n\n')
  assert.equal(calls[0].path, CHAT_PATH)
  assert.equal(calls[0].init.headers.authorization, 'Bearer at-1')
  assert.equal(calls[0].init.headers['x-rssd-csrf'], undefined)
  assert.equal(calls[0].init.credentials, undefined)
  assert.deepEqual(Object.keys(calls[0].body).sort(), ['messages', 'model', 'stream'])
})

test('应用里的对话：每日次数用完改成 403 不让重试；没登录时说「重新登录」', async () => {
  const limited = setup(() => refusal(429, 'ai_daily_limit'), { store: signedIn() })
  assert.equal((await ask(createClientModelFetch(limited.client))).status, 403)
  assert.match(describeModelFailure(takeModelFailure(), { site: true, app: true }), /自己的模型密钥/)

  const out = setup(() => assert.fail('不该发请求'))
  assert.equal((await ask(createClientModelFetch(out.client))).status, 401)
  assert.match(describeModelFailure(takeModelFailure(), { site: true, app: true }), /重新登录/)
})

test('本机的存储读不出来：当作没登录，不卡在「读取中」', async () => {
  const broken = { get: async () => { throw new Error('keychain') }, set: async () => {}, remove: async () => {} }
  const { client } = setup(() => assert.fail('不该发请求'), { store: broken })
  await client.load()
  assert.deepEqual({ status: client.getState().status, signedIn: client.getState().signedIn }, { status: 'ready', signedIn: false })
})
