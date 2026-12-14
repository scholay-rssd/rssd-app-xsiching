import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  DEV_STREAMS,
  isDevPanelShortcut,
} from '../src/dev/devStore.js'
import { createMockDatabase } from '../src/dev/mockFixtures.js'
import { createMockRuntime, dispatchMockRequest } from '../src/dev/mockApi.js'

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

globalThis.window ||= { setTimeout, clearTimeout }

const sseEvents = (text) => text.trim().split('\n\n').map((block) => {
  const lines = Object.fromEntries(block.split('\n').map((line) => {
    const split = line.indexOf(': ')
    return split < 0 ? [line, ''] : [line.slice(0, split), line.slice(split + 2)]
  }))
  return { type: lines.event, seq: Number(lines.id), data: JSON.parse(lines.data || '{}') }
})

test('Dev 面板快捷键只接受 Cmd/Ctrl + Shift + M', () => {
  assert.equal(isDevPanelShortcut({ key: 'm', metaKey: true, shiftKey: true }), true)
  assert.equal(isDevPanelShortcut({ key: 'M', ctrlKey: true, shiftKey: true }), true)
  assert.equal(isDevPanelShortcut({ key: 'm', metaKey: true, shiftKey: false }), false)
  assert.equal(isDevPanelShortcut({ key: 'm', metaKey: true, shiftKey: true, altKey: true }), false)
  assert.equal(isDevPanelShortcut({ key: 'm', metaKey: true, shiftKey: true, repeat: true }), false)
  assert.equal(isDevPanelShortcut({ key: 'm', metaKey: true, shiftKey: true, isComposing: true }), false)
})

test('身份场景同时覆盖丰富数据、访客、管理员与空状态', () => {
  const member = createMockDatabase('member')
  const guest = createMockDatabase('guest')
  const admin = createMockDatabase('admin')
  const empty = createMockDatabase('empty')

  assert.equal(member.user.role, 'user')
  assert.ok(member.conversations.length > 0)
  assert.ok(member.facts.length > 0)
  assert.ok(member.notes.length > 0)
  assert.equal(guest.user.role, 'guest')
  assert.ok(guest.notes.length > 0)
  assert.ok(guest.facts.length > 0)
  assert.equal(admin.user.role, 'admin')
  assert.equal(empty.user.role, 'user')
  assert.deepEqual(empty.notes, [])
  assert.deepEqual(empty.facts, [])
})

test('Mock 在 React 首屏前安装，面板和数据层都只进入开发构建', () => {
  const main = source('main.jsx')
  const root = source('Root.jsx')

  assert.match(main, /if \(import\.meta\.env\.DEV\)/)
  assert.match(main, /import\('\.\/dev\/mockApi\.js'\)/)
  assert.ok(main.indexOf('installMockApi()') < main.indexOf('createRoot('))
  assert.match(root, /const DevPanel = import\.meta\.env\.DEV/)
  assert.match(root, /import\('\.\/dev\/DevPanel\.jsx'\)/)
})

test('全量 Mock 接管网络边界、提供真 SSE，并让漏网 API 明确失败', () => {
  const mock = source('dev/mockApi.js')
  const requiredDomains = [
    '/api/auth/',
    '/api/users/me',
    '/api/activity',
    '/api/entitlement/me',
    '/api/v2/vision/',
    '/api/huangli',
    '/api/cultivation/',
    '/api/me/profile',
    '/api/me/memory/',
    '/api/me/relationships',
    '/api/me/birth-profiles',
    '/api/me/notes',
    '/api/me/favorites',
    '/api/account/',
    '/api/v2/agent/conversations',
    '/api/admin/',
  ]

  for (const domain of requiredDomains) {
    assert.ok(mock.includes(domain), `Mock 缺少接口域：${domain}`)
  }
  assert.match(mock, /window\.fetch = async/)
  assert.match(mock, /new ReadableStream/)
  assert.match(mock, /text\/event-stream/)
  assert.match(mock, /x-8tri-mock-unhandled/)
  assert.match(mock, /501/)
})

test('Agent 流式场景覆盖回答、追问、额度、冲突与流内错误', () => {
  assert.deepEqual(
    DEV_STREAMS.map((item) => item.value),
    ['answer', 'ask', 'quota', 'conflict', 'error'],
  )
  const mock = source('dev/mockApi.js')
  for (const mode of DEV_STREAMS.map((item) => item.value)) {
    if (mode === 'answer') continue
    assert.ok(mock.includes(`mode === '${mode}'`), `缺少流式脚本：${mode}`)
  }
})

test('Dev 面板固定在右下角，隐藏后仍由全局快捷键唤回', () => {
  const panel = source('dev/DevPanel.jsx')
  const css = source('dev/dev-panel.css')

  assert.match(panel, /window\.addEventListener\('keydown'/)
  assert.match(panel, /if \(!config\.visible\) return null/)
  assert.match(panel, /isDevPanelShortcut\(event\)/)
  assert.match(css, /position:\s*fixed/)
  assert.match(css, /right:/)
  assert.match(css, /bottom:/)
})

test('Dev 面板可重演今日首次求卦弹窗', () => {
  const panel = source('dev/DevPanel.jsx')
  const prompt = source('stage/lib/dailyGuaPrompt.js')

  assert.match(prompt, /export function clearDailyGuaPresented/)
  assert.match(prompt, /export function clearDailyGuaSeen/)
  assert.match(prompt, /export function markDailyGuaSeen/)
  assert.match(panel, /clearDailyGuaPresented/)
  assert.match(panel, /clearDailyGuaSeen/)
  assert.match(panel, /replayDailyGuaFirstVisit/)
  assert.match(panel, /重演弹窗/)
  assert.match(panel, /clearDevConversationPointer/)
})

test('Mock 对话创建、SSE 落库与刷新回放遵守同一时间线', async () => {
  const runtime = createMockRuntime('member')
  const created = await dispatchMockRequest(runtime, '/api/v2/agent/conversations', { method: 'POST' })
  assert.equal(created.status, 201)
  const { conversation_id: id } = await created.json()

  const streamed = await dispatchMockRequest(runtime, `/api/v2/agent/conversations/${id}/messages`, {
    method: 'POST',
    body: { text: '我该如何推进这件事？', client_view: { text: '我该如何推进这件事？' } },
  })
  const live = sseEvents(await streamed.text())
  assert.deepEqual(live.map((event) => event.type), ['start', 'thinking', 'trace', 'card', 'say', 'say', 'meta', 'done'])

  const replay = await dispatchMockRequest(runtime, `/api/v2/agent/conversations/${id}`)
  const detail = await replay.json()
  assert.equal(detail.messages.length, 2)
  assert.equal(detail.events.length, 7)
  const userAt = Date.parse(detail.messages[0].created_at)
  const eventAt = detail.events.map((event) => Date.parse(event.created_at))
  const assistantAt = Date.parse(detail.messages[1].created_at)
  assert.ok(userAt < Math.min(...eventAt))
  assert.ok(Math.max(...eventAt) < assistantAt)

  const missing = await dispatchMockRequest(runtime, '/api/v2/agent/conversations/not-found')
  assert.equal(missing.status, 404)
})

test('结构化追问可以回答完成，并保存 ask 与 client_view 重放账本', async () => {
  const runtime = createMockRuntime('member', { streamMode: 'ask' })
  const created = await dispatchMockRequest(runtime, '/api/v2/agent/conversations', { method: 'POST' })
  const { conversation_id: id } = await created.json()
  const askResponse = await dispatchMockRequest(runtime, `/api/v2/agent/conversations/${id}/messages`, {
    method: 'POST', body: { text: '请起一卦六爻' },
  })
  const askEvents = sseEvents(await askResponse.text())
  const ask = askEvents.find((event) => event.type === 'ask')
  assert.ok(ask?.data.ask_id)
  assert.equal(ask.data.kind, 'liuyao_shake')
  assert.equal(ask.data.lines?.length, 6)
  assert.equal(askEvents.at(-1).data.awaiting, 'ask')

  const answerResponse = await dispatchMockRequest(runtime, `/api/v2/agent/conversations/${id}/messages`, {
    method: 'POST',
    body: {
      text: '',
      ask_id: ask.data.ask_id,
      ask_result: { revealed: true },
      client_view: { text: '', receipt: { title: '六爻已定' } },
    },
  })
  const answerEvents = sseEvents(await answerResponse.text())
  assert.ok(answerEvents.some((event) => event.type === 'card'))
  assert.equal(answerEvents.some((event) => event.type === 'ask'), false)
  assert.equal(runtime.db.pendingAsks[id], undefined)

  const answered = runtime.db.details[id].messages.find((message) => message.meta?.ask_id)
  assert.match(answered.content, /【缘主已完成】/)
  assert.equal(answered.meta.client_view.receipt.title, '六爻已定')
})

test('完整回答模式下点六爻也会先挂起铜钱仪式', async () => {
  const runtime = createMockRuntime('member', { streamMode: 'answer' })
  const created = await dispatchMockRequest(runtime, '/api/v2/agent/conversations', { method: 'POST' })
  const { conversation_id: id } = await created.json()
  const streamed = await dispatchMockRequest(runtime, `/api/v2/agent/conversations/${id}/messages`, {
    method: 'POST',
    body: { text: '想请您为我起一卦六爻，参详眼前这件事的进退吉凶。' },
  })
  const events = sseEvents(await streamed.text())
  const ask = events.find((event) => event.type === 'ask')
  assert.equal(ask?.data.kind, 'liuyao_shake')
  assert.equal(ask?.data.lines?.length, 6)
  assert.equal(events.at(-1).data.awaiting, 'ask')
})

test('梅花关键词仍走报数追问', async () => {
  const runtime = createMockRuntime('member', { streamMode: 'ask' })
  const created = await dispatchMockRequest(runtime, '/api/v2/agent/conversations', { method: 'POST' })
  const { conversation_id: id } = await created.json()
  const streamed = await dispatchMockRequest(runtime, `/api/v2/agent/conversations/${id}/messages`, {
    method: 'POST', body: { text: '请用梅花易数，让我报三个数' },
  })
  const ask = sseEvents(await streamed.text()).find((event) => event.type === 'ask')
  assert.equal(ask?.data.kind, 'meihua_numbers')
})

test('后台列表和详情响应可被现有页面直接消费，配置保存后读取一致', async () => {
  const runtime = createMockRuntime('admin')
  const turns = await (await dispatchMockRequest(runtime, '/api/admin/agent-turns')).json()
  assert.ok(turns.length >= 3)
  assert.equal(typeof turns[0].event_count, 'number')
  assert.ok(turns[0].user.email && turns[0].question && turns[0].conversation_id)
  const turn = await (await dispatchMockRequest(runtime, `/api/admin/agent-turns/${turns[0].run_id}`)).json()
  assert.ok(Array.isArray(turn.events))
  assert.ok(turn.events.every((event) => event.type && event.summary && !('label' in event) && !('data' in event)))

  const failedTurns = await (await dispatchMockRequest(runtime, '/api/admin/agent-turns?status=failed')).json()
  assert.deepEqual(failedTurns.map((row) => row.status), ['failed'])
  const searchedTurns = await (await dispatchMockRequest(runtime, '/api/admin/agent-turns?search=%E7%AD%BE%E7%BA%A6')).json()
  assert.equal(searchedTurns[0].run_id, 'turn-r03-running')

  // 两个历史接口仍保留给迁移与兼容代码，但管理页面不再让管理员按技术代际切换。
  const runs = await (await dispatchMockRequest(runtime, '/api/admin/agent-runs')).json()
  assert.equal(typeof runs[0].steps, 'number')
  assert.equal(typeof runs[0].events, 'number')
  const run = await (await dispatchMockRequest(runtime, `/api/admin/agent-runs/${runs[0].run_id}`)).json()
  assert.ok(Array.isArray(run.steps) && Array.isArray(run.events))
  assert.ok(run.user.email && run.goal && run.result.visual)

  const sessions = await (await dispatchMockRequest(runtime, '/api/admin/agent-sessions')).json()
  const session = await (await dispatchMockRequest(runtime, `/api/admin/agent-sessions/${sessions[0].session_id}`)).json()
  assert.ok(session.user.email && Array.isArray(session.messages))
  assert.equal(typeof session.revealed_count, 'number')

  const castings = await (await dispatchMockRequest(runtime, '/api/admin/castings')).json()
  assert.ok(castings[0].latest)
  assert.equal(typeof castings[0].readings, 'number')
  const casting = await (await dispatchMockRequest(runtime, `/api/admin/castings/${castings[0].cast_id}`)).json()
  assert.ok(Array.isArray(casting.readings))

  await dispatchMockRequest(runtime, '/api/admin/embeddings', { method: 'PUT', body: { model: 'mock-embedding-v4' } })
  const embeddings = await (await dispatchMockRequest(runtime, '/api/admin/embeddings')).json()
  assert.equal(embeddings.model, 'mock-embedding-v4')
})

test('后台运营看板按时间范围和自然周期聚合，卡片、图表与分布口径可对账', async () => {
  const runtime = createMockRuntime('admin')
  const response = await dispatchMockRequest(
    runtime,
    '/api/admin/dashboard?start=2026-08-01&end=2026-08-14&granularity=week',
  )
  assert.equal(response.status, 200)
  const dashboard = await response.json()

  assert.deepEqual(dashboard.period, {
    start: '2026-08-01',
    end: '2026-08-14',
    days: 14,
    granularity: 'week',
    timezone: 'CST',
  })
  assert.deepEqual(dashboard.series.map((row) => row.period_start), [
    '2026-07-27',
    '2026-08-03',
    '2026-08-10',
  ])
  assert.deepEqual(dashboard.series.map((row) => row.period_end), [
    '2026-08-02',
    '2026-08-09',
    '2026-08-16',
  ])
  assert.deepEqual(dashboard.series.map((row) => row.partial), [true, false, true])
  for (const field of ['new_users', 'conversations', 'user_turns', 'castings', 'agent_runs', 'agent_failed']) {
    assert.equal(
      dashboard.series.reduce((sum, row) => sum + row[field], 0),
      dashboard.summary[field],
      `${field} 的趋势合计应与摘要一致`,
    )
  }
  assert.equal(
    dashboard.breakdowns.systems.reduce((sum, row) => sum + row.count, 0),
    dashboard.summary.castings,
  )
  assert.equal(
    dashboard.breakdowns.agent_statuses.reduce((sum, row) => sum + row.count, 0),
    dashboard.summary.agent_runs,
  )
  assert.equal(
    dashboard.breakdowns.user_roles.find((row) => row.key === 'user')?.count,
    dashboard.summary.new_users,
  )
  const completed = dashboard.breakdowns.agent_statuses.find((row) => row.key === 'completed')?.count || 0
  const failed = dashboard.breakdowns.agent_statuses.find((row) => row.key === 'failed')?.count || 0
  assert.equal(
    dashboard.summary.agent_success_rate,
    Number((completed / (completed + failed)).toFixed(4)),
  )
  assert.equal(dashboard.quality.consistency_rate, dashboard.summary.reading_consistency_rate)
  assert.equal(
    dashboard.quality.consistent + dashboard.quality.inconsistent + dashboard.quality.unchecked,
    dashboard.quality.readings,
  )
  assert.equal(typeof dashboard.health.services.agent.ready, 'boolean')
  assert.equal(typeof dashboard.health.turn_queue.stale_running, 'number')
  assert.equal(dashboard.config_status.sms.provider, 'fake')
  assert.equal(dashboard.meta.scopes.series, 'selected_period')
  assert.match(dashboard.meta.sources.agent_runs, /conversation_turn_jobs/)
  assert.match(dashboard.generated_at, /^\d{4}-\d{2}-\d{2}T/)
})

test('后台运营看板默认最近 30 个自然日，并拒绝无效或过长区间', async () => {
  const runtime = createMockRuntime('admin')
  const defaults = await (await dispatchMockRequest(runtime, '/api/admin/dashboard')).json()
  assert.equal(defaults.series.length, 30)
  assert.equal(defaults.period.days, 30)
  assert.equal(defaults.period.granularity, 'day')

  const endOnly = await (await dispatchMockRequest(
    runtime,
    '/api/admin/dashboard?end=2026-06-15',
  )).json()
  assert.equal(endOnly.period.start, '2026-05-17')
  assert.equal(endOnly.period.end, '2026-06-15')

  const reversed = await dispatchMockRequest(
    runtime,
    '/api/admin/dashboard?start=2026-08-14&end=2026-08-01',
  )
  assert.equal(reversed.status, 422)

  const tooLong = await dispatchMockRequest(
    runtime,
    '/api/admin/dashboard?start=2025-01-01&end=2026-01-02',
  )
  assert.equal(tooLong.status, 422)

  const invalidGranularity = await dispatchMockRequest(
    runtime,
    '/api/admin/dashboard?granularity=quarter',
  )
  assert.equal(invalidGranularity.status, 422)
})

test('后台运营看板的服务与配置状态跟随 Dev Mock 当前配置', async () => {
  const runtime = createMockRuntime('admin')
  await dispatchMockRequest(runtime, '/api/admin/harness', {
    method: 'PUT',
    body: { active: false },
  })
  await dispatchMockRequest(runtime, '/api/admin/sms', {
    method: 'PUT',
    body: { enabled: false, skip_verify: true },
  })
  const dashboard = await (await dispatchMockRequest(runtime, '/api/admin/dashboard')).json()
  assert.equal(dashboard.health.services.agent.ready, false)
  assert.equal(dashboard.config_status.agent.configured, true)
  assert.equal(dashboard.config_status.agent.active, false)
  assert.equal(dashboard.config_status.sms.enabled, false)
  assert.equal(dashboard.config_status.sms.skip_verify, true)
})

test('修行写接口会回写图鉴和道行，后续读取保持一致', async () => {
  const runtime = createMockRuntime('member')
  const before = await (await dispatchMockRequest(runtime, '/api/cultivation/me')).json()
  const studied = await (await dispatchMockRequest(runtime, '/api/cultivation/dex/study', {
    method: 'POST', body: { codex: 'hexagram', key: '蒙' },
  })).json()
  assert.equal(studied.already, false)
  assert.equal(studied.dao_merit, before.dao_merit - 10)
  const dex = await (await dispatchMockRequest(runtime, '/api/cultivation/dex')).json()
  assert.equal(dex.books.find((book) => book.codex === 'hexagram').entries.some((entry) => entry.key === '蒙' && entry.way === '研习'), true)
})
