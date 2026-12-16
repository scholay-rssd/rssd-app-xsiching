// 网站版的账号（通行证）：邮箱加密码，在本站注册和登录。
//
// 网站版没有自己的后端。站点把 /api/account/* 转给 RSSD Center，账号和会话都在那里；
// 页面里只有「是否已登录、是哪个邮箱」。密码只在提交时经过页面，不保存。
//
//   GET  /api/account/session          发访客 cookie，返回 CSRF 值、是否已登录、是否开放注册
//   POST /api/account/email-code       { email, purpose }       寄六位验证码（purpose：register 或 reset）
//   POST /api/account/register         { email, password, code? }  注册并登录；开了邮箱验证码时要带 code
//   POST /api/account/sign-in          { email, password }
//   POST /api/account/sign-out
//   POST /api/account/password         { current, password }    改密码，其他地方的登录全部退出
//   POST /api/account/password/reset   { code, password }       用站长给的重置码设新密码
//                                      { email, code, password }  用邮件里的验证码设新密码
//   POST /api/account/delete           { password }             注销账号：账号池里共用它的站点和应用都不能再用
//   POST /api/account/authorize/check  客户端应用请求登录时，问清是哪个应用
//   POST /api/account/authorize        已登录的用户同意，返回带授权码的回跳地址
//
// 登录后会话 cookie（HttpOnly）由浏览器带着，/api/ai 那边据此按账号计每日次数。
// 站点开了邮箱验证码（session 里 emailCodes 为真）时，注册和找回密码都先寄验证码到邮箱；
// 没开时邮箱不验证，忘记密码要找站长拿一次性的重置码（开了也仍可用）。
import { useSyncExternalStore } from 'react'

const BASE = '/api/account/'
// 这几种应答表示本站没开账号服务（或站点还没接上），不是出错
const OFF_CODES = new Set(['service_unavailable', 'not_found'])

export function createAccountClient(fetchImpl = (...args) => globalThis.fetch(...args)) {
  // status: loading 读取中 / ready 可用 / off 本站未开放 / error 暂时连不上
  let state = { status: 'loading', signedIn: false, email: null, registration: false, emailCodes: false }
  let csrf = null
  let opening = null
  const listeners = new Set()

  const set = (next) => {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }
  const failure = async (response) => {
    let data = null
    try { data = await response.json() } catch { /* 不是 JSON：当成站点没接上 */ }
    const error = new Error(typeof data?.error?.message === 'string' ? data.error.message : '暫時無法完成，請稍後再試')
    error.code = typeof data?.error?.code === 'string' ? data.error.code : (response.status === 404 ? 'not_found' : 'account_error')
    error.status = response.status
    return error
  }

  const open = () => {
    opening = (async () => {
      let response
      try {
        response = await fetchImpl(BASE + 'session', { credentials: 'same-origin', headers: { accept: 'application/json' } })
      } catch {
        csrf = null
        set({ status: 'error', signedIn: false, email: null })
        return state
      }
      if (!response.ok) {
        const error = await failure(response)
        csrf = null
        set({ status: OFF_CODES.has(error.code) || response.status === 404 ? 'off' : 'error', signedIn: false, email: null })
        return state
      }
      const data = await response.json().catch(() => null)
      if (typeof data?.csrf !== 'string' || !data.csrf) {
        csrf = null
        set({ status: 'off', signedIn: false, email: null })
        return state
      }
      csrf = data.csrf
      set({ status: 'ready', signedIn: Boolean(data.signedIn), email: data.account?.email || null, registration: Boolean(data.registration), emailCodes: Boolean(data.emailCodes) })
      return state
    })()
    return opening
  }

  const send = (route, body) => fetchImpl(BASE + route, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', accept: 'application/json', 'x-rssd-csrf': csrf },
    body: JSON.stringify(body || {}),
  })

  // 发一个页面请求，返回应答的内容；不动登录状态
  async function call(route, body) {
    if (!csrf) await (opening || open())
    if (!csrf) throw Object.assign(new Error('本站暫時無法登入，請稍後再試'), { code: 'account_unavailable' })
    let response
    try {
      response = await send(route, body)
      if (response.status === 403) {
        const error = await failure(response.clone())
        // 访客 cookie 过期或被清掉：重新取一次会话再发，只重来一次
        if (error.code === 'account_session_required') {
          await open()
          if (!csrf) throw error
          response = await send(route, body)
        }
      }
    } catch (error) {
      if (error?.code) throw error
      throw Object.assign(new Error('網路不通，請稍後再試'), { code: 'account_network' })
    }
    if (!response.ok) throw await failure(response)
    return response.json().catch(() => ({}))
  }
  // 登录、退出这类请求：应答里带着新的登录状态
  async function post(route, body) {
    const data = await call(route, body)
    set({ status: 'ready', signedIn: Boolean(data.signedIn), email: data.account?.email || null })
    return state
  }

  return {
    getState: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    load: () => opening || open(),
    reload: open,
    // 寄验证码；应答是 { sent, expiresIn }。找回密码时不论邮箱有没有注册，应答都一样
    sendCode: (email, purpose) => call('email-code', { email, purpose }),
    register: (email, password, code) => post('register', code ? { email, password, code } : { email, password }),
    signIn: (email, password) => post('sign-in', { email, password }),
    signOut: () => post('sign-out'),
    changePassword: (current, password) => post('password', { current, password }),
    resetPassword: (code, password) => post('password/reset', { code, password }),
    resetPasswordByMail: (email, code, password) => post('password/reset', { email, code, password }),
    // 注销账号，要再输一次密码。账号属于账号池，共用这个池的站点和应用都随之失去它；应答后即为未登录
    deleteAccount: (password) => post('delete', { password }),
    // 客户端应用（输入法、手机应用）借本站登录：先问清是谁在请求，用户同意后拿到带授权码的回跳地址
    authorizeCheck: (request) => call('authorize/check', request),
    authorize: (request) => call('authorize', request),
  }
}

export const siteAccount = createAccountClient()

/** 当前账号状态；第一次用到时才去取。 */
export function useSiteAccount() {
  const state = useSyncExternalStore(siteAccount.subscribe, siteAccount.getState)
  if (state.status === 'loading') siteAccount.load()
  return state
}
