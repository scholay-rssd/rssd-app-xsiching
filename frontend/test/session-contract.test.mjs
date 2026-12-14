import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const session = readFileSync(
  new URL('../src/core/session.js', import.meta.url),
  'utf8',
)

test('401 后只在身份未变时重放原请求', () => {
  assert.match(session, /function tokenIdentity\(token\)/)
  assert.match(session, /identity: requestIdentity/)
  assert.match(session, /tokenIdentity\(accessToken\) !== requestIdentity\) return response/)
})

test('续期失败可以建立访客会话，但不会把成员的修改或删除重放给访客', () => {
  const recovery = session.match(
    /async function recoverAfterUnauthorized\(\) \{[\s\S]*?\n\}/,
  )?.[0] || ''
  assert.match(recovery, /await startGuestSession\(\)/)
  assert.match(recovery, /return false/)
  assert.doesNotMatch(
    session,
    /await recoverAfterUnauthorized\(\)\s*\n\s*;\(\{ response \} = await run\(\)\)/,
  )
})
