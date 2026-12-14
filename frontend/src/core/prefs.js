// 本机小账本：只记「上回是怎么进来的」这类顺手信息，好让缘主少走一步。
//
// 铁律：凭证、验证码、明文手机号一概不落地。手机号只留服务端给的掩码，
// 且落盘前再验一次「必须带 *」——万一哪天上游把明文塞进 phone_masked，
// 也不至于顺着这条路把明文写进浏览器。
const PREFIX = 'xj_'
const LEGACY_ARCHIVE_PHONE_KEY = 'suanshi:archive-phone'

export const PREF_KEYS = {
  lastLoginMethod: `${PREFIX}last_login_method`,
  lastPhoneMask: `${PREFIX}last_phone_mask`,
  passkeyOnDevice: `${PREFIX}passkey_device`,
  passkeyInviteSkips: `${PREFIX}passkey_skips`,
  pendingLoginMethod: `${PREFIX}pending_login_method`,
}

export const LOGIN_METHODS = ['phone', 'wechat', 'passkey']

// 引导最多打扰两次：第三次还没绑就是不想绑，别再问了。
export const MAX_PASSKEY_INVITES = 2

function read(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    // 无痕模式/禁用存储时读不到就当没记过，功能退化成「每次都从头选」。
    return null
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 写不进也无碍：这里存的全是可有可无的便捷信息。
  }
}

function drop(key) {
  try {
    localStorage.removeItem(key)
  } catch {
    // 同上。
  }
}

// 旧案卷页曾把完整手机号存在这个键里。现役身份以服务端账号为准，因此无论
// 有没有值都只做清除，绝不读取或迁移这份明文。
export function clearLegacyArchivePhone() {
  drop(LEGACY_ARCHIVE_PHONE_KEY)
}

// prefs 是用户端启动必经模块；加载即清一次，覆盖升级后从未主动退出的老设备。
if (typeof window !== 'undefined') clearLegacyArchivePhone()

const isMasked = (value) => typeof value === 'string'
  && value.includes('*')
  && value.length <= 32

export function getLastLoginMethod() {
  const value = read(PREF_KEYS.lastLoginMethod)
  return LOGIN_METHODS.includes(value) ? value : null
}

export function getLastPhoneMask() {
  const value = read(PREF_KEYS.lastPhoneMask)
  return isMasked(value) ? value : null
}

export function rememberLoginMethod(method, phoneMasked) {
  if (!LOGIN_METHODS.includes(method)) return
  write(PREF_KEYS.lastLoginMethod, method)
  drop(PREF_KEYS.pendingLoginMethod)
  // 掩码只为「上回用 138****1111 进来的」这一句提示服务；这回没走手机号，
  // 上一回的号码就没必要继续留在本机。
  if (method === 'phone' && isMasked(phoneMasked)) write(PREF_KEYS.lastPhoneMask, phoneMasked)
  else drop(PREF_KEYS.lastPhoneMask)
}

// 微信登录要整页跳出去，回来时已经是「刷新拿到的登录态」，认不出是哪条路进来的。
// 先记下这次的去向，回站确认已登录后再转成正式记录。
export function noteLoginIntent(method) {
  if (!LOGIN_METHODS.includes(method)) return
  write(PREF_KEYS.pendingLoginMethod, method)
}

export function takeLoginIntent() {
  const value = read(PREF_KEYS.pendingLoginMethod)
  drop(PREF_KEYS.pendingLoginMethod)
  return LOGIN_METHODS.includes(value) ? value : null
}

export function hasPasskeyOnDevice() {
  return read(PREF_KEYS.passkeyOnDevice) === '1'
}

export function markPasskeyOnDevice() {
  write(PREF_KEYS.passkeyOnDevice, '1')
}

export function forgetPasskeyOnDevice() {
  drop(PREF_KEYS.passkeyOnDevice)
}

export function passkeyInviteSkips() {
  const value = Number.parseInt(read(PREF_KEYS.passkeyInviteSkips) || '0', 10)
  return Number.isFinite(value) && value > 0 ? value : 0
}

export function notePasskeyInviteSkipped() {
  write(PREF_KEYS.passkeyInviteSkips, String(passkeyInviteSkips() + 1))
}

// 退出登录 = 「这台机子暂时不算我的了」。掩码虽只有前三后四，也是能指认人的
// 半个手机号，这一刻就该从本机抹掉；「上回用的哪种方式」不指向任何人，留着无妨。
export function forgetSignedInHints() {
  drop(PREF_KEYS.lastPhoneMask)
  drop(PREF_KEYS.pendingLoginMethod)
  clearLegacyArchivePhone()
}

/** 注销/退出时把本机这几笔记号全抹掉。
 *
 * 「上次用 138****1111 登录」这种提示在账号已经不存在之后还挂着，
 * 既是半个手机号的泄漏，也会让下一个用这台设备的人看见前一个人的痕迹。
 */
export function forgetDevicePrefs() {
  Object.values(PREF_KEYS).forEach(drop)
  clearLegacyArchivePhone()
}
