// 本机小账本只许存两样东西：走的哪条路、服务端给的掩码。
//
// 这一组测试钉的是隐私那条线——明文手机号、验证码、任何凭证都不许落进浏览器；
// 外加「无痕模式写不进也不能崩」这条老实规矩。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  clearLegacyArchivePhone,
  forgetDevicePrefs,
  forgetSignedInHints,
  getLastLoginMethod,
  getLastPhoneMask,
  hasPasskeyOnDevice,
  markPasskeyOnDevice,
  MAX_PASSKEY_INVITES,
  notePasskeyInviteSkipped,
  noteLoginIntent,
  passkeyInviteSkips,
  PREF_KEYS,
  rememberLoginMethod,
  takeLoginIntent,
} from '../src/core/prefs.js'

function useFakeStorage() {
  const map = new Map()
  globalThis.localStorage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: (key) => { map.delete(key) },
  }
  return map
}

test('记住登录方式：只落方式与掩码', () => {
  const store = useFakeStorage()
  rememberLoginMethod('phone', '138****1111')
  assert.equal(getLastLoginMethod(), 'phone')
  assert.equal(getLastPhoneMask(), '138****1111')
  // 全部键都带 xj_ 前缀，且没有第三样东西溜进来
  assert.deepEqual([...store.keys()].sort(), [PREF_KEYS.lastLoginMethod, PREF_KEYS.lastPhoneMask].sort())
  assert.ok([...store.keys()].every((key) => key.startsWith('xj_')))
})

test('明文手机号进不去：不含 * 的一律不落盘', () => {
  useFakeStorage()
  rememberLoginMethod('phone', '13800001111')
  assert.equal(getLastLoginMethod(), 'phone')
  assert.equal(getLastPhoneMask(), null)
})

test('换成微信登录时，上一回的手机号掩码要跟着清掉', () => {
  useFakeStorage()
  rememberLoginMethod('phone', '138****1111')
  rememberLoginMethod('wechat')
  assert.equal(getLastLoginMethod(), 'wechat')
  assert.equal(getLastPhoneMask(), null)
})

test('不认识的方式名不记', () => {
  useFakeStorage()
  rememberLoginMethod('phone', '138****1111')
  rememberLoginMethod('qq')
  assert.equal(getLastLoginMethod(), 'phone')
})

test('微信跳转的去向只兑现一次', () => {
  useFakeStorage()
  noteLoginIntent('wechat')
  assert.equal(takeLoginIntent(), 'wechat')
  assert.equal(takeLoginIntent(), null)
})

test('登录成功即销去向：别让作废的跳转在下次开机时冒充', () => {
  useFakeStorage()
  noteLoginIntent('wechat')
  rememberLoginMethod('phone', '138****1111')
  assert.equal(takeLoginIntent(), null)
})

test('退出登录抹掉掩码，方式本身留着', () => {
  const store = useFakeStorage()
  rememberLoginMethod('phone', '138****1111')
  store.set('suanshi:archive-phone', JSON.stringify({ phone: '13800001111' }))
  forgetSignedInHints()
  assert.equal(getLastPhoneMask(), null)
  assert.equal(getLastLoginMethod(), 'phone')
  assert.equal(store.has('suanshi:archive-phone'), false)
})

test('旧案卷明文手机号在启动时即被清除，不读取也不迁移', async () => {
  const store = useFakeStorage()
  store.set('suanshi:archive-phone', JSON.stringify({ phone: '13800001111' }))
  globalThis.window = { localStorage: globalThis.localStorage }
  try {
    await import(`../src/core/prefs.js?startup-clear=${Date.now()}`)
    assert.equal(store.has('suanshi:archive-phone'), false)
  } finally {
    delete globalThis.window
  }
})

test('注销清掉全部便捷标记和旧案卷明文手机号', () => {
  const store = useFakeStorage()
  rememberLoginMethod('phone', '138****1111')
  markPasskeyOnDevice()
  store.set('suanshi:archive-phone', JSON.stringify({ phone: '13800001111' }))
  forgetDevicePrefs()
  assert.deepEqual([...store.keys()], [])
})

test('旧案卷键单独清理在无痕模式也不会崩', () => {
  useFakeStorage().set('suanshi:archive-phone', 'plaintext')
  clearLegacyArchivePhone()
  assert.equal(globalThis.localStorage.getItem('suanshi:archive-phone'), null)
})

test('绑定引导最多打扰两次', () => {
  useFakeStorage()
  assert.equal(passkeyInviteSkips(), 0)
  notePasskeyInviteSkipped()
  assert.equal(passkeyInviteSkips() < MAX_PASSKEY_INVITES, true)
  notePasskeyInviteSkipped()
  assert.equal(passkeyInviteSkips() < MAX_PASSKEY_INVITES, false)
})

test('本机指纹标记读写', () => {
  useFakeStorage()
  assert.equal(hasPasskeyOnDevice(), false)
  markPasskeyOnDevice()
  assert.equal(hasPasskeyOnDevice(), true)
})

test('无痕模式：存储不可用也不能崩', () => {
  globalThis.localStorage = {
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('denied') },
    removeItem() { throw new Error('denied') },
  }
  rememberLoginMethod('phone', '138****1111')
  markPasskeyOnDevice()
  notePasskeyInviteSkipped()
  forgetSignedInHints()
  assert.equal(getLastLoginMethod(), null)
  assert.equal(getLastPhoneMask(), null)
  assert.equal(hasPasskeyOnDevice(), false)
  assert.equal(passkeyInviteSkips(), 0)
})
