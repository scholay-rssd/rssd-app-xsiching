// 沉浸舞台共享后端 API 客户端。dev 经 vite 代理 /api→:8000；prod 同源。
import { adminFetch } from './adminSession.js'
import {
  acceptAuthenticatedSession,
  getToken,
  refreshAccessToken,
  sessionFetch,
  setToken,
} from './session.js'
import { userMessage } from './userMessage.js'

const BASE = import.meta.env.VITE_API_BASE || ''

// 兼容旧调用方；实现已迁到内存 access token + HttpOnly 设备会话。
export { getToken, setToken }

// 后台接口自动走后台那套凭证，**按路径判，不靠调用方记得**。
//
// 这是有意的：管理员令牌与缘主令牌现在是两套互不通用的东西
// （后端在四层上隔开了，见 routers/admin_auth.py），拿错一个就是 403。
// 让 25 个后台调用各自记得传对参数，迟早有人忘；而新加的那个后台接口
// 多半就是忘的那个。按路径分发之后，这件事没有忘的余地。
const isAdminPath = (path) => path.startsWith('/api/admin')

async function req(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { 'content-type': 'application/json' }
  const init = {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }
  const res = isAdminPath(path)
    ? await adminFetch(path, init)
    : await sessionFetch(BASE + path, init, { auth })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(userMessage(data, '暫時無法完成這項操作，請稍後再試。'))
    error.status = res.status
    error.data = data
    throw error
  }
  return data
}

export const requestJson = req

// 上传图片（multipart）：绕开 req() 固定的 application/json 头，供视觉分析用。
async function uploadMedia(path, {
  purpose,
  blob,
  filename = 'capture.jpg',
  consent,
  consentVersion,
}) {
  const form = new FormData()
  form.append('purpose', purpose)
  form.append('consent', consent ? 'true' : 'false')
  form.append('consent_version', consentVersion || '')
  form.append('file', blob, filename)
  const res = await sessionFetch(BASE + path, { method: 'POST', body: form })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(userMessage(data, '圖片暫時無法上傳，請稍後再試。'))
  return data
}

// 敏感媒体必须通过带 Authorization 的同源请求取回，不能把 MinIO 容器内网
// 的预签名 URL 直接交给浏览器。调用方拿 Blob 自己创建短命 object URL，并负责回收。
async function downloadMedia(path) {
  const res = await sessionFetch(BASE + path, { method: 'GET' })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    const error = new Error(userMessage(data, '圖片暫時無法開啟，請稍後再試。'))
    error.status = res.status
    error.data = data
    throw error
  }
  return {
    blob: await res.blob(),
    contentType: res.headers.get('content-type') || 'application/octet-stream',
    disposition: res.headers.get('content-disposition') || '',
  }
}

const query = (params = {}) => {
  const q = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') q.set(key, value)
  })
  const text = q.toString()
  return text ? `?${text}` : ''
}

export const api = {
  guest: () => req('/api/auth/guest', { method: 'POST', auth: false }),
  refresh: () => refreshAccessToken(),
  logout: () => req('/api/auth/logout', { method: 'POST' }),
  acceptAuthenticatedSession,
  // 旧接口仅保留兼容，不再由现役登录流程调用；迁移由 login/register 的设备会话原子完成。
  migrateGuest: (guest_token) => req('/api/auth/migrate-guest', { method: 'POST', body: { guest_token } }),
  me: () => req('/api/users/me'),
  // 手机号验证码登录（发码 / 验码；验码成功即完成登录并合并本机卦历）
  smsSend: (phone) => req('/api/auth/sms/send', { method: 'POST', body: { phone }, auth: false }),
  // 登录失败的 401 是业务结果（验证码不对），不能拿当前访客会话去 refresh 后重试。
  smsLogin: (phone, code) => req('/api/auth/sms/login', {
    method: 'POST',
    body: { phone, code },
    auth: false,
  }),
  // 微信网页授权：整页跳转（拿 openid 后回跳站内，token 靠设备 Cookie refresh 换）
  wechatAuthorizeUrl: (redirect) => (import.meta.env.DEV && globalThis.__8TRI_DEV_MOCK_RUNTIME__?.mockEnabled
    ? `/__dev_mock__/wechat-authorize?redirect=${encodeURIComponent(redirect || '/')}`
    : `${BASE}/api/auth/wechat/authorize?redirect=${encodeURIComponent(redirect || '/')}`),
  loginMethods: () => req('/api/auth/methods', { auth: false }),
  // 注销账号（PIPL）：删除该账号全部卦历与数据，不可恢复
  deleteMe: () => req('/api/users/me', { method: 'DELETE' }),
  huangliToday: () => req('/api/huangli/today'),
  huangliBirth: (date, time) => req(`/api/huangli/birth${query({ date, time })}`, { auth: false }),
  // 首页走马灯的真数据。不指名任何人，只报事件本身；没活动就是空数组
  recentActivity: () => req('/api/activity'),
  visionCapabilities: () => req('/api/v2/vision/capabilities'),
  visionAnalyze: (purpose, blob, filename, { consent = false, consentVersion = '' } = {}) => uploadMedia('/api/v2/vision/analyze', {
    purpose,
    blob,
    filename,
    consent,
    consentVersion,
  }),
  // 图观图片留在平台上的那些。**存了就得让人看得见、删得掉**——
  // 只回元数据（大小、存于何时、何时到期），图本身另走 owner-auth 下载。
  visionPhotos: () => req('/api/v2/vision/photos'),
  // 返回 Blob 而不是对象存储 URL：Authorization 全程只发给同源 backend。
  visionPhoto: (id) => downloadMedia(`/api/v2/vision/photos/${id}/content`),
  visionDeletePhoto: (id) => req(`/api/v2/vision/photos/${id}`, { method: 'DELETE' }),
  birthProfiles: () => req('/api/me/birth-profiles'),
  memoryConsent: () => req('/api/me/memory/consent'),
  cultivation: () => req('/api/cultivation/me'),
  signin: () => req('/api/cultivation/signin', { method: 'POST' }),
  getWechat: () => req('/api/admin/wechat'),
  setWechat: (cfg) => req('/api/admin/wechat', { method: 'PUT', body: cfg }),
  getSms: () => req('/api/admin/sms'),
  setSms: (cfg) => req('/api/admin/sms', { method: 'PUT', body: cfg }),
  adminMe: () => req('/api/admin/me'),
  adminOverview: () => req('/api/admin/overview'),
  adminDashboard: (params) => req('/api/admin/dashboard' + query(params)),
  adminUsers: (params) => req('/api/admin/users' + query(params)),
  updateAdminUser: (id, patch) => req(`/api/admin/users/${id}`, { method: 'PATCH', body: patch }),
  adminAgentTurns: (params) => req('/api/admin/agent-turns' + query(params)),
  adminAgentTurn: (id) => req(`/api/admin/agent-turns/${encodeURIComponent(id)}`),
  adminAgentSessions: (params) => req('/api/admin/agent-sessions' + query(params)),
  adminAgentSession: (id) => req(`/api/admin/agent-sessions/${id}`),
  adminAgentRuns: (params) => req('/api/admin/agent-runs' + query(params)),
  adminAgentRun: (id) => req(`/api/admin/agent-runs/${id}`),
  adminCastings: (params) => req('/api/admin/castings' + query(params)),
  adminCasting: (id) => req(`/api/admin/castings/${id}`),
  adminStats: () => req('/api/admin/stats'),
  getHarness: () => req('/api/admin/harness'),
  setHarness: (cfg) => req('/api/admin/harness', { method: 'PUT', body: cfg }),
  probeHarness: () => req('/api/admin/harness/probe', { method: 'POST' }),
  getEmbeddings: () => req('/api/admin/embeddings'),
  setEmbeddings: (cfg) => req('/api/admin/embeddings', { method: 'PUT', body: cfg }),
  kbStats: () => req('/api/admin/kb/stats'),
  kbReindex: () => req('/api/admin/kb/reindex', { method: 'POST' }),
  kbDocuments: () => req('/api/admin/kb/documents'),
  kbDocument: (source) => req(`/api/admin/kb/documents/${encodeURIComponent(source)}`),
  kbStructured: () => req('/api/admin/kb/structured'),
  kbStructuredDetail: (name) => req(`/api/admin/kb/structured/${encodeURIComponent(name)}`),
  kbChunks: (params) => req('/api/admin/kb/chunks' + query(params)),

  // —— 账号与安全（账号中心页专用）——
  // 账号接口已与后端对齐；404 兼容仅用于滚动发布期间的新前端/旧后端组合。
  accountIdentities: () => req('/api/account/identities'),
  // 绑手机：验证码仍走 /api/auth/sms/send（同一条发码通道），这里只交验
  bindPhone: (phone, code) => req('/api/account/identities/phone/bind', { method: 'POST', body: { phone, code } }),
  unbindIdentity: (provider, ident) => req(
    `/api/account/identities/${encodeURIComponent(provider)}/${encodeURIComponent(ident)}`,
    { method: 'DELETE' },
  ),
  // 绑微信：这里只问出授权地址（整页跳转带不上 Authorization 头，故不是 302），
  // 拿到 url 由调用方 window.location 跳过去；回来时地址上挂着 ?bind=结果
  accountWechatBind: (redirect) => req('/api/account/wechat/bind' + query({ redirect })),
  accountSessions: () => req('/api/account/sessions'),
  revokeAccountSession: (id) => req(`/api/account/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // 无 id 的 DELETE = 退出除本机之外的所有设备
  revokeOtherAccountSessions: () => req('/api/account/sessions', { method: 'DELETE' }),
  // 录指纹/面容：options 一并给出一次性 token，验签时必须原样带回（挑战钉着账号）
  passkeyRegisterOptions: () => req('/api/auth/passkey/register/options', { method: 'POST' }),
  passkeyRegisterVerify: (token, credential, nickname) => req('/api/auth/passkey/register/verify', {
    method: 'POST',
    body: { token, credential, nickname },
  }),
}
