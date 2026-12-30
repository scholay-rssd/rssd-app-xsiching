// 手机应用登录本站的账号（通行证）：应用不是本站的页面，所以走「客户端登录」。
//
// 约定见 rssd 仓库的 docs/app-sites.md 和 rssd-center 的 rssd/SITE-SERVICES.md（Clients 一节）：
//
//   1. 应用生成 PKCE 参数，用系统浏览器打开本站的 /account/authorize/
//   2. 用户在本站登录（或确认已登录的账号）
//   3. 本站跳回应用自己的协议地址，带一次性的授权码
//   4. POST /api/account/token 用授权码换访问令牌（1 小时）和刷新令牌（90 天）
//   5. 之后带 Authorization: Bearer 访问令牌 调 /api/ai/*、/api/account/me
//
// 应用里没有任何站点凭据和模型密钥，只有这位用户自己的两枚令牌。
// 刷新令牌每用一次就换一对新的，旧的访问令牌立刻作废，所以刷新只在这一处、一次一个地做。
//
// 这个文件不碰浏览器和 Capacitor：网络、存储、打开浏览器都由调用方给，见 session.js。

const VERIFIER_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
// 访问令牌剩下不到这么久就先刷新，免得请求在路上时它过期
const REFRESH_AHEAD_MS = 60_000

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** PKCE 的 verifier：64 个允许的字符。 */
export function makeVerifier(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  // 256 不是 66 的整数倍，直接取模会偏；丢掉落在尾巴上的字节
  const limit = 256 - (256 % VERIFIER_CHARS.length)
  let out = ''
  while (out.length < 64) {
    for (const byte of random(96)) {
      if (byte < limit && out.length < 64) out += VERIFIER_CHARS[byte % VERIFIER_CHARS.length]
    }
  }
  return out
}

/** verifier 的 SHA-256，base64url。 */
export async function challengeOf(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64url(new Uint8Array(digest))
}

const fail = (code, message, status = 0) => Object.assign(new Error(message), { code, status })

async function refusal(response) {
  let data = null
  try { data = await response.clone().json() } catch { /* 不是 JSON：站点还没接上，或中途被别的东西应答 */ }
  const code = typeof data?.error?.code === 'string' ? data.error.code : 'account_error'
  const message = typeof data?.error?.message === 'string' ? data.error.message : '暂时无法完成，请稍后再试'
  return fail(code, message, response.status)
}

const SIGNED_OUT = { signedIn: false, account: null }

/**
 * origin：本站的地址（https://xsiching.com）。clientId、redirectUri：在 Center 里登记的那一组。
 * store：{ get(name), set(name, value), remove(name) }，都返回 Promise，值是字符串。
 * open(url)：用系统浏览器打开登录页。
 */
export function createAppClient({ origin, clientId, redirectUri, fetch: fetchImpl, store, open, deviceName, now = () => Date.now() }) {
  const TOKENS = 'xj_app_tokens'
  const PENDING = 'xj_app_sign_in'
  const api = (path) => origin + path

  // status: loading 还没读过本机的令牌 / ready
  let state = { status: 'loading', ...SIGNED_OUT }
  let tokens = null // { accessToken, refreshToken, expiresAt }
  let loading = null
  let refreshing = null
  const listeners = new Set()

  const set = (next) => {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }

  const keep = async (data) => {
    if (typeof data?.accessToken !== 'string' || typeof data?.refreshToken !== 'string') {
      throw fail('account_error', '登录没有完成，请再试一次')
    }
    const pair = {
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      expiresAt: now() + (Number(data.expiresIn) || 3600) * 1000,
    }
    // 先存后用：新的一对一旦用过，旧的刷新令牌就废了，这时丢了新的就只能重新登录
    await store.set(TOKENS, JSON.stringify({ ...pair, account: data.account || state.account || null }))
    tokens = pair
    set({ status: 'ready', signedIn: true, account: data.account || state.account || null })
    return pair
  }

  const forget = async () => {
    tokens = null
    await store.remove(TOKENS).catch(() => {})
    set({ status: 'ready', ...SIGNED_OUT })
  }

  const readStored = async () => {
    try {
      const saved = JSON.parse((await store.get(TOKENS)) || 'null')
      if (typeof saved?.accessToken === 'string' && typeof saved?.refreshToken === 'string') return saved
    } catch { /* 存坏了，或者这台设备上读不了：当作没登录 */ }
    return null
  }

  const load = () => {
    loading ||= (async () => {
      const saved = await readStored()
      if (saved) {
        tokens = { accessToken: saved.accessToken, refreshToken: saved.refreshToken, expiresAt: Number(saved.expiresAt) || 0 }
        set({ status: 'ready', signedIn: true, account: saved.account || null })
      } else {
        set({ status: 'ready', ...SIGNED_OUT })
      }
      return state
    })()
    return loading
  }

  const postJson = (path, body, headers = {}) => fetchImpl(api(path), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
    body: JSON.stringify(body),
  })

  // 换一对新令牌。同一时间只有一个在做，其余的等它的结果。
  const refresh = () => {
    refreshing ||= (async () => {
      const used = tokens?.refreshToken
      if (!used) throw fail('account_sign_in_required', '请先登录', 401)
      let response
      try {
        response = await postJson('/api/account/token', { grantType: 'refresh_token', refreshToken: used, clientId })
      } catch {
        // 应答可能丢在路上。用过的刷新令牌在新的一对被用到之前仍然有效，下次照旧拿它再要
        throw fail('account_network', '网络不通，请稍后再试')
      }
      if (response.ok) return keep(await response.json())
      const error = await refusal(response)
      if (error.code === 'account_grant_invalid' || error.code === 'account_client_unknown') {
        // 令牌被吊销、过期，或者被别处用过：这次登录到此为止
        await forget()
        throw fail('account_sign_in_required', '登录已过期，请重新登录', 401)
      }
      throw error
    })().finally(() => { refreshing = null })
    return refreshing
  }

  const fresh = async () => {
    await load()
    if (!tokens) throw fail('account_sign_in_required', '请先登录', 401)
    if (tokens.expiresAt - now() < REFRESH_AHEAD_MS) await refresh()
    return tokens.accessToken
  }

  const signedOutResponse = (error) => new Response(
    JSON.stringify({ error: { code: error.code || 'account_sign_in_required', message: error.message } }),
    { status: error.code === 'account_sign_in_required' ? 401 : 503, headers: { 'content-type': 'application/json' } },
  )

  /**
   * 带着访问令牌调本站的一个接口，返回 Response。没登录、登录失效时返回一个 401 的应答，不抛错；
   * 网络不通照常抛。令牌被拒（account_token_invalid）时刷新一次再发，只重来一次。
   */
  async function authFetch(path, init = {}) {
    let access
    try {
      access = await fresh()
    } catch (error) {
      if (error.code === 'account_network') throw new TypeError(error.message)
      return signedOutResponse(error)
    }
    const send = (token) => fetchImpl(api(path), {
      ...init,
      headers: { accept: 'application/json', ...init.headers, authorization: `Bearer ${token}` },
    })
    const response = await send(access)
    if (response.status !== 401) return response
    const error = await refusal(response)
    if (error.code !== 'account_token_invalid') return response
    try {
      // 别的请求可能刚刷新过：手里的令牌已经不是发出去的那一枚，就直接用新的
      const next = tokens && tokens.accessToken !== access ? tokens.accessToken : (await refresh()).accessToken
      return send(next)
    } catch (failure) {
      if (failure.code === 'account_network') throw new TypeError(failure.message)
      return signedOutResponse(failure)
    }
  }

  async function call(path, init) {
    let response
    try {
      response = await authFetch(path, init)
    } catch {
      throw fail('account_network', '网络不通，请稍后再试')
    }
    if (!response.ok) throw await refusal(response)
    return response.json().catch(() => ({}))
  }
  const post = (path, body) => call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  })

  /** 开始登录：记下这一次的 verifier 和 state，打开本站的登录页。 */
  async function signIn() {
    const verifier = makeVerifier()
    const requestState = makeVerifier().slice(0, 32)
    await store.set(PENDING, JSON.stringify({ verifier, state: requestState, at: now() }))
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: await challengeOf(verifier),
      code_challenge_method: 'S256',
      state: requestState,
    })
    await open(`${origin}/account/authorize/?${query}`)
  }

  /**
   * 浏览器跳回来了：核对 state，用授权码换令牌。地址不是这次登录的回跳就返回 false。
   * 用户在登录页点了取消时也算处理过（返回 true），只是仍然没登录。
   */
  async function complete(callbackUrl) {
    if (typeof callbackUrl !== 'string' || !callbackUrl.startsWith(redirectUri)) return false
    const query = new URL(callbackUrl).searchParams
    let pending = null
    try { pending = JSON.parse((await store.get(PENDING)) || 'null') } catch { pending = null }
    await store.remove(PENDING).catch(() => {})
    await load()
    if (!pending || query.get('state') !== pending.state) {
      throw fail('account_state', '这次登录对不上号，请重新开始')
    }
    if (query.get('error')) return true
    const code = query.get('code')
    if (!code) throw fail('account_error', '登录没有完成，请再试一次')
    let response
    try {
      response = await postJson('/api/account/token', {
        grantType: 'authorization_code',
        code,
        codeVerifier: pending.verifier,
        clientId,
        redirectUri,
        ...(deviceName ? { deviceName } : {}),
      })
    } catch {
      throw fail('account_network', '网络不通，请再登录一次')
    }
    if (!response.ok) throw await refusal(response)
    await keep(await response.json())
    return true
  }

  /** 退出这台设备上的登录。服务端那边没退成也照样清掉本机的令牌。 */
  async function signOut() {
    await load()
    const refreshToken = tokens?.refreshToken
    await forget()
    if (refreshToken) await postJson('/api/account/token/revoke', { refreshToken }).catch(() => {})
  }

  /** 账号现在的样子（邮箱、绑定的平台、改进开关）。 */
  async function me() {
    const data = await call('/api/account/me')
    if (data?.account) {
      set({ account: data.account })
      const saved = await readStored()
      if (saved) await store.set(TOKENS, JSON.stringify({ ...saved, account: data.account }))
    }
    return state.account
  }

  /** 今天还能问几次；取不到返回 null。 */
  async function allowance() {
    try {
      const data = await call('/api/ai/session')
      if (!Number.isFinite(data?.limit) || !Number.isFinite(data?.remaining)) return null
      return { limit: data.limit, remaining: data.remaining }
    } catch {
      return null
    }
  }

  /** 注销账号：有密码的账号要再输一次密码。成功后本机的登录一并清掉。 */
  async function deleteAccount(password) {
    await post('/api/account/delete', password === undefined ? {} : { password })
    await forget()
  }

  /** 是否允许用对话改进本站的 AI。 */
  async function setImprove(agree) {
    const data = await post('/api/account/improve', { agree: Boolean(agree) })
    if (state.account) set({ account: { ...state.account, improve: Boolean(data?.improve) } })
    return Boolean(data?.improve)
  }

  return {
    getState: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    load,
    signIn,
    complete,
    signOut,
    me,
    allowance,
    deleteAccount,
    setImprove,
    authFetch,
  }
}
