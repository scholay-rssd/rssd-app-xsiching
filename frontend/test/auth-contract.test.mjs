// 用户端认证与后端契约的静态护栏。这里刻意检查生产调用点：这些选项一旦回退，
// 错误验证码会被重试、可发现 Passkey 会消失，或账号身份变更后全局头像仍是旧值。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

const api = source('core/api.js')
const auth = source('core/auth.jsx')
const passkey = source('core/passkey.js')
const dialog = source('core/AccountDialog.jsx')
const account = source('stage/scenes/Account.jsx')
const prefs = source('core/prefs.js')

test('公开登录端点不携带现有身份，也不把业务 401 当会话过期重试', () => {
  const sms = api.match(/smsLogin:[\s\S]*?\n\s*\}\),/)?.[0] || ''
  assert.match(sms, /auth:\s*false/)

  const loginFlow = passkey.match(/export async function passkeyAssertLogin[\s\S]*?\n\}/)?.[0] || ''
  for (const path of [
    '/api/auth/passkey/login/options',
    '/api/auth/passkey/login/verify',
  ]) {
    const start = loginFlow.indexOf(path)
    assert.notEqual(start, -1)
    assert.match(loginFlow.slice(start, start + 240), /auth:\s*false/)
  }
})

test('绑定手机保留鉴权续期，不在调用侧永久关闭 401 恢复', () => {
  const bind = api.match(/bindPhone:[^\n]+/)?.[0] || ''
  assert.match(bind, /\/api\/account\/identities\/phone\/bind/)
  assert.doesNotMatch(bind, /auth:\s*false|retry401:\s*false/)
})

test('服务端退出成功后，访客重建失败不会恢复成“退出失败”', () => {
  const flow = auth.match(/const logout = async \(\) => \{[\s\S]*?\n  \}/)?.[0] || ''
  assert.match(flow, /await api\.logout\(\)[\s\S]*?resetClientSession\(\)/)
  assert.match(flow, /commitUser\(null\)[\s\S]*?try \{[\s\S]*?startGuestSession\(\)/)
  assert.match(flow, /catch \{\s*return null\s*\}/)
})

test('微信失败回跳重新打开登录窗、显示失败并一次性清掉参数', () => {
  assert.match(dialog, /params\.get\('login'\) === 'retry'[\s\S]*?openAuth/)
  assert.match(dialog, /微信登录未完成/)
  assert.match(dialog, /params\.delete\('login'\)/)
})

test('登录弹窗访客态以手机号验证码为主，不以本机 Passkey 标记决定能否登录', () => {
  assert.match(dialog, /获取验证码/)
  assert.match(dialog, /['"]验证['"]/)
  assert.doesNotMatch(dialog, /const canPasskey = localPasskey/)
  assert.doesNotMatch(dialog, /用指纹 \/ 面容登录/)
})

test('账号身份变更后刷新 AuthContext 的用户资料', () => {
  const refreshCalls = account.match(/refreshProfile\(/g) || []
  assert.ok(refreshCalls.length >= 4, '微信绑定、手机绑定、解绑与 Passkey 变更都应同步 /me')
  assert.match(account, /outcome === 'ok'[\s\S]*?refreshProfile\(ownerKey\)/)
  assert.match(account, /unbindIdentity[\s\S]*?refreshProfile\(expectedOwner\)/)
  assert.match(account, /passkeyRegister\(\{[\s\S]*?refreshProfile\(expectedOwner\)/)
  assert.match(account, /onBound=\{async[\s\S]*?refreshProfile\(expectedOwner\)/)
})

test('账号切换时不会把旧账号的登录方式或设备清单画到新账号', () => {
  assert.match(account, /const ownerKey = signedIn \? `\$\{user\.role\}:\$\{user\.id\}` : ''/)
  assert.match(account, /useLayoutEffect\(\(\) => \{[\s\S]*?setIdentities\(\[\]\)[\s\S]*?setSessions\(\[\]\)/)
  assert.match(account, /ownerKeyRef\.current !== expectedOwner/)
  assert.match(account, /ownerIsCurrent\(expectedOwner\)/)
  assert.match(account, /afterRevoke\([\s\S]*?expectedOwner/)
  assert.match(passkey, /assertIdentityCurrent\(stillCurrent\)[\s\S]*?register\/verify/)
})

test('旧明文档案手机号在启动、退出和注销路径都会被清除', () => {
  assert.match(prefs, /LEGACY_ARCHIVE_PHONE_KEY = 'suanshi:archive-phone'/)
  assert.match(prefs, /typeof window !== 'undefined'\) clearLegacyArchivePhone\(\)/)
  assert.match(prefs, /function forgetSignedInHints[\s\S]*?clearLegacyArchivePhone\(\)/)
  assert.match(prefs, /function forgetDevicePrefs[\s\S]*?clearLegacyArchivePhone\(\)/)
})
