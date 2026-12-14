import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const read = (relative) => fs.readFileSync(path.join(here, '..', relative), 'utf8')

test('Agent 运行页只展示统一的现役运行监控口径', () => {
  const source = read('src/product/pages/admin/AdminSessions.jsx')

  assert.match(source, /api\.adminAgentTurns\(filters\)/)
  assert.match(source, /Agent 运行监控/)
  assert.match(source, /排队、处理、重试与失败/)
  assert.doesNotMatch(source, /新版运行|旧版会话|旧版会话（兼容）/)
  assert.doesNotMatch(source, /adminAgentRuns|adminAgentSessions|SessionDetail|switchMode/)
})

test('运行监控与解读质检在后台导航和页面文案中职责分开', () => {
  const layout = read('src/product/pages/admin/AdminLayout.jsx')
  const runs = read('src/product/pages/admin/AdminSessions.jsx')
  const castings = read('src/product/pages/admin/AdminCastings.jsx')

  assert.match(layout, /section: '监控', title: 'Agent 运行'/)
  assert.match(layout, /section: '运营', title: '解读质检'/)
  assert.match(runs, /排盘和解读内容请到「解读质检」复核/)
  assert.match(castings, /排队、重试和运行失败请到「Agent 运行」查看/)
})
