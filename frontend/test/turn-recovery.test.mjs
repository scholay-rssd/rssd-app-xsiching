import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  eventBelongsToTurn,
  projectActiveTurnDetail,
  selectTurnEventPage,
} from '../src/stage/lib/turn-recovery.js'

const LIVE = 'a'.repeat(32)
const DEAD = 'b'.repeat(32)

test('recovery skips another turn terminal but advances the global cursor', () => {
  const page = selectTurnEventPage({
    event_cursor: 3,
    events: [
      { seq: 2, event: 'say', data: { text: '新轮第一句' }, turn_token: LIVE },
      { seq: 3, event: 'error', data: { message: '旧轮失败' }, turn_token: DEAD },
    ],
  }, 1, LIVE)

  assert.deepEqual(page.events.map((event) => [event.seq, event.event]), [[2, 'say']])
  assert.equal(page.cursor, 3, '被过滤的旧轮 error 也必须推进水位')
  assert.equal(eventBelongsToTurn({ turn_token: DEAD }, LIVE), false)
  assert.equal(eventBelongsToTurn({ turn_token: null }, LIVE), true, '存量无令牌事件保持兼容')

  const terminal = selectTurnEventPage({
    event_cursor: 4,
    events: [{ seq: 4, event: 'done', data: {}, turn_token: LIVE }],
  }, page.cursor, LIVE)
  assert.deepEqual(terminal.events.map((event) => [event.seq, event.event]), [[4, 'done']])
  assert.equal(terminal.cursor, 4)
})

test('refresh preserves history and removes late old-token events from the live segment', () => {
  const projected = projectActiveTurnDetail({
    turn_status: 'running',
    active_turn_token: LIVE,
    turn_start_seq: 1,
    event_cursor: 4,
    events: [
      { seq: 1, event: 'done', data: {}, turn_token: DEAD },
      { seq: 2, event: 'say', data: { text: '新轮第一句' }, turn_token: LIVE },
      { seq: 3, event: 'error', data: { message: '旧轮失败' }, turn_token: DEAD },
      { seq: 4, event: 'say', data: { text: '新轮第二句' }, turn_token: LIVE },
    ],
  })

  assert.deepEqual(projected.events.map((event) => event.seq), [1, 2, 4])
  assert.equal(projected.event_cursor, 4, '投影只改回放，不得退回续流水位')
})

test('network and refresh integrations carry the token and trust server running state', async () => {
  const convo = await readFile(new URL('../src/stage/lib/convo.js', import.meta.url), 'utf8')
  const home = await readFile(new URL('../src/stage/scenes/AgentHome.jsx', import.meta.url), 'utf8')

  assert.match(convo, /res\.headers\.get\('X-Turn-Token'\)/)
  assert.match(convo, /evt\.data\?\.turn_token/)
  assert.match(convo, /getConversation\(convId, seq, turnToken\)/)
  assert.match(convo, /resumeAfter\(convId, lastSeq, turnToken\)/)
  assert.match(home, /detail\.turn_status === 'running'/)
  assert.match(home, /detail\.active_turn_token \|\| null/)
})
