// 指纹/面容登录（WebAuthn Passkey）的前端半边。
//
// 后端四个接口已接通；404/405/501 的降级只用于滚动发布期间的新前端/旧后端
// 组合，调用方会静默换回手机号验证码。
//
// 与后端约定的报文（WebAuthn 标准 JSON，与 SimpleWebAuthn / py_webauthn 同形）：
//   POST /api/auth/passkey/login/options    -> { publicKey: {...} } 或直接 {...}
//   POST /api/auth/passkey/login/verify     <- 断言 JSON（camelCase）-> TokenOut
//   POST /api/auth/passkey/register/options -> { publicKey: {...} } 或直接 {...}
//   POST /api/auth/passkey/register/verify  <- 凭据 JSON（camelCase）-> { ok: true }
// options 里的 challenge / user.id / allow(exclude)Credentials[].id 均为 base64url 文本。
import { requestJson } from './api.js'
import { markPasskeyOnDevice } from './prefs.js'

// 微信内置浏览器（尤其 iOS）对 WebAuthn 支持不稳，这条路在微信里干脆不亮。
export const inWechatBrowser = () => /micromessenger/i.test(
  (typeof navigator !== 'undefined' && navigator.userAgent) || '',
)

const NOT_DEPLOYED = new Set([404, 405, 501])

function unavailable(message) {
  const error = new Error(message || '這台裝置暫時無法使用指紋或面容登入')
  error.passkeyUnavailable = true
  return error
}

export function passkeyCapable() {
  if (typeof window === 'undefined') return false
  if (inWechatBrowser()) return false
  // 非 HTTPS（含 localhost 以外的内网 IP）下 WebAuthn 直接不可用，先拦住免得白等一场。
  if (window.isSecureContext === false) return false
  return typeof window.PublicKeyCredential === 'function'
    && typeof navigator.credentials?.get === 'function'
    && typeof navigator.credentials?.create === 'function'
}

// 是否有「本机的」指纹/面容（而不是插一把安全密钥）。只用于决定要不要开口邀请绑定；
// 老浏览器没这个方法就当有，让用户自己试——问不出来不等于不能用。
export async function platformAuthenticatorReady() {
  if (!passkeyCapable()) return false
  const probe = window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable
  if (typeof probe !== 'function') return true
  try {
    return await probe.call(window.PublicKeyCredential)
  } catch {
    return false
  }
}

const toB64url = (buffer) => {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const fromB64url = (text) => {
  const normalized = String(text).replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function passkeyRequest(path, body, { auth = true } = {}) {
  try {
    return await requestJson(path, { method: 'POST', body: body ?? {}, auth })
  } catch (error) {
    if (NOT_DEPLOYED.has(error.status)) throw unavailable('指紋或面容登入暫未開放')
    throw error
  }
}

function normalizeOptions(payload) {
  const raw = payload?.publicKey || payload?.options?.publicKey || payload?.options || payload
  if (!raw?.challenge) throw unavailable('暫時無法使用指紋或面容，請稍後再試或改用其他登入方式。')
  const mapIds = (list) => list
    .filter((item) => item?.id)
    .map((item) => ({ ...item, id: fromB64url(item.id) }))
  try {
    const publicKey = { ...raw, challenge: fromB64url(raw.challenge) }
    if (raw.user?.id) publicKey.user = { ...raw.user, id: fromB64url(raw.user.id) }
    if (Array.isArray(raw.allowCredentials)) publicKey.allowCredentials = mapIds(raw.allowCredentials)
    if (Array.isArray(raw.excludeCredentials)) publicKey.excludeCredentials = mapIds(raw.excludeCredentials)
    return publicKey
  } catch {
    throw unavailable('暫時無法使用指紋或面容，請稍後再試或改用其他登入方式。')
  }
}

// 浏览器原生的 toJSON 优先（Chrome 120+ / Safari 17+ 已有），没有再手工拼同一份形状。
function serializeCredential(credential) {
  if (typeof credential.toJSON === 'function') return credential.toJSON()
  const response = credential.response
  const json = {
    id: credential.id,
    rawId: toB64url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment || null,
    clientExtensionResults: credential.getClientExtensionResults?.() || {},
    response: { clientDataJSON: toB64url(response.clientDataJSON) },
  }
  if (response.attestationObject) {
    json.response.attestationObject = toB64url(response.attestationObject)
    if (typeof response.getTransports === 'function') {
      json.response.transports = response.getTransports() || []
    }
  }
  if (response.authenticatorData) {
    json.response.authenticatorData = toB64url(response.authenticatorData)
    json.response.signature = toB64url(response.signature)
    json.response.userHandle = response.userHandle ? toB64url(response.userHandle) : null
  }
  return json
}

// 系统弹窗的报错名字对缘主毫无意义，一律翻成人话；取消不算失败，交给调用方按「作罢」处理。
function humanize(error, { creating = false } = {}) {
  if (error?.passkeyUnavailable) return error
  const name = error?.name
  if (name === 'NotAllowedError' || name === 'AbortError') {
    const cancelled = new Error(
      creating
        ? '這次未完成設定，可稍後重試。'
        : '這次未完成驗證，可重試或改用其他登入方式。',
    )
    cancelled.passkeyCancelled = true
    return cancelled
  }
  if (name === 'InvalidStateError') {
    const existed = new Error('這台裝置已新增過指紋或面容登入')
    existed.passkeyAlreadyRegistered = true
    return existed
  }
  if (name === 'NotSupportedError' || name === 'SecurityError') {
    return unavailable('這台裝置暫時無法使用指紋或面容登入')
  }
  return new Error(
    creating
      ? '指紋或面容登入暫時無法設定，請稍後再試。'
      : '指紋或面容驗證暫時無法完成，請重試或改用其他登入方式。',
  )
}

let pending = null

// 弹窗关掉时把还挂着的系统提示一并撤掉，免得下次再开时撞上「已有请求在进行」。
export function abortPasskeyRequest() {
  if (!pending) return
  try { pending.abort() } catch { /* 已经结束了就算了 */ }
  pending = null
}

function assertIdentityCurrent(stillCurrent) {
  if (typeof stillCurrent !== 'function' || stillCurrent()) return
  const error = new Error('登入身分已變更，這次設定已停止。')
  error.passkeyIdentityChanged = true
  throw error
}

async function callAuthenticator(kind, publicKey) {
  abortPasskeyRequest()
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  pending = controller
  try {
    return await navigator.credentials[kind]({ publicKey, signal: controller?.signal })
  } finally {
    if (pending === controller) pending = null
  }
}

// 用指纹/面容登录：拿参数 → 系统验证 → 换 TokenOut（合并本机卦历由后端统一引擎负责）。
export async function passkeyAssertLogin() {
  if (!passkeyCapable()) throw unavailable()
  // 两个 login 端点都是公开端点。验签失败的 401 是「这把钥匙没验过」，
  // 不是当前设备会话过期；若走 session refresh，会把系统验证错误请求再打一遍。
  const publicKey = normalizeOptions(await passkeyRequest(
    '/api/auth/passkey/login/options',
    undefined,
    { auth: false },
  ))
  let credential
  try {
    credential = await callAuthenticator('get', publicKey)
  } catch (error) {
    throw humanize(error)
  }
  if (!credential) throw unavailable('暫時無法使用指紋或面容，請稍後再試或改用其他登入方式。')
  return passkeyRequest(
    '/api/auth/passkey/login/verify',
    serializeCredential(credential),
    { auth: false },
  )
}

// 绑定：必须是已登录状态下调用（接口自带鉴权），成功后才在本机记下这枚标记。
export async function passkeyRegister({ stillCurrent } = {}) {
  if (!passkeyCapable()) throw unavailable()
  assertIdentityCurrent(stillCurrent)
  const publicKey = normalizeOptions(await passkeyRequest('/api/auth/passkey/register/options'))
  assertIdentityCurrent(stillCurrent)
  let credential
  try {
    credential = await callAuthenticator('create', publicKey)
  } catch (error) {
    throw humanize(error, { creating: true })
  }
  if (!credential) throw unavailable('暫時無法使用指紋或面容，請稍後再試或改用其他登入方式。')
  // 系统弹窗可能停留很久；期间若账号已切换，旧挑战绝不能拿新账号的
  // Authorization 去调用 verify。
  assertIdentityCurrent(stillCurrent)
  const result = await passkeyRequest('/api/auth/passkey/register/verify', serializeCredential(credential))
  assertIdentityCurrent(stillCurrent)
  markPasskeyOnDevice()
  return result
}
