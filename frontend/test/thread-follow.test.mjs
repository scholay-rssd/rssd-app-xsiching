import assert from 'node:assert/strict'
import test from 'node:test'

import { followTarget, glideStep, hasMoreBelow, nextMode } from '../src/stage/lib/threadFollow.js'

const box = (scrollTop, scrollHeight, turnTop = null) => ({ scrollTop, scrollHeight, clientHeight: 400, turnTop })

test('跟随新内容，走到这一问顶到上沿就停，不把回答的开头推走', () => {
  assert.equal(followTarget('turn', box(0, 300, 100)), 0, '不满一屏不用滚')
  assert.equal(followTarget('turn', box(0, 450, 100)), 50, '还没顶到上沿，跟着底走')
  assert.equal(followTarget('turn', box(0, 2000, 100)), 100, '顶到上沿就停')
  assert.equal(followTarget('tail', box(0, 2000, 100)), 1600, '要看最新就一直到底')
})

test('往上翻一点就松手，不论离底多近', () => {
  assert.equal(nextMode('tail', 600, box(570, 1000)), 'off')
  assert.equal(nextMode('turn', 100, box(60, 2000)), 'off')
})

test('自己滚的、内容变短被夹回来的，都不算往上翻', () => {
  assert.equal(nextMode('tail', 600, box(600, 1029)), 'tail')
  assert.equal(nextMode('tail', 600, box(500, 900)), 'tail')
})

test('自己滚到底就接着跟末行', () => {
  assert.equal(nextMode('off', 500, box(590, 1000)), 'tail')
  assert.equal(nextMode('off', 300, box(400, 1000)), 'off', '还没到底，继续让他看')
})

test('滑动一步不过头，掉帧时步子更大，最后停得住', () => {
  const quick = glideStep(0, 100, 16)
  const slow = glideStep(0, 100, 50)
  assert.ok(quick > 0 && quick < slow && slow < 100)
  let at = 0
  for (let i = 0; i < 120; i += 1) at = glideStep(at, 100, 16)
  assert.equal(at, 100)
})

test('只有不会自己滚上来的内容才提示', () => {
  assert.equal(hasMoreBelow('tail', box(0, 2000, 100)), false, '正在滑过去')
  assert.equal(hasMoreBelow('turn', box(100, 2000, 100)), true, '停在这一问，下面还长着')
  assert.equal(hasMoreBelow('off', box(0, 2000, 100)), true)
  assert.equal(hasMoreBelow('off', box(560, 1000, 100)), false, '只差一行，不必打扰')
})
