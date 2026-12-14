// 运营管理台的会话。**与缘主那套完全分开的第二套身份。**
//
// 为什么要两套：缘主的登录方式是访客/手机号/微信/Passkey，管理员是账号口令。
// 两条路的强度差着量级，从前却通向同一套权限——一个管理员用手机验证码登录，
// 拿到的令牌照样能改全站模型配置。现在后端在四层上把它们隔开了
// （令牌作用域、设备会话作用域、Cookie 的名字与 path、入口本身），
// 前端这一侧也必须跟着分：两个令牌各存各的，谁也不顶替谁。
//
// 于是同一个浏览器里可以并存：一边在大殿里以缘主身份问卦，一边开着后台。
// 退出后台不会把缘主踢下线，反之亦然。
//
// 令牌只存在**内存**里（与缘主那套同一条纪律，见 session.js）：
// 不落 localStorage，XSS 拿不到一个久留的凭证。刷新页面后靠 HttpOnly 的
// 后台 Cookie（path=/api/admin）重新换一枚。
const BASE = import.meta.env.VITE_API_BASE || ''

let adminToken = ''
let refreshing = null
const listeners = new Set()

/** 订阅后台登录态变化（登录/退出/续期失败）。返回退订函数。 */
export function onAdminAuthChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function announce() {
  listeners.forEach((fn) => {
    try { fn(Boolean(adminToken)) } catch { /* 订阅方自己的错不该拖垮登录流程 */ }
  })
}

export function getAdminToken() {
  return adminToken
}

function setAdminToken(token) {
  adminToken = token || ''
  announce()
}

/** 用后台 Cookie 换一枚新令牌。并发调用共用同一个请求，免得互相把 Cookie 轮换掉。
 *
 * 后端每次续期都会**换发**新的 Cookie（被抄走的旧凭证当场作废），
 * 所以这里绝不能让两个请求同时去续——后到的那个拿着已经作废的凭证，必然失败。
 */
export function refreshAdminToken() {
  if (refreshing) return refreshing
  refreshing = fetch(`${BASE}/api/admin/refresh`, {
    method: 'POST',
    credentials: 'include',
  }).then(async (res) => {
    if (!res.ok) {
      setAdminToken('')
      throw new Error('后台登录已过期')
    }
    const data = await res.json()
    setAdminToken(data.access_token)
    return data.access_token
  }).finally(() => { refreshing = null })
  return refreshing
}

export async function adminLogin(username, password) {
  const res = await fetch(`${BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ username, password }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(data.detail || '账号或口令不对')
    error.status = res.status
    throw error
  }
  setAdminToken(data.access_token)
  return data
}

export async function adminLogout() {
  try {
    await fetch(`${BASE}/api/admin/logout`, { method: 'POST', credentials: 'include' })
  } finally {
    // 无论服务端那一下成没成，本地这枚都要丢掉：留着只会让界面显示成还登录着。
    setAdminToken('')
  }
}

/** 后台专用 fetch：带后台令牌，401 时续一次再重试。
 *
 * **不复用缘主那个 sessionFetch**：它的 401 处理会去续缘主会话、续不上就退回访客
 * （session.js 的 recoverAfterUnauthorized）。后台请求触发那一套，
 * 结果是「点了一下后台，大殿里的登录态被重置了」。两套会话就该有两套恢复逻辑。
 */
export async function adminFetch(path, init = {}) {
  if (!adminToken) {
    // 页面刚打开、或上一枚过期了：先拿 Cookie 换一枚。换不到就让调用方收 401。
    await refreshAdminToken().catch(() => {})
  }
  const run = () => {
    const headers = new Headers(init.headers || {})
    if (adminToken) headers.set('Authorization', `Bearer ${adminToken}`)
    return fetch(BASE + path, { ...init, headers, credentials: 'include' })
  }
  let res = await run()
  if (res.status === 401) {
    // 401 = 这枚令牌不行了（过期/会话被撤）。续一次再打一遍。
    // 403 不重试：那是「凭证有效但不该进这扇门」，重试多少次都一样。
    try {
      await refreshAdminToken()
      res = await run()
    } catch {
      setAdminToken('')
    }
  }
  return res
}
