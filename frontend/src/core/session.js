// 浏览器会话层。
//
// access token 只放内存；长期身份由后端写入的 HttpOnly 设备 cookie 维持。
// 旧版曾把 xj_token 放在 localStorage：启动时只把它作为一次性的会话升级凭证
// 交给 /refresh，服务端确认接续成功后立即清除，不再写回。
const BASE = import.meta.env.VITE_API_BASE || ''
const LEGACY_TOKEN_KEY = 'xj_token'
export const SESSION_RENEWED_EVENT = 'xj:session-renewed'

function readLegacyToken() {
  try {
    return localStorage.getItem(LEGACY_TOKEN_KEY)
  } catch {
    return null
  }
}

function removeLegacyToken() {
  try {
    localStorage.removeItem(LEGACY_TOKEN_KEY)
  } catch {
    // 隐私模式下 localStorage 可能不可写；内存会话仍可正常工作。
  }
}

let legacyToken = readLegacyToken()
let accessToken = legacyToken
let tokenRevision = 0
let bootstrapped = false
let bootstrapRequest = null
let refreshRequest = null
let guestRequest = null

// 这里不用 JWT 内容做授权（授权永远由后端验签），只在 401 重试前
// 比较“还是不是同一个身份”。解不出就不自动重放，宁可让用户重点一次。
function tokenIdentity(token) {
  if (typeof token !== 'string') return null
  const part = token.split('.')[1]
  if (!part) return null
  try {
    const normalized = part.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const payload = JSON.parse(atob(padded))
    const sub = typeof payload?.sub === 'string' ? payload.sub.trim() : ''
    const role = typeof payload?.role === 'string' ? payload.role.trim() : ''
    return sub && role ? `${sub}:${role}` : null
  } catch {
    return null
  }
}

function sessionError(data, status, fallback) {
  const error = new Error(fallback)
  error.status = status
  error.data = data
  return error
}

async function tokenRequest(path, { bearer } = {}) {
  const headers = {}
  if (bearer) headers.Authorization = `Bearer ${bearer}`
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers,
    credentials: 'include',
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw sessionError(data, response.status, '登入狀態暫時無法確認，請重新整理頁面後再試。')
  }
  if (!data.access_token) {
    throw sessionError(data, response.status, '登入狀態暫時無法確認，請重新整理頁面後再試。')
  }
  return data
}

function adoptToken(token, { acknowledgeLegacy = false } = {}) {
  accessToken = token || null
  tokenRevision += 1
  if (acknowledgeLegacy) {
    legacyToken = null
    removeLegacyToken()
  }
  return accessToken
}

function announceSessionRenewed() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(SESSION_RENEWED_EVENT))
  }
}

export function getAccessToken() {
  return accessToken
}

// 兼容旧模块的命名，但不再把新 token 写入 localStorage。
export const getToken = getAccessToken

export function setAccessToken(token, options) {
  return adoptToken(token, options)
}

export function setToken(token) {
  if (!token) {
    clearAccessToken()
    return null
  }
  return adoptToken(token)
}

export function clearAccessToken({ clearLegacy = false } = {}) {
  accessToken = null
  tokenRevision += 1
  if (clearLegacy) {
    legacyToken = null
    removeLegacyToken()
  }
}

// 所有同时发生的续期请求共用同一个 Promise，避免多接口同时 401 时轮换多次 cookie。
export async function refreshAccessToken() {
  if (!refreshRequest) {
    const bearer = accessToken || legacyToken
    refreshRequest = tokenRequest('/api/auth/refresh', { bearer })
      .then((data) => {
        adoptToken(data.access_token, { acknowledgeLegacy: true })
        bootstrapped = true
        announceSessionRenewed()
        return data.access_token
      })
      .finally(() => {
        refreshRequest = null
      })
  }
  return refreshRequest
}

export async function startGuestSession() {
  if (!guestRequest) {
    guestRequest = tokenRequest('/api/auth/guest')
      .then((data) => {
        // refresh 未能确认旧身份时保留旧 token，供下次启动再次尝试接续；
        // 当前页面则使用新设备访客身份继续提供服务。
        adoptToken(data.access_token)
        bootstrapped = true
        announceSessionRenewed()
        return data.access_token
      })
      .finally(() => {
        guestRequest = null
      })
  }
  return guestRequest
}

// 启动固定先问 /refresh：设备 cookie 能恢复注册用户或既有访客；
// 没有可恢复会话时才创建新访客。
export async function ensureAccessToken() {
  if (bootstrapped && accessToken) return accessToken
  if (!bootstrapRequest) {
    bootstrapRequest = (async () => {
      try {
        return await refreshAccessToken()
      } catch {
        return startGuestSession()
      }
    })().finally(() => {
      bootstrapRequest = null
    })
  }
  return bootstrapRequest
}

async function recoverAfterUnauthorized() {
  try {
    await refreshAccessToken()
    return true
  } catch {
    // 设备会话也已失效时退回访客，不让公开能力因一次过期永久卡死。
    // 但原请求绝不能随之重放：它可能是正式账号的删除/修改，
    // 重放到新 guest 会变成错写，甚至让界面误报成功。
    try { await startGuestSession() } catch { /* 网络未恢复，保留原 401 */ }
    return false
  }
}

// 带会话的统一 fetch：默认确保身份，401 时只续期并重试一次。
export async function sessionFetch(input, init = {}, {
  auth = true,
  retry401 = true,
} = {}) {
  if (auth) await ensureAccessToken()

  const run = async () => {
    const revision = tokenRevision
    const identity = tokenIdentity(accessToken)
    const headers = new Headers(init.headers || {})
    if (auth && accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
    const response = await fetch(input, {
      ...init,
      headers,
      credentials: init.credentials || 'include',
    })
    return { response, revision, identity }
  }

  let { response, revision, identity: requestIdentity } = await run()
  if (auth && retry401 && response.status === 401) {
    // 这次请求发出后若另一并发请求已经换过 token，直接用新 token 重试，
    // 不再启动第二轮 refresh。
    if (revision === tokenRevision && !await recoverAfterUnauthorized()) return response
    // 另一标签页可能在请求期间登录/退出，续期失败也可能已退回 guest。
    // 仅当新 token 仍属于原用户与原角色时才重放请求。
    if (!requestIdentity || tokenIdentity(accessToken) !== requestIdentity) return response
    ;({ response } = await run())
  }
  return response
}

// 登录/注册由服务端基于设备 cookie 原地升级或合并游客资料。
// 成功响应后用新 access token 替换内存凭证，并清除旧版持久 token。
export function acceptAuthenticatedSession(data) {
  if (!data?.access_token) {
    throw sessionError(data, 500, '登入暫時無法完成，請重新登入。')
  }
  bootstrapped = true
  return adoptToken(data.access_token, { acknowledgeLegacy: true })
}

// 服务端 logout 已吊销设备会话后调用；随后可重新创建不登录的设备访客身份。
export function resetClientSession() {
  clearAccessToken({ clearLegacy: true })
  bootstrapped = false
}
