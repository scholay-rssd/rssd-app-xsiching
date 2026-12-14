// 一卷对话在浏览器里的全部可重放状态，以及把它折出来的纯函数。
//
// ── 为什么有这个文件 ──────────────────────────────────────────
// 从前「直播」和「重进会话」是两套各写一遍界面的代码：直播靠 handleEvent 逐事件
// 更新，重进靠 assistantFromHistory / latestReadingCards / pendingAskFromHistory
// 按消息反推。两套代码画同一个界面，就必然漂移——实测漂了十项，其中三项是硬伤：
//
//   · 被红线②撤回的断语，重进后**变回一段没有任何说明的权威断语**
//     （撤回态只活在事件流里，反推那套根本不读事件）；
//   · 缘主自己的气泡里裸着一行 【缘主已完成】{"revealed": true}，
//     摇卦回执整块消失；
//   · 卦象卡从起卦那一轮**搬到最后一条回答**上；一轮里排两盘只剩一盘；
//     模型顺手查个黄历，黄历卡还会把六爻卦象顶掉。
//
// 病根是「反推」这件事本身：后端每一轮发的事件才是事实源，反推是拿结果猜过程。
// 所以这里只留一个折叠函数 applyEvent——直播、重进、断线续取三条路共用它。
// 漂移不是被逐项补上，而是**没有地方可以产生**了。
//
// 事件表从第一天起就全量落库（daozhang._emit 先写表再转 SSE 帧），GET 详情也全量
// 返回，所以这套对**库里已有的旧会话**同样成立，不需要迁移、不需要回填。

// ── 常量与小工具 ────────────────────────────────────────────

// 旧案卷的 reader_summary.method 是体系 key；这里仅做界面本地化。
// 新盘卡的标题来自 Agent presentation.summary，不再按 layout_type 猜。
export const METHOD_LABELS = {
  liuyao: '六爻卦盤',
  meihua: '梅花易數',
  cezi: '測字解意',
  bazi: '八字命盤',
  ziwei: '紫微命盤',
  huangli: '今日黃曆',
  fengshui: '八宅風水',
  qiufu: '福緣籤',
  xingming: '姓名五格',
  qimen: '奇門遁甲',
  liuren: '大六壬課',
}

export const RETRACT_FALLBACK = '剛才的解讀與盤面不一致，已標記為不再採用。請以最新解讀為準。'
export const NET_FALLBACK = '這次回答沒有完整送達，請稍後再試。'

// 仪式应答的协议尾巴（后端 agentic.ASK_DONE_MARK）。给模型看的，不是给缘主看的。
export const ASK_DONE_MARK = '【缘主已完成】'

// ── 跟随滚动的两个判断 ───────────────────────────────────────
//
// 抽出来是为了能测：它们原本埋在 AgentHome 的 effect 里，而那段逻辑的两次出错
// 都不是「写错了」而是「想岔了」——先是每帧都滚（打字机 18ms 一次 setState，
// 一秒 55 次滚动跟正在重排的文本抢同一帧，缘主看到的就是一直在跳），
// 后是自动滚动自己触发 onScroll、又被判成「缘主上滑了」。

/** 内容长高了才值得滚。
 *
 * 逐字追加时绝大多数帧只是把最后一行写长一点，行数没变、高度没变——
 * 那些帧滚动毫无意义，却每次都要打断浏览器正在做的文本重排。
 */
export function shouldFollow(scrollHeight, lastHeight) {
  return scrollHeight !== lastHeight
}

/** 还贴着底吗。
 *
 * 阈值 80px：打字机每帧都在把内容顶高，判「严格贴底」会因为一帧的差值
 * 误判成缘主上滑，跟随当场断掉——而长断语正是最需要跟随的场景。
 */
export function isNearBottom({ scrollHeight, scrollTop, clientHeight }, threshold = 80) {
  return scrollHeight - scrollTop - clientHeight < threshold
}


export function makeMessage(role, content = '', extra = {}) {
  return {
    id: `${role}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    role,
    content,
    cards: [],
    ...extra,
  }
}

/** 段落黏合。**只此一份。**
 *
 * sep=true 表示这一句另起一段（后端 Rhythm 据模型写的空行判定）。
 * 同段的句子连读——中文句子自带句号，各占一行就成了几十个等距单句，
 * 那正是「没有章法、阅读困难」的来源。
 *
 * 这条规则与后端 Rhythm.parts 逐字对应，而落库的 full_text 就是它 join 出来的。
 * 于是有一个很有用的性质：**把一轮的 say 事件折起来，必然与库里那条断语逐字相同**。
 * 下面 replayConversation 的切轮校验就靠它——对齐是算出来的，不是猜的。
 * 直播打字机也调这一个函数；各写一遍的话，刷新前后的排版迟早不一样，
 * 那比一直不分段更像界面坏了。
 */
export function sayGlue(prev, sep) {
  return prev ? (sep ? '\n\n' : '') : ''
}

export function appendSay(content, data = {}) {
  const text = (data.text || '').trim()
  if (!text) return content || ''
  const prev = content || ''
  return prev + sayGlue(prev, data.sep) + text
}

/** 一条消息给**人**看的正文。
 *
 * 落库的 content 是给模型的：可能带 ask 协议尾巴，也可能整段都是机器载荷
 * （图观摘要、组件排出的盘）。凡是给缘主看的地方——对话气泡、案卷回放——
 * 都走这一个函数，少走一处就漏一处。后端 conversations._reader_text 是同一口径。
 */
export function readerText(message) {
  if (!message) return ''
  const view = message.meta?.client_view || {}
  // 判**在不在**，不判空不空（见 startTurn 处同样的注释）
  if ('text' in view) return (view.text || '').trim()
  return splitAskAnswer(message.content || '').text
}

/** 剥掉喂模型的协议尾巴，并取回缘主交了什么。
 *
 * 在**读取侧**剥，是为了旧行新行一视同仁，且完全不动落库的那个字符串——
 * 它是模型的历史，改了模型就不知道缘主已经摇过卦，会原地再问一遍。
 */
export function splitAskAnswer(content = '') {
  const at = content.indexOf(ASK_DONE_MARK)
  if (at < 0) return { text: content, result: null }
  let result = {}
  try {
    result = JSON.parse(content.slice(at + ASK_DONE_MARK.length))
  } catch {
    result = {} // 更早的格式：剥掉即可，回执退化成「已呈给大师」
  }
  return { text: content.slice(0, at).trimEnd(), result }
}

// ── 仪式组件的入参与回执（两条路共用的唯一映射）──────────────

/** 各仪式组件要的入参。
 *
 * 六爻的 rawLines 是服务端 CSPRNG 掷定并冻结的那六爻（红线①）。给不出来时组件会
 * 退回自己 Math.random 掷——那样缘主摇出的卦和道长断的卦是两回事，刷新还会变，
 * 是这地方最伤信任的一种不一致。
 */
export function ritualPayload(kind, rawLines) {
  if (kind === 'birth_form') return { require_consent: true }
  if (kind === 'fengshui_form') {
    return {
      require_consent: true,
      directions: ['', '正北', '东北', '正东', '东南', '正南', '西南', '正西', '西北'],
    }
  }
  if (kind === 'meihua_numbers') return { count: 3, min: 1, max: 999 }
  if (kind === 'liuyao_shake') {
    return {
      lines: (rawLines || []).map((line) => ({
        position: line.index,
        yinYang: line.value === 1 ? '阳' : '阴',
        moving: Boolean(line.moving),
      })),
    }
  }
  return {}
}

export function askFromEvent(data = {}) {
  return {
    askId: data.ask_id,
    kind: data.kind,
    prompt: data.prompt,
    // data.lines 是服务端掷定的那六爻；铜钱组件要演的就是它
    payload: ritualPayload(data.kind, data.lines),
    // 一事一卦：重摇交回的是原卦。不说明白，缘主会以为是界面坏了
    replayed: Boolean(data.replayed),
  }
}

/** 仪式提交的回执：把「我交了什么」摆进对话。
 *
 * 摇卦/报数/报生辰都没有文字，从前提交完对话里只多出道长的一段话，
 * 缘主自己交上去的东西一点痕迹都没有——按下去像什么都没发生。
 *
 * **不变式**：直播传进来的是完整 result，重进传进来的是服务端最小化过的那份
 * （_minimize_ask_result），两者必须输出**逐字相同**的回执。所以这里只准读
 * numbers / facing / from_profile|birth_profile_id / ask.payload.lines
 * 这几项——它们是两条路都拿得到的。多读一个字段，回执就会刷新前后不一样。
 *
 * 生辰**不回显原文**：它是敏感个人信息，服务端那边刚做过最小化，
 * 回执上再抄一遍就白做了。
 */
export function askReceipt(ask, result = {}) {
  const kind = ask?.kind
  if (kind === 'meihua_numbers') {
    return {
      kind,
      title: '已報三數',
      // 与填写时同形：还是那三个格子，只是已经封定
      tiles: (result.numbers || []).map((n, i) => ({ cap: `第${'一二三'[i] || i + 1}数`, v: String(n) })),
    }
  }
  if (kind === 'liuyao_shake') {
    // 与铜钱组件同形：把摇定的六爻画出来（初爻在下，与盘面一致）。
    // 爻取自 ask.payload——也就是服务端冻结的那份，不是缘主提交回来的
    // （提交的 {revealed:true} 本来就不带爻，红线①不允许前端持有掷出权）。
    const lines = ask?.payload?.lines || []
    return {
      kind,
      title: '六爻已定',
      yao: [...lines].reverse().map((l) => ({
        yang: l.yinYang === '阳', moving: Boolean(l.moving), position: l.position,
      })),
      note: lines.some((l) => l.moving)
        ? `動爻 ${lines.filter((l) => l.moving).map((l) => l.position).join('、')}`
        : '無動爻',
    }
  }
  if (kind === 'qian_tube') return { kind, title: '籤已求得', note: '籤已落定，待道長解籤' }
  if (kind === 'birth_form') {
    return {
      kind,
      title: '生辰資訊已提交',
      chips: [(result.birth_profile_id || result.from_profile) ? '已使用檔案中的生辰檔' : '出生年月日時'],
      note: '僅供本次排盤使用，不會保存到問卦記錄',
    }
  }
  if (kind === 'fengshui_form') {
    return {
      kind,
      title: '住宅資訊已提交',
      chips: [
        (result.birth_profile_id || result.from_profile) ? '已使用檔案中的生辰檔' : '出生年份與性別',
        ...(result.facing ? [`坐向：${result.facing}`] : []),
      ],
    }
  }
  return { kind, title: '已提交給道長' }
}

// ── 卡片 ────────────────────────────────────────────────────

function readingText(payload = {}) {
  const sections = Array.isArray(payload.sections) ? payload.sections : []
  return sections
    .map((section) => [section.title || section.heading, section.text || section.body || section.content]
      .filter(Boolean)
      .join('\n'))
    .filter(Boolean)
    .join('\n\n')
}

function chartTitle(payload = {}) {
  return payload.summary?.name || payload.title || '盘面已生成'
}

export function cardFromEvent(data = {}) {
  const kind = data.card_type || data.kind || 'chart'
  const payload = data.payload || {}
  return kind === 'reading_scroll'
    ? { kind, payload, text: readingText(payload) }
    : { kind, payload, title: chartTitle(payload) }
}

// ── 折叠 ────────────────────────────────────────────────────

export function emptyThread() {
  return { messages: [], activeId: null, choices: [], pendingAsk: null, lastEventSeq: 0 }
}

/** 一轮的开始：缘主气泡（可带回执）+ 一条等着被填的道长气泡。 */
export function startTurn(thread, {
  text = '', receipt = null, imageUrl = '', seedCards = [], photoKey = '', photoId = 0,
} = {}) {
  const assistant = makeMessage('assistant', '', {
    thinking: true,
    cards: Array.isArray(seedCards) ? seedCards : [],
  })
  return {
    ...thread,
    messages: [
      ...thread.messages,
      // 仪式提交（报数/摇卦/生辰）没有文字，只有回执——那也是一条缘主气泡。
      // 从前什么都不留：按完提交对话里只多出道长的一段话，像什么都没发生。
      ...(text || receipt || imageUrl || photoKey || photoId
        ? [makeMessage('user', text, {
          ...(imageUrl ? { imageUrl } : {}),
          ...(receipt ? { receipt } : {}),
          // 两个标识都留：
          //   photoKey —— 本机 IndexedDB 里的缩略图，重进这台机子时秒出，不走网。
          //   photoId  —— 服务端对象存储里那一张（stored_objects.id）。
          // 只有前者时，换台设备重进同一卷对话，图就凭空没了；
          // 有了后者，本机缓存没命中就回服务端取（见 AgentHome 的取回那段）。
          ...(photoKey ? { photoKey } : {}),
          ...(photoId ? { photoId } : {}),
        })]
        : []),
      assistant,
    ],
    activeId: assistant.id,
    choices: [],
    pendingAsk: null,
  }
}

/** 一条事件 → 新的 thread。纯函数：无 React、无副作用、不看时钟。
 *
 * trace（等待层手记）与 meta.merit（道行 toast）**不进这里**：它们是瞬时物，
 * 重进会话时不能把一年前那次「道行 +10」再弹一遍。副作用留在 AgentHome 的薄壳里。
 */
export function applyEvent(thread, event = {}) {
  const { type, data = {}, seq = 0 } = event
  const next = { ...thread, lastEventSeq: Math.max(thread.lastEventSeq || 0, seq || 0) }
  const patch = (fn) => ({
    ...next,
    messages: next.messages.map((m) => (m.id === next.activeId ? fn(m) : m)),
  })
  switch (type) {
    case 'say':
      return patch((m) => ({ ...m, thinking: false, content: appendSay(m.content, data) }))
    case 'thinking':
      return patch((m) => ({ ...m, thinking: true }))
    case 'retract':
      // 红线②：标为存疑，**不删正文**。
      // 从前是拿一行 reason 覆盖 content——缘主等了半分钟，到手一句
      // 「方才那几句作罢」，断语没了也不知道为什么，比看到一段有瑕疵的话更糟。
      return patch((m) => ({ ...m, thinking: false, retracted: data.reason || RETRACT_FALLBACK }))
    case 'rewind':
      // 与 retract 不同：这是 executor 作废重打（模型输出出过协议乱码），残缺前缀
      // 不是「存疑的断语」而是垃圾——清掉在途正文，完整重打版随后重新流入。
      //
      // **只撤这一个 round**：data.kept 是后端回滚之后剩下的正文。
      // 从前这里无条件 content:''，把这一轮说过的话全抹掉——而 executor 撤的
      // 只是一个 round，round 1 里那句缘主真正需要的话（「此事宜用六爻，因为…」）
      // 跟着一起没了，落库正文里它还在，屏幕和库对不上。
      // kept 缺失（老后端）时退回整轮清空，与从前逐字相同。
      return patch((m) => ({
        ...m,
        thinking: true,
        content: typeof data.kept === 'string' ? data.kept : '',
      }))
    case 'insight':
      // 推演的洞见层（layer.synthesis）：补进这一轮那张盘已有的 insight_layers。
      //
      // 单发一层而不是重发整张卡，是因为卡先于断语就发出去了（好让图先到、
      // 说的话有锚），重发会让盘在屏幕上闪一下。这里按 layer id 覆盖同名层，
      // 所以重连补帧或换用神重算再发一次都不会叠出两层。
      //
      // 只补到**这一轮自己产的**卦象卡上：追问轮沿用上一轮的盘时不发 insight，
      // 也就不会把上一轮的推演结论贴到这一轮的气泡上。
      if (!data.id) return next
      return patch((m) => ({
        ...m,
        cards: (m.cards || []).map((c) => (
          c.kind === 'chart' && c.payload
            ? {
                ...c,
                payload: {
                  ...c.payload,
                  insight_layers: [
                    ...(c.payload.insight_layers || []).filter((l) => l.id !== data.id),
                    data,
                  ],
                },
              }
            : c
        )),
      }))
    case 'card':
      // 卡片挂在**产它的那一轮**那条气泡上。
      // 从前重进走的是「整卷最后一张卦象卡挂到最后一条 agentic 消息」，于是
      // 追问一句卦象卡就搬家；一轮里排两盘只剩一盘；黄历卡还会把六爻卦象顶掉。
      // 谁产的挂谁——所以这里不需要任何锚点推断。
      return patch((m) => ({ ...m, cards: [...(m.cards || []), cardFromEvent(data)] }))
    case 'choices':
      return { ...next, choices: Array.isArray(data.items) ? data.items : [] }
    case 'ask':
      return { ...next, pendingAsk: askFromEvent(data) }
    case 'quota':
    case 'conflict':
    case 'error':
      return patch((m) => ({
        ...m,
        thinking: false,
        content: appendSay(m.content, { text: data.message || NET_FALLBACK, sep: true }),
      }))
    case 'done':
      return patch((m) => ({ ...m, thinking: false }))
    default:
      return next
  }
}

// ── 重进会话：把消息与事件并成一条时间线折一遍 ────────────────

// 详情接口的事件宽容归一：{seq,type,data} / {id,event,...} 都吃得下
function normalizeEvent(raw) {
  if (!raw || typeof raw !== 'object') return null
  const type = raw.type || raw.event || 'message'
  const seq = raw.seq ?? raw.id ?? 0
  const data = raw.data && typeof raw.data === 'object' ? raw.data : raw
  const turnToken = typeof (raw.turn_token ?? raw.turnToken) === 'string'
    ? (raw.turn_token ?? raw.turnToken).trim()
    : ''
  return { type, seq, data, at: raw.created_at || null, turnToken }
}

const stamp = (v) => {
  const t = v ? Date.parse(v) : NaN
  return Number.isNaN(t) ? null : t
}

/** 老会话的 ask 事件里没有 lines；冻结盘一直存在 ask 消息的 meta.pending_ask.frozen。
 *  补的仍是**服务端那一份**——前端一颗铜钱都不掷（红线①）。 */
function frozenByAskId(messages = []) {
  const out = {}
  for (const m of messages) {
    const p = m?.meta?.pending_ask
    if (p?.ask_id && p.frozen) out[p.ask_id] = p.frozen
  }
  return out
}

const enrichAsk = (event, frozen) => (
  event.type === 'ask' && !event.data?.lines && frozen[event.data?.ask_id]?.lines
    ? { ...event, data: { ...event.data, lines: frozen[event.data.ask_id].lines } }
    : event
)

/** 按时间戳把消息与事件并成一条时间线。
 *
 * 时间戳相同时**事件排在消息前面**：一轮里卡片先发、断语消息最后才落，
 * 万一撞上同一刻，让卡片留在本轮才是安全的那一侧（漏到下一轮就是错位）。
 */
function timelineByClock(messages, events) {
  return [
    ...messages.map((m, i) => ({ at: stamp(m.created_at), rank: 1, ord: i, msg: m })),
    ...events.map((e, i) => ({ at: stamp(e.at), rank: 0, ord: i, evt: e })),
  ].sort((a, b) => (a.at !== b.at ? a.at - b.at : (a.rank - b.rank || a.ord - b.ord)))
}

/** 退路：事件没有 created_at 时按「轮」配对。
 *
 * 什么时候会走到这里：后端比前端旧（部署不是原子的，中间有个窗口），
 * 或者更早的行确实没有时间戳。这条路推断的是轮界，不如时钟准，
 * 但比「所有事件排在所有消息前面」强得多——那样会把缘主的气泡和回执一起弄丢。
 *
 * 轮界两条（对着 agentic.py 的四种轮形）：
 *   · 事件侧：done / error 收一轮（出错轮没有 done，error 就是它的收尾）；
 *   · 消息侧：一条 user 消息开一轮，其后的 assistant 消息都属于这一轮。
 */
function timelineByTurns(messages, events) {
  const turns = []
  for (const m of messages) {
    if (m.role === 'user' || !turns.length) turns.push([])
    turns[turns.length - 1].push(m)
  }

  // New durable rows carry a logical turn identity on both the reservation message and
  // every event.  Use it before the legacy terminal-count heuristic: a reclaimed old job
  // may append its error *after* the next turn has emitted text, so global seq order can
  // legitimately interleave two turns.
  const turnByToken = new Map()
  turns.forEach((turn, index) => {
    for (const message of turn) {
      const token = typeof message?.meta?.turn_token === 'string'
        ? message.meta.turn_token.trim()
        : ''
      if (token) turnByToken.set(token, index)
    }
  })

  let groups
  if (turnByToken.size) {
    groups = turns.map(() => [])
    let legacyIndex = 0
    for (const event of events) {
      if (event.turnToken) {
        const target = turnByToken.get(event.turnToken)
        // A non-empty unknown token cannot safely be attached to whichever bubble happens
        // to be current.  It belongs to a deleted/foreign stale attempt; omit it.
        if (target !== undefined) groups[target].push(event)
        continue
      }
      // Untagged rows predate turn identity.  Preserve their former terminal grouping for
      // rolling upgrades instead of dropping old archives.
      groups[legacyIndex] ??= []
      groups[legacyIndex].push(event)
      if (event.type === 'done' || event.type === 'error') legacyIndex += 1
    }
  } else {
    groups = []
    let cur = []
    for (const event of events) {
      cur.push(event)
      if (event.type === 'done' || event.type === 'error') { groups.push(cur); cur = [] }
    }
    if (cur.length) groups.push(cur)
  }

  const line = []
  const n = Math.max(groups.length, turns.length)
  for (let i = 0; i < n; i += 1) {
    // 一轮之内：缘主先说 → 事件流 → 道长那条消息收尾
    const turn = turns[i] || []
    const head = turn[0]?.role === 'user' ? turn.slice(0, 1) : []
    for (const m of head) line.push({ msg: m })
    for (const e of groups[i] || []) line.push({ evt: e })
    for (const m of turn.slice(head.length)) line.push({ msg: m })
  }
  return line
}

/** 把一卷案卷折成终态 thread。
 *
 * 消息与事件是两张表、两个独立的 seq 计数器，号码不可比。但两张表的 created_at
 * 都由数据库在各自事务里打，严格按发生顺序递增——把它们并成一条时间线即可精确切轮：
 *
 *   缘主消息 → 开一轮；事件 → applyEvent；道长消息 → 收尾。
 */
export function replayConversation(detail = {}) {
  const messages = Array.isArray(detail.messages) ? detail.messages : []
  const events = (detail.events || []).map(normalizeEvent).filter(Boolean)
  const frozen = frozenByAskId(messages)

  const dated = events.every((e) => stamp(e.at) !== null)
    && messages.every((m) => stamp(m.created_at) !== null)
  const line = dated
    ? timelineByClock(messages, events)
    : timelineByTurns(messages, events)

  let thread = emptyThread()
  let open = false
  let openTurnToken = ''
  for (const item of line) {
    if (item.evt) {
      // 事件早于任何缘主消息（老卷的开场轮）：先把轮开出来，否则事件无处可落
      if (!open) { thread = startTurn(thread); open = true }
      // With timestamps, a stale attempt's terminal event appears exactly where it was
      // committed: possibly inside a newer turn.  Never fold a known different identity
      // into the current assistant bubble.  Empty tokens remain legacy-compatible.
      if (item.evt.turnToken && openTurnToken
          && item.evt.turnToken !== openTurnToken) continue
      thread = applyEvent(thread, enrichAsk(item.evt, frozen))
      continue
    }
    const m = item.msg
    if (m.role === 'user') {
      const { text, result } = splitAskAnswer(m.content || '')
      const askId = m.meta?.ask_id
      // thread.pendingAsk 正是**上一轮的 ask 事件**刚写进去的那份，与直播里
      // submitAsk 拿到的 pendingAsk 同形状、同一份服务端数据。所以两条路调同一个
      // askReceipt，出同一个回执——这就是「两条路一个界面」的落点。
      const receipt = askId && result && thread.pendingAsk?.askId === askId
        ? askReceipt(thread.pendingAsk, result)
        : null
      // client_view：发给模型的 text 是机器载荷时（图观摘要、组件排出的盘），
      // 缘主这条气泡该显示的是这里面那句短的，外加一张回执。
      // 没有它的话，重进后缘主会看到一整段【图观·手相】当成自己打的字。
      const view = m.meta?.client_view || {}
      thread = startTurn(thread, {
        // `'text' in view` 而不是 `view.text || text`：客户端仪式组件交上来的
        // client_view.text 是**刻意的空串**——那一轮气泡只显示回执。
        // 用 `||` 回退，重进后又变回整段「六爻已成：本卦…」当成缘主打的字，
        // 直播是对的（用的 ??）、重进是错的，两条路当场分叉。
        text: 'text' in view ? view.text : text,
        receipt: view.receipt || receipt,
        seedCards: (view.cards || []).map((c) => cardFromEvent(c)),
        photoKey: view.photo_key || '',
        photoId: view.photo_id || 0,
      })
      open = true
      openTurnToken = typeof m.meta?.turn_token === 'string'
        ? m.meta.turn_token.trim()
        : ''
      continue
    }
    // ask 那条助手消息只是账本（meta.pending_ask），不成气泡——
    // 直播路径从不显示它，重进也不该显示。从前它被当普通气泡还原，于是同一句
    // 「烦请缘主将生辰赐下」在气泡里和面板里各出现一遍。
    if (m.meta?.pending_ask) continue
    if (!open) { thread = startTurn(thread); open = true }
    // 断语消息收尾：正文以库里那份为准。
    // 正常情况下它与 say 事件折出来的逐字相同（见 appendSay 的注释）；不同就说明
    // 这一轮的事件有缺口（中途崩过、或更老的卷事件不全）——那就以消息为准补上，
    // 而不是让缘主看见半句话。
    const saved = m.content || ''
    thread = {
      ...thread,
      messages: thread.messages.map((x) => (x.id === thread.activeId
        ? { ...x, thinking: false, content: saved || x.content }
        : x)),
    }
  }

  // 中途断掉的轮会把 thinking 留成 true：三个点会在一卷早已结束的对话里一直跳
  return { ...thread, messages: thread.messages.map((m) => ({ ...m, thinking: false })) }
}
