// 「直播看到的」与「重进看到的」必须是同一个界面。
//
// 这一组测试全部围着同一件事转：把一卷对话的事件流折一遍，得到的东西
// 要和当时直播出来的一模一样。缘主报过的三个毛病都在这里钉住——
// 卦象卡搬家、回执变裸 JSON、撤回的断语复活。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appendSay,
  applyEvent,
  askReceipt,
  emptyThread,
  isNearBottom,
  replayConversation,
  shouldFollow,
  splitAskAnswer,
  startTurn,
} from '../src/stage/lib/thread.js'

// ── 造一卷真实形状的案卷 ──────────────────────────────────────
// 时间戳按实测的真实交错来（见 conversations.py 里 created_at 那段注释）：
// 一轮里 user 消息最先落，卡片在流中途发，断语消息在整轮结束时才落。

const T = (ms) => new Date(1753776000000 + ms).toISOString()

const FROZEN_LINES = [
  { index: 1, value: 0, moving: false },
  { index: 2, value: 1, moving: true },
  { index: 3, value: 0, moving: false },
  { index: 4, value: 1, moving: false },
  { index: 5, value: 0, moving: false },
  { index: 6, value: 0, moving: true },
]

const chartCard = (name, layout = 'liuyao_transition') => ({
  card_type: 'chart',
  payload: { layout_type: layout, summary: { name } },
})

/** 一卷走完整流程的案卷：问 → 摇卦 → 断语（起卦轮，有卡）→ 追问（无卡）。 */
function fixture() {
  return {
    messages: [
      { seq: 1, role: 'user', content: '工作上有个机会拿不定主意', meta: {}, created_at: T(0) },
      { seq: 2, role: 'assistant', content: '此事宜用六爻。', meta: { turn: 'agentic' }, created_at: T(4000) },
      {
        seq: 3,
        role: 'assistant',
        content: '请缘主静心，摇动六次。',
        meta: { pending_ask: { ask_id: 'A1', kind: 'liuyao_shake', frozen: { lines: FROZEN_LINES } } },
        created_at: T(4010),
      },
      { seq: 4, role: 'user', content: '\n【缘主已完成】{"revealed": true}', meta: { ask_id: 'A1' }, created_at: T(4600) },
      {
        seq: 5,
        role: 'assistant',
        content: '卦已落定。\n\n此卦得自雷水解，变火地晋。',
        meta: { turn: 'agentic', consistent: true, casting_id: 44, system: 'liuyao' },
        created_at: T(22000),
      },
      { seq: 6, role: 'user', content: '有些听不懂，说直白些', meta: {}, created_at: T(22100) },
      {
        seq: 7,
        role: 'assistant',
        content: '好，贫道说直白的。',
        meta: { turn: 'agentic', consistent: null, casting_id: 44, system: 'liuyao' },
        created_at: T(30000),
      },
    ],
    events: [
      { seq: 1, event: 'thinking', data: {}, created_at: T(100) },
      { seq: 2, event: 'say', data: { text: '此事宜用六爻。' }, created_at: T(3900) },
      { seq: 3, event: 'ask', data: { ask_id: 'A1', kind: 'liuyao_shake', prompt: '请缘主静心，摇动六次。', lines: FROZEN_LINES }, created_at: T(4020) },
      { seq: 4, event: 'done', data: { awaiting: 'ask' }, created_at: T(4030) },
      { seq: 5, event: 'card', data: chartCard('解'), created_at: T(4700) },
      { seq: 6, event: 'say', data: { text: '卦已落定。' }, created_at: T(9000) },
      { seq: 7, event: 'say', data: { text: '此卦得自雷水解，变火地晋。', sep: true }, created_at: T(15000) },
      { seq: 8, event: 'meta', data: { consistent: true, merit: { gained: 90 } }, created_at: T(22010) },
      { seq: 9, event: 'done', data: {}, created_at: T(22020) },
      { seq: 10, event: 'say', data: { text: '好，贫道说直白的。' }, created_at: T(26000) },
      { seq: 11, event: 'done', data: {}, created_at: T(30010) },
    ],
  }
}

const assistants = (t) => t.messages.filter((m) => m.role === 'assistant')
const users = (t) => t.messages.filter((m) => m.role === 'user')

// ── 缘主报的问题 ────────────────────────────────────────────

test('卦象卡锚在起卦那一轮，不是最后一条回答', () => {
  const t = replayConversation(fixture())
  const withCards = assistants(t).filter((m) => m.cards.length)
  assert.equal(withCards.length, 1, '只有一条回答该带卡')
  assert.match(withCards[0].content, /卦已落定/, '带卡的必须是起卦那一轮')
  const last = assistants(t).at(-1)
  assert.equal(last.cards.length, 0, '追问轮没起新卦，不该有卡')
  assert.match(last.content, /说直白的/)
})

test('仪式回执重建出来，裸 JSON 不上屏', () => {
  const t = replayConversation(fixture())
  const reply = users(t).find((m) => m.receipt)
  assert.ok(reply, '摇完卦那条缘主气泡该带回执')
  assert.equal(reply.receipt.title, '六爻已定')
  assert.equal(reply.receipt.yao.length, 6, '六爻要画全')
  assert.equal(reply.receipt.note, '動爻 2、6')
  assert.equal(reply.content, '', '协议尾巴不是给缘主看的')
  for (const m of t.messages) {
    assert.doesNotMatch(m.content || '', /缘主已完成/, '任何气泡都不许露出协议标记')
  }
})

test('直播与重进的回执逐字相同——即使服务端把 result 最小化过', () => {
  // 直播拿到的是完整 result；重进拿到的是 _minimize_ask_result 之后那份。
  // askReceipt 只准读两条路都有的字段，所以两边必须出同一个回执。
  const ask = { kind: 'liuyao_shake', payload: { lines: [
    { position: 1, yinYang: '阴', moving: false },
    { position: 2, yinYang: '阳', moving: true },
  ] } }
  assert.deepEqual(askReceipt(ask, { revealed: true }), askReceipt(ask, {}))

  const fs = { kind: 'fengshui_form' }
  const live = askReceipt(fs, { birth_profile_id: 7, facing: '正南', birth: '1990-01-01' })
  const back = askReceipt(fs, { consent: true, handling: 'ephemeral', from_profile: true, facing: '正南' })
  assert.deepEqual(live, back, '坐向与「取自命簿」两条路都要看得见')
})

test('撤回的断语重进后仍标存疑，正文还在', () => {
  const detail = fixture()
  detail.events.splice(8, 0, {
    seq: 8.5, event: 'retract', data: { reason: '道长重新看了一遍盘，方才那几句作罢', issues: ['未提及本卦'] },
    created_at: T(21000),
  })
  const t = replayConversation(detail)
  const reading = assistants(t).find((m) => m.retracted)
  assert.ok(reading, '撤回态必须跨重进存活——否则被判不依盘面的断语会变回一段权威断语')
  assert.match(reading.content, /雷水解/, '撤回不是删除：话还要在')
})

// ── 两条路一致 ──────────────────────────────────────────────

test('同一串事件：直播折出来的 = 重进折出来的', () => {
  const detail = fixture()
  // 直播：按轮 startTurn + 逐事件 applyEvent
  let live = emptyThread()
  const feed = (from, to, opener) => {
    live = startTurn(live, opener)
    for (const e of detail.events.filter((x) => x.seq >= from && x.seq <= to)) {
      live = applyEvent(live, { type: e.event, data: e.data, seq: e.seq })
    }
  }
  feed(1, 4, { text: '工作上有个机会拿不定主意' })
  const pendingAsk = live.pendingAsk
  feed(5, 9, { receipt: askReceipt(pendingAsk, { revealed: true }) })
  feed(10, 11, { text: '有些听不懂，说直白些' })

  const back = replayConversation(detail)
  const shape = (t) => t.messages.map((m) => ({
    role: m.role,
    content: m.content,
    cards: m.cards.map((c) => c.title),
    receipt: m.receipt || null,
    retracted: m.retracted || null,
  }))
  assert.deepEqual(shape(back), shape(live))
})

test('say 事件折出来的正文与库里那条断语逐字相同', () => {
  // 这条性质是切轮校验的根据：前端 appendSay 与后端 Rhythm.parts 是同一条黏合规则。
  const detail = fixture()
  const folded = detail.events
    .filter((e) => e.event === 'say' && e.created_at > T(4600) && e.created_at < T(22000))
    .reduce((acc, e) => appendSay(acc, e.data), '')
  assert.equal(folded, detail.messages.find((m) => m.seq === 5).content)
})

// ── 病理形状 ────────────────────────────────────────────────

test('一轮里排两盘：两张卡都留在那一轮', () => {
  const detail = fixture()
  detail.events.splice(5, 0, { seq: 5.5, event: 'card', data: chartCard('今日黄历', 'huangli_almanac'), created_at: T(4800) })
  const t = replayConversation(detail)
  const withCards = assistants(t).filter((m) => m.cards.length)
  assert.equal(withCards.length, 1)
  assert.deepEqual(withCards[0].cards.map((c) => c.title), ['解', '今日黄历'],
    '黄历卡不该把六爻卦象顶掉——从前是「整卷只留最后一张」')
})

test('起卦那一轮模型一个字没说，卡片也不能丢', () => {
  const detail = fixture()
  detail.messages = detail.messages.filter((m) => m.seq !== 5)
  detail.events = detail.events.filter((e) => e.seq !== 6 && e.seq !== 7)
  const t = replayConversation(detail)
  assert.equal(assistants(t).filter((m) => m.cards.length).length, 1,
    '空正文的那一轮从前会被整条过滤掉，卡片跟着一起没')
})

test('ask 那条账本消息不成气泡', () => {
  const t = replayConversation(fixture())
  const dup = t.messages.filter((m) => (m.content || '').includes('摇动六次'))
  assert.equal(dup.length, 0, '引导语归面板管；当气泡还原会和面板里那句撞成两遍')
})

test('老会话的 ask 事件没有 lines：从 meta.pending_ask.frozen 补服务端那一份', () => {
  const detail = fixture()
  detail.events = detail.events.map((e) => (e.event === 'ask'
    ? { ...e, data: { ask_id: 'A1', kind: 'liuyao_shake', prompt: '请缘主静心，摇动六次。' } }
    : e))
  const t = replayConversation(detail)
  // 红线①：爻只能来自服务端。补不到就该是空，绝不能前端自己掷一副
  assert.equal(users(t).find((m) => m.receipt).receipt.yao.length, 6)
})

test('没有 created_at 的老事件不至于把整卷折塌', () => {
  const detail = fixture()
  detail.events = detail.events.map(({ created_at: _drop, ...rest }) => rest)
  const t = replayConversation(detail)
  assert.ok(t.messages.length > 0)
  assert.equal(users(t).length, 3, '缘主说过的话一句都不能少')
})

test('中途断掉的一轮不会让三个点一直跳', () => {
  const detail = fixture()
  detail.events = detail.events.filter((e) => e.seq !== 11)
  const t = replayConversation(detail)
  assert.equal(t.messages.some((m) => m.thinking), false)
})

test('旧轮晚到 error 在新轮终态刷新后不会串进新气泡', () => {
  const live = 'a'.repeat(32)
  const dead = 'b'.repeat(32)
  const detail = {
    turn_status: 'idle',
    messages: [
      { seq: 1, role: 'user', content: '旧问', meta: { turn_token: dead }, created_at: T(0) },
      { seq: 2, role: 'user', content: '新问', meta: { turn_token: live }, created_at: T(10000) },
      {
        seq: 3,
        role: 'assistant',
        content: '请补资料',
        meta: {
          turn_token: live,
          pending_ask: { ask_id: 'Q1', kind: 'birth_form', prompt: '请补资料' },
        },
        created_at: T(13000),
      },
    ],
    events: [
      // 维护任务在新 user 消息之后才为被回收的旧 job 补终态。
      { seq: 1, event: 'error', data: { message: '旧轮晚到失败' }, turn_token: dead, created_at: T(11000) },
      { seq: 2, event: 'ask', data: { ask_id: 'Q1', kind: 'birth_form', prompt: '请补资料' }, turn_token: live, created_at: T(14000) },
      { seq: 3, event: 'done', data: { awaiting: 'ask' }, turn_token: live, created_at: T(15000) },
    ],
  }

  const t = replayConversation(detail)
  const latest = assistants(t).at(-1)
  assert.doesNotMatch(latest.content, /旧轮晚到失败/)
  assert.equal(t.pendingAsk?.askId, 'Q1', '新轮的 ask 终态仍要完整回放')
})

test('无时间戳回放也按 turn_token 重组交错事件', () => {
  const live = 'c'.repeat(32)
  const dead = 'd'.repeat(32)
  const t = replayConversation({
    messages: [
      { seq: 1, role: 'user', content: '旧问', meta: { turn_token: dead } },
      { seq: 2, role: 'user', content: '新问', meta: { turn_token: live } },
    ],
    events: [
      { seq: 1, event: 'say', data: { text: '旧轮半句' }, turn_token: dead },
      { seq: 2, event: 'say', data: { text: '新轮正文' }, turn_token: live },
      { seq: 3, event: 'error', data: { message: '旧轮失败' }, turn_token: dead },
      { seq: 4, event: 'done', data: {}, turn_token: live },
    ],
  })

  const replies = assistants(t)
  assert.match(replies[0].content, /旧轮半句/)
  assert.match(replies[0].content, /旧轮失败/)
  assert.equal(replies[1].content, '新轮正文')
})

// ── 小件 ────────────────────────────────────────────────────

test('splitAskAnswer 拆得开、坏 JSON 也不炸', () => {
  assert.deepEqual(splitAskAnswer('\n【缘主已完成】{"numbers":[4,1,0]}'),
    { text: '', result: { numbers: [4, 1, 0] } })
  assert.deepEqual(splitAskAnswer('看看这个\n【缘主已完成】{坏'),
    { text: '看看这个', result: {} })
  assert.deepEqual(splitAskAnswer('普通一句话'), { text: '普通一句话', result: null })
})

test('appendSay：sep 才空行，同段连读', () => {
  assert.equal(appendSay('', { text: '一' }), '一')
  assert.equal(appendSay('一', { text: '二' }), '一二')
  assert.equal(appendSay('一', { text: '二', sep: true }), '一\n\n二')
  assert.equal(appendSay('一', { text: '   ' }), '一', '空句不该产生空段')
})

// ── 跟随滚动 ─────────────────────────────────────────────────
//
// 这两个判断是缘主抱怨「流式时一直在跳」之后抽出来的。跳动的来源不是文字本身，
// 是滚动：打字机 18ms 一次 setState，而跟随挂在 messages 上，于是一秒 55 次
// scrollTo 跟正在重排的文本抢同一帧。

test('内容没长高就不跟随——逐字追加时绝大多数帧行数不变', () => {
  assert.equal(shouldFollow(1200, 1200), false, '高度没变还滚，就是在跟文本重排抢帧')
  assert.equal(shouldFollow(1229, 1200), true, '换行了（+1 行）才该滚')
  // 内容变短也要跟（撤回一个 round 之后正文会缩），否则会卡在半空
  assert.equal(shouldFollow(900, 1200), true)
})

test('贴底判定留 80px 余量——打字机每帧都在顶高，严格贴底会误判成上滑', () => {
  // 正好贴底
  assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }), true)
  // 差 29px（刚长出一行还没滚）：仍算贴底，跟随不该断
  assert.equal(isNearBottom({ scrollHeight: 1029, scrollTop: 600, clientHeight: 400 }), true)
  // 缘主真的上滑了 300px：停止跟随
  assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 300, clientHeight: 400 }), false)
  // 阈值边界：差 80 不算贴底，差 79 算
  assert.equal(isNearBottom({ scrollHeight: 1080, scrollTop: 600, clientHeight: 400 }), false)
  assert.equal(isNearBottom({ scrollHeight: 1079, scrollTop: 600, clientHeight: 400 }), true)
})

test('短内容（不满一屏）永远算贴底——否则新一轮的回答一出现就判成「缘主在回看」', () => {
  assert.equal(isNearBottom({ scrollHeight: 300, scrollTop: 0, clientHeight: 400 }), true)
})
