import test from 'node:test'
import assert from 'node:assert/strict'
import { accountName, createAccountClient, platformStart, takeSignInError } from '../src/site/account.js'

// 一个照 docs/app-sites.md 应答的小服务端：一个账号，访客 cookie 用一个开关代替。
function server({ off = false, registration = true, emailCodes = false } = {}) {
  const calls = []
  const state = { accounts: new Map(), signedIn: null, csrf: 'csrf-1', sessionLost: false, codes: new Map() }
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const refuse = (status, code, message) => reply(status, { error: { code, message } })
  const fetchImpl = async (url, init = {}) => {
    const route = String(url).replace('/api/account/', ''), body = init.body ? JSON.parse(init.body) : null
    calls.push([init.method || 'GET', route, body, init.headers?.['x-rssd-csrf']])
    if (off) return refuse(403, 'service_unavailable', 'Service unavailable')
    if (route === 'session') {
      if (state.sessionLost) { state.sessionLost = false; state.csrf = 'csrf-2' }
      return reply(200, { csrf: state.csrf, signedIn: Boolean(state.signedIn), account: state.signedIn ? { email: state.signedIn } : null, registration, emailCodes })
    }
    if (init.headers['x-rssd-csrf'] !== state.csrf || state.sessionLost) return refuse(403, 'account_session_required', '请刷新页面后重试')
    if (route === 'email-code') {
      if (!emailCodes) return refuse(403, 'account_email_codes_off', '本站暂不发送邮件验证码')
      state.codes.set(body.purpose + ':' + body.email, '123456')
      return reply(201, { sent: true, expiresIn: 900 })
    }
    if (route === 'register') {
      if (emailCodes && state.codes.get('register:' + body.email) !== body.code) return refuse(403, 'account_email_code_invalid', '验证码不正确或已过期')
      if (state.accounts.has(body.email)) return refuse(409, 'account_email_taken', '这个邮箱已经注册，请直接登录')
      state.accounts.set(body.email, body.password); state.signedIn = body.email
      return reply(201, { signedIn: true, account: { email: body.email } })
    }
    if (route === 'sign-in') {
      if (state.accounts.get(body.email) !== body.password) return refuse(401, 'account_sign_in_failed', '邮箱或密码不正确')
      state.signedIn = body.email
      return reply(201, { signedIn: true, account: { email: body.email } })
    }
    if (route === 'sign-out') { state.signedIn = null; return reply(201, { signedIn: false, account: null }) }
    if (route === 'password') {
      if (state.accounts.get(state.signedIn) !== body.current) return refuse(403, 'account_wrong_password', '当前密码不正确')
      state.accounts.set(state.signedIn, body.password)
      return reply(201, { signedIn: true, account: { email: state.signedIn } })
    }
    if (route === 'delete') {
      if (!state.signedIn) return refuse(401, 'account_sign_in_required', '请先登录')
      if (state.accounts.get(state.signedIn) !== body.password) return refuse(403, 'account_wrong_password', '密码不正确')
      state.accounts.delete(state.signedIn); state.signedIn = null
      return reply(201, { deleted: true, signedIn: false, account: null })
    }
    if (route === 'password/reset' && body.email) {
      if (state.codes.get('reset:' + body.email) !== body.code) return refuse(403, 'account_email_code_invalid', '验证码不正确或已过期')
      state.accounts.set(body.email, body.password); state.signedIn = null
      return reply(201, { signedIn: false, account: null })
    }
    if (route === 'password/reset') {
      if (body.code !== 'rssd_reset_ok') return refuse(403, 'account_reset_code_invalid', '重置码无效或已过期')
      state.accounts.set('reader@mail.example', body.password); state.signedIn = null
      return reply(201, { signedIn: false, account: null })
    }
    return refuse(404, 'not_found', 'Not found')
  }
  return { fetchImpl, calls, state }
}

test('注册后即为已登录，退出、再登录，状态随之变化并通知界面', async () => {
  const { fetchImpl, calls } = server(), account = createAccountClient(fetchImpl)
  let notified = 0
  account.subscribe(() => { notified += 1 })
  assert.equal(account.getState().status, 'loading')
  assert.deepEqual(await account.load(), { status: 'ready', signedIn: false, email: null, identities: [], registration: true, emailCodes: false, providers: [] })
  await account.register('reader@mail.example', 'long enough')
  assert.deepEqual(account.getState(), { status: 'ready', signedIn: true, email: 'reader@mail.example', identities: [], registration: true, emailCodes: false, providers: [] })
  // 每个改动都带着会话给的 CSRF 值
  assert.deepEqual(calls.at(-1), ['POST', 'register', { email: 'reader@mail.example', password: 'long enough' }, 'csrf-1'])
  await account.signOut()
  assert.equal(account.getState().signedIn, false)
  await account.signIn('reader@mail.example', 'long enough')
  assert.equal(account.getState().email, 'reader@mail.example')
  assert.equal(notified, 4)
  // 会话只取一次
  assert.equal(calls.filter(([, route]) => route === 'session').length, 1)
})

test('服务端拒绝时，把它的说法和代码原样交给界面，状态不变', async () => {
  const { fetchImpl } = server(), account = createAccountClient(fetchImpl)
  await account.register('reader@mail.example', 'long enough')
  await account.signOut()
  await assert.rejects(account.signIn('reader@mail.example', 'wrong'), (error) => {
    assert.equal(error.code, 'account_sign_in_failed'); assert.equal(error.message, '邮箱或密码不正确'); assert.equal(error.status, 401)
    return true
  })
  assert.equal(account.getState().signedIn, false)
  await assert.rejects(account.register('reader@mail.example', 'long enough'), { code: 'account_email_taken' })
  await account.signIn('reader@mail.example', 'long enough')
  await assert.rejects(account.changePassword('wrong', 'another one'), { code: 'account_wrong_password' })
  assert.equal(account.getState().signedIn, true)
  await account.changePassword('long enough', 'another one')
  assert.equal(account.getState().signedIn, true)
  await assert.rejects(account.resetPassword('rssd_reset_no', 'a third one'), { code: 'account_reset_code_invalid' })
  await account.resetPassword('rssd_reset_ok', 'a third one')
  assert.deepEqual(account.getState(), { status: 'ready', signedIn: false, email: null, identities: [], registration: true, emailCodes: false, providers: [] })
})

test('访客 cookie 失效时重新取一次会话再发，只重来一次', async () => {
  const { fetchImpl, calls, state } = server(), account = createAccountClient(fetchImpl)
  await account.register('reader@mail.example', 'long enough')
  await account.signOut()
  state.sessionLost = true
  await account.signIn('reader@mail.example', 'long enough')
  assert.equal(account.getState().signedIn, true)
  assert.deepEqual(calls.slice(-3).map(([method, route, , csrf]) => [method, route, csrf]),
    [['POST', 'sign-in', 'csrf-1'], ['GET', 'session', undefined], ['POST', 'sign-in', 'csrf-2']])
})

test('本站没开账号服务、或暂时连不上，各有各的状态，都不算已登录', async () => {
  const off = createAccountClient(server({ off: true }).fetchImpl)
  assert.equal((await off.load()).status, 'off')
  await assert.rejects(off.signIn('reader@mail.example', 'long enough'), { code: 'account_unavailable' })
  // 站点还没配转发：静态服务器答 404 的 HTML
  const missing = createAccountClient(async () => new Response('<html>404</html>', { status: 404, headers: { 'content-type': 'text/html' } }))
  assert.equal((await missing.load()).status, 'off')
  let down = true
  const flaky = createAccountClient(async (url, init) => { if (down) throw new TypeError('fetch failed'); return server().fetchImpl(url, init) })
  assert.equal((await flaky.load()).status, 'error')
  down = false
  assert.equal((await flaky.reload()).status, 'ready')
  // 关闭注册的站点照实告诉界面
  assert.equal((await createAccountClient(server({ registration: false }).fetchImpl).load()).registration, false)
})

test('客户端应用的登录请求：问清是谁、同意后拿回跳地址，都不改动登录状态', async () => {
  const calls = []
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const account = createAccountClient(async (url, init = {}) => {
    const route = String(url).replace('/api/account/', '')
    calls.push([route, init.body ? JSON.parse(init.body) : null, init.headers?.['x-rssd-csrf']])
    if (route === 'session') return reply(200, { csrf: 'csrf-1', signedIn: true, account: { email: 'reader@mail.example' }, registration: true })
    if (route === 'authorize/check') return JSON.parse(init.body).clientId === 'ime' ? reply(201, { client: { id: 'ime', name: '输入法' }, signedIn: true, account: { email: 'reader@mail.example' } }) : reply(400, { error: { code: 'account_client_unknown', message: '这个应用没有在本站登记' } })
    return reply(201, { callback: 'xsime://sign-in?code=rssd_code_x&state=s' })
  })
  await account.load()
  const request = { clientId: 'ime', redirectUri: 'xsime://sign-in', codeChallenge: 'c'.repeat(43), codeChallengeMethod: 'S256', state: 'state-0123456789' }
  assert.deepEqual((await account.authorizeCheck(request)).client, { id: 'ime', name: '输入法' })
  assert.deepEqual(await account.authorize(request), { callback: 'xsime://sign-in?code=rssd_code_x&state=s' })
  // 拿授权码的应答里没有登录状态，页面仍然是已登录
  assert.deepEqual(account.getState(), { status: 'ready', signedIn: true, email: 'reader@mail.example', identities: [], registration: true, emailCodes: false, providers: [] })
  assert.deepEqual(calls.at(-1), ['authorize', request, 'csrf-1'])
  await assert.rejects(account.authorizeCheck({ ...request, clientId: 'other' }), { code: 'account_client_unknown' })
})

test('开了邮箱验证码：先寄码，注册和找回密码都带上它', async () => {
  const { fetchImpl, calls, state } = server({ emailCodes: true }), account = createAccountClient(fetchImpl)
  assert.equal((await account.load()).emailCodes, true)
  await assert.rejects(account.register('reader@mail.example', 'long enough', '000000'), { code: 'account_email_code_invalid' })
  assert.deepEqual(await account.sendCode('reader@mail.example', 'register'), { sent: true, expiresIn: 900 })
  assert.deepEqual(calls.at(-1), ['POST', 'email-code', { email: 'reader@mail.example', purpose: 'register' }, 'csrf-1'])
  await account.register('reader@mail.example', 'long enough', '123456')
  assert.deepEqual(calls.at(-1)[2], { email: 'reader@mail.example', password: 'long enough', code: '123456' })
  assert.equal(account.getState().signedIn, true)
  await account.sendCode('reader@mail.example', 'reset')
  await account.resetPasswordByMail('reader@mail.example', '123456', 'another one')
  assert.deepEqual(calls.at(-1)[2], { email: 'reader@mail.example', code: '123456', password: 'another one' })
  assert.equal(account.getState().signedIn, false)
  assert.equal(state.accounts.get('reader@mail.example'), 'another one')
})

test('没开邮箱验证码：注册不带 code 字段，寄码会被拒绝', async () => {
  const { fetchImpl, calls } = server(), account = createAccountClient(fetchImpl)
  await account.load()
  await account.register('reader@mail.example', 'long enough', undefined)
  assert.deepEqual(calls.at(-1)[2], { email: 'reader@mail.example', password: 'long enough' })
  await assert.rejects(account.sendCode('x@mail.example', 'register'), { code: 'account_email_codes_off' })
})

test('注销账号要再输密码；成功后即为未登录，这个邮箱也登不进了', async () => {
  const { fetchImpl, calls } = server(), account = createAccountClient(fetchImpl)
  await account.register('reader@mail.example', 'long enough')
  await assert.rejects(account.deleteAccount('wrong'), (error) => error.code === 'account_wrong_password')
  assert.equal(account.getState().signedIn, true)
  await account.deleteAccount('long enough')
  assert.deepEqual(calls.at(-1), ['POST', 'delete', { password: 'long enough' }, 'csrf-1'])
  assert.deepEqual(account.getState(), { status: 'ready', signedIn: false, email: null, identities: [], registration: true, emailCodes: false, providers: [] })
  await assert.rejects(account.signIn('reader@mail.example', 'long enough'), (error) => error.code === 'account_sign_in_failed')
})

// 第三方登录：站点报了 providers 时的会话，账号可以没有邮箱。
function platformServer({ account = null, fresh = true } = {}) {
  const calls = [], state = { account, fresh }
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetchImpl = async (url, init = {}) => {
    const route = String(url).replace('/api/account/', ''), body = init.body ? JSON.parse(init.body) : null
    calls.push([init.method || 'GET', route, body])
    if (route === 'session') return reply(200, { csrf: 'c', signedIn: Boolean(state.account), account: state.account, registration: true, emailCodes: false, providers: ['linuxdo', 'unheard-of'] })
    if (route === 'credentials') {
      if (state.account.email) return reply(409, { error: { code: 'account_credentials_set', message: '这个账号已经有邮箱和密码' } })
      state.account = { ...state.account, email: body.email }
      return reply(201, { signedIn: true, account: state.account })
    }
    if (route === 'delete') {
      if (!state.fresh) return reply(403, { error: { code: 'account_reauth_required', message: '请先重新登录一次，再注销账号' } })
      state.account = null
      return reply(201, { deleted: true, signedIn: false, account: null })
    }
    return reply(404, { error: { code: 'not_found', message: 'Not found' } })
  }
  return { fetchImpl, calls, state }
}

test('站点开了第三方登录时，状态里有平台和已绑定的身份；不认识的平台不算', async () => {
  const neo = { email: null, identities: [{ platform: 'linuxdo', label: 'neo' }, { platform: 'unheard-of', label: 'x' }] }
  const { fetchImpl } = platformServer({ account: neo }), account = createAccountClient(fetchImpl)
  const state = await account.load()
  assert.deepEqual(state.providers, ['linuxdo'])
  assert.deepEqual(state.identities, [{ platform: 'linuxdo', label: 'neo' }])
  assert.equal(state.email, null); assert.equal(state.signedIn, true)
  // 没有邮箱的账号用它在平台上的名字称呼
  assert.equal(accountName(state), 'LINUX DO：neo')
  assert.equal(accountName({ email: 'reader@mail.example', identities: state.identities }), 'reader@mail.example')
  assert.equal(accountName({ email: null, identities: [] }), '已登入')
  // 没开的站点：两项都是空的
  const plain = createAccountClient(server().fetchImpl)
  assert.deepEqual((await plain.load()).providers, [])
})

test('去平台登录的地址是本站自己的，登录完回到当前这一页', () => {
  assert.equal(platformStart('linuxdo', { pathname: '/account/', search: '' }), '/api/account/oauth/linuxdo/start?return=%2Faccount%2F')
  // 客户端应用的登录请求原样带回；上一次失败留下的错误码不带
  assert.equal(
    platformStart('linuxdo', { pathname: '/account/authorize/', search: '?client_id=ime&state=abc&account_error=account_identity_state' }),
    '/api/account/oauth/linuxdo/start?return=' + encodeURIComponent('/account/authorize/?client_id=ime&state=abc'),
  )
})

test('第三方登录没成时，地址里的错误码换成一句话，并从地址里去掉', () => {
  const replaced = [], history = { replaceState: (state, title, address) => replaced.push(address) }
  assert.equal(takeSignInError({ pathname: '/account/', search: '', hash: '' }, history), '')
  assert.deepEqual(replaced, [])
  assert.match(takeSignInError({ pathname: '/account/', search: '?account_error=account_identity_unknown', hash: '' }, history), /還沒有綁定本站的帳號/)
  assert.match(takeSignInError({ pathname: '/account/authorize/', search: '?client_id=ime&account_error=account_identity_taken&state=abc', hash: '#x' }, history), /已經綁定了本站的另一個帳號/)
  // 不认识的错误码也有一句话，页面不把它原样显示出来
  assert.equal(takeSignInError({ pathname: '/account/', search: '?account_error=%3Cb%3E', hash: '' }, history), '登入沒有完成，請再試一次。')
  assert.deepEqual(replaced, ['/account/', '/account/authorize/?client_id=ime&state=abc#x', '/account/'])
})

test('没有邮箱的账号补上邮箱和密码，只能补一次', async () => {
  const { fetchImpl, calls } = platformServer({ account: { email: null, identities: [{ platform: 'linuxdo', label: 'neo' }] } }), account = createAccountClient(fetchImpl)
  await account.load()
  const state = await account.setCredentials('neo@mail.example', 'long enough')
  assert.deepEqual(calls.at(-1), ['POST', 'credentials', { email: 'neo@mail.example', password: 'long enough' }])
  assert.equal(state.email, 'neo@mail.example'); assert.deepEqual(state.identities, [{ platform: 'linuxdo', label: 'neo' }])
  await account.setCredentials('other@mail.example', 'long enough', '123456').then(() => assert.fail('应当被拒绝'), (error) => assert.equal(error.code, 'account_credentials_set'))
  assert.deepEqual(calls.at(-1), ['POST', 'credentials', { email: 'other@mail.example', password: 'long enough', code: '123456' }])
})

test('没有密码的账号注销时不带密码；离上次平台登录太久，服务端要它先重新登录', async () => {
  const neo = { email: null, identities: [{ platform: 'linuxdo', label: 'neo' }] }
  const stale = platformServer({ account: neo, fresh: false }), late = createAccountClient(stale.fetchImpl)
  await late.load()
  await assert.rejects(late.deleteAccount(), (error) => error.code === 'account_reauth_required')
  assert.deepEqual(stale.calls.at(-1), ['POST', 'delete', {}])
  assert.equal(late.getState().signedIn, true)
  const { fetchImpl } = platformServer({ account: neo }), account = createAccountClient(fetchImpl)
  await account.load()
  const state = await account.deleteAccount()
  assert.equal(state.signedIn, false); assert.deepEqual(state.identities, [])
})
