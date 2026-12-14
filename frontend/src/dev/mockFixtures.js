const pad = (value) => String(value).padStart(2, '0')
const dateKey = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const nowIso = () => new Date().toISOString()
/** 错开 mock 时间戳，避免时间游标全显示成同一分钟。 */
const agoIso = (daysAgo, hour = 12, minute = 0) => {
  const date = new Date()
  date.setHours(hour, minute, 0, 0)
  date.setDate(date.getDate() - daysAgo)
  return date.toISOString()
}

function ageFromBirthDate(isoDate, at = new Date()) {
  const [year, month, day] = String(isoDate || '').split('-').map(Number)
  if (!year || !month || !day) return null
  let age = at.getFullYear() - year
  const md = (at.getMonth() + 1) * 100 + at.getDate()
  if (md < month * 100 + day) age -= 1
  return age >= 0 ? age : null
}

function stamp(daysAgo, hour, minute) {
  const at = agoIso(daysAgo, hour, minute)
  return { created_at: at, updated_at: at, confirmed_at: at, last_seen_at: at }
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86400000

function parseIsoDay(value) {
  if (!ISO_DAY.test(String(value || ''))) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date
}

const utcDayKey = (date) => date.toISOString().slice(0, 10)
const plusUtcDays = (date, days) => new Date(date.getTime() + days * DAY_MS)

function dashboardBucket(date, granularity) {
  if (granularity === 'month') {
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-01`
  }
  if (granularity === 'week') {
    const mondayOffset = (date.getUTCDay() + 6) % 7
    return utcDayKey(plusUtcDays(date, -mondayOffset))
  }
  return utcDayKey(date)
}

function dashboardBucketEnd(start, granularity) {
  const date = parseIsoDay(start)
  if (granularity === 'month') {
    return utcDayKey(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)))
  }
  if (granularity === 'week') return utcDayKey(plusUtcDays(date, 6))
  return start
}

/**
 * 生成可复现的后台日指标。数值只用于验证筛选、聚合与图表交互；真实指标由
 * `/api/admin/dashboard` 在服务端按同一口径汇总，前端不应拿这些公式算生产数据。
 */
function dashboardDay(date) {
  const ordinal = Math.floor(date.getTime() / DAY_MS)
  const weekend = [0, 6].includes(date.getUTCDay())
  const newUsers = (weekend ? 3 : 5) + (ordinal % 5)
  const castings = (weekend ? 12 : 18) + (ordinal % 11)
  const conversations = castings + 3 + (ordinal % 3)
  const completedConversations = Math.max(0, conversations - 2 - (ordinal % 4))
  const agentRuns = completedConversations + 2 + (ordinal % 3)
  const agentFailed = ordinal % 11 === 0 ? 2 : (ordinal % 5 === 0 ? 1 : 0)
  const agentRunning = ordinal % 17 === 0 ? 1 : 0
  const agentQueued = ordinal % 23 === 0 ? 1 : 0
  const agentCompleted = Math.max(0, agentRuns - agentFailed - agentRunning - agentQueued)
  const readings = Math.max(0, castings - (ordinal % 4))
  const inconsistentReadings = ordinal % 13 === 0 ? 1 : 0
  const uncheckedReadings = ordinal % 7 === 0 ? 1 : 0
  return {
    period_start: utcDayKey(date),
    new_users: newUsers,
    active_users: (weekend ? 32 : 45) + (ordinal % 17),
    conversations,
    castings,
    completed_conversations: completedConversations,
    user_turns: agentRuns + 2 + (ordinal % 4),
    agent_runs: agentRuns,
    agent_completed: agentCompleted,
    agent_failed: agentFailed,
    agent_running: agentRunning,
    agent_queued: agentQueued,
    readings,
    consistent_readings: Math.max(0, readings - inconsistentReadings - uncheckedReadings),
    inconsistent_readings: inconsistentReadings,
    unchecked_readings: uncheckedReadings,
  }
}

function apportionedBreakdown(total, weights) {
  if (!total) return weights.map(([key]) => ({ key, count: 0, share: 0 }))
  const rows = weights.map(([key, weight]) => ({ key, count: Math.floor(total * weight) }))
  let remainder = total - rows.reduce((sum, row) => sum + row.count, 0)
  for (let index = 0; remainder > 0; index = (index + 1) % rows.length, remainder -= 1) {
    rows[index].count += 1
  }
  return rows.map((row) => ({ ...row, share: Number((row.count / total).toFixed(4)) }))
}

/** Dev Mock 的 `/api/admin/dashboard` 响应，支持自然日、自然周和自然月聚合。 */
export function adminDashboardFixture({ start, end, granularity = 'day' } = {}) {
  const today = parseIsoDay(dateKey())
  const endDate = parseIsoDay(end) || today
  const startDate = parseIsoDay(start) || plusUtcDays(endDate, -29)
  const daily = []
  for (let cursor = startDate; cursor <= endDate; cursor = plusUtcDays(cursor, 1)) {
    daily.push(dashboardDay(cursor))
  }

  const buckets = new Map()
  for (const row of daily) {
    const key = dashboardBucket(parseIsoDay(row.period_start), granularity)
    const bucketEnd = dashboardBucketEnd(key, granularity)
    const bucket = buckets.get(key) || {
      period_start: key,
      period_end: bucketEnd,
      partial: key < utcDayKey(startDate) || bucketEnd > utcDayKey(endDate),
      new_users: 0,
      active_users: 0,
      conversations: 0,
      user_turns: 0,
      castings: 0,
      agent_runs: 0,
      agent_completed: 0,
      agent_failed: 0,
    }
    bucket.new_users += row.new_users
    // 时间序列的活跃用户是每个桶内去重后的量；Mock 没有用户明细，用接近峰值的
    // 稳定近似，且总览的全区间去重值不会由各桶简单相加。
    bucket.active_users = Math.max(bucket.active_users, row.active_users)
    bucket.conversations += row.conversations
    bucket.user_turns += row.user_turns
    bucket.castings += row.castings
    bucket.agent_runs += row.agent_runs
    bucket.agent_completed += row.agent_completed
    bucket.agent_failed += row.agent_failed
    buckets.set(key, bucket)
  }
  const series = [...buckets.values()]
  const sum = (field) => daily.reduce((total, row) => total + row[field], 0)
  const agentRuns = sum('agent_runs')
  const agentFailed = sum('agent_failed')
  const completed = sum('agent_completed')
  const running = sum('agent_running')
  const queued = sum('agent_queued')
  const checkedReadings = sum('consistent_readings') + sum('inconsistent_readings')
  const newUsers = sum('new_users')
  const summary = {
    new_users: newUsers,
    active_users: daily.length ? Math.round(Math.max(...daily.map((row) => row.active_users)) + daily.length * 0.7) : 0,
    conversations: sum('conversations'),
    completed_conversations: sum('completed_conversations'),
    user_turns: sum('user_turns'),
    castings: sum('castings'),
    agent_runs: agentRuns,
    agent_success_rate: completed + agentFailed ? Number((completed / (completed + agentFailed)).toFixed(4)) : null,
    agent_failed: agentFailed,
    readings: sum('readings'),
    reading_consistency_rate: checkedReadings
      ? Number((sum('consistent_readings') / checkedReadings).toFixed(4))
      : null,
  }
  const quality = {
    readings: summary.readings,
    consistent: sum('consistent_readings'),
    inconsistent: sum('inconsistent_readings'),
    unchecked: sum('unchecked_readings'),
    consistency_rate: summary.reading_consistency_rate,
  }

  const guestSignups = Math.round(newUsers * 1.7)
  const adminSignups = daily.length >= 180 ? 1 : 0
  const userRoleTotal = newUsers + guestSignups + adminSignups
  const generatedAt = nowIso()
  return {
    period: {
      start: utcDayKey(startDate),
      end: utcDayKey(endDate),
      days: daily.length,
      granularity,
      timezone: 'CST',
    },
    summary,
    series,
    quality,
    breakdowns: {
      systems: apportionedBreakdown(summary.castings, [
        ['liuyao', 0.36], ['meihua', 0.2], ['bazi', 0.16], ['huangli', 0.12],
        ['ziwei', 0.08], ['fengshui', 0.05], ['qiufu', 0.03],
      ]),
      agent_statuses: [
        { key: 'completed', count: completed },
        { key: 'failed', count: agentFailed },
        { key: 'running', count: running },
        { key: 'queued', count: queued },
      ].map((row) => ({ ...row, share: agentRuns ? Number((row.count / agentRuns).toFixed(4)) : 0 })),
      user_roles: [
        { key: 'guest', count: guestSignups },
        { key: 'user', count: newUsers },
        { key: 'admin', count: adminSignups },
      ].map((row) => ({ ...row, share: userRoleTotal ? Number((row.count / userRoleTotal).toFixed(4)) : 0 })),
      login_channels: apportionedBreakdown(newUsers + guestSignups, [
        ['phone', 0.58], ['wechat', 0.3], ['passkey', 0.12],
      ]),
    },
    health: {
      services: {
        deterministic_engine: { ready: true, engines: ['liuyao', 'meihua', 'bazi', 'ziwei', 'huangli', 'fengshui', 'qiufu', 'qimen', 'liuren'] },
        agent: { ready: true, model: 'qwen3.7-flash' },
        embeddings: { ready: true, model: 'mock-embedding-v3' },
      },
      turn_queue: {
        state: 'busy',
        queued: 3,
        running: 1,
        stale_running: 0,
        oldest_pending_at: agoIso(0, 9, 12),
      },
    },
    config_status: {
      agent: { configured: true, active: true, model: 'qwen3.7-flash' },
      embeddings: { configured: true, model: 'mock-embedding-v3' },
      wechat: { configured: true, enabled: true },
      sms: { configured: true, enabled: true, provider: 'fake', skip_verify: false },
    },
    meta: {
      source: 'transactional_database',
      freshness: 'live',
      scopes: {
        summary: 'selected_period',
        series: 'selected_period',
        quality: 'selected_period',
        breakdowns: 'selected_period',
        health: 'current_snapshot',
        config_status: 'current_snapshot',
      },
      sources: {
        users: 'users.created_at',
        activity: 'conversation_messages + castings',
        conversations: 'conversations.created_at',
        agent_runs: 'conversation_turn_jobs.created_at/status',
        readings: 'readings.created_at/consistent',
        login_channels: 'user_identities.created_at/provider',
      },
      metric_definitions: {
        new_users: '期间新建且当前角色为 user 的正式账号，不含访客与管理员',
        active_users: '期间有计费有效用户消息或起卦行为的非管理员去重用户，包含访客',
        completed_conversations: '期间创建的 Agent 轮次中，至少有一轮完成的去重会话',
        agent_success_rate: '已完成轮次 /（已完成轮次 + 失败轮次），排除排队与运行中',
        reading_consistency_rate: '一致解读 /（一致解读 + 不一致解读），排除尚未检查',
      },
    },
    generated_at: generatedAt,
  }
}

function userFor(scenario) {
  if (scenario === 'guest') {
    return { id: 9001, email: 'guest_9001@anon.local', role: 'guest', created_at: nowIso(), phone_masked: null, nickname: null, login_methods: [] }
  }
  const admin = scenario === 'admin'
  return {
    id: admin ? 1 : 42,
    email: admin ? 'admin@example.com' : 'yuan@example.com',
    role: admin ? 'admin' : 'user',
    created_at: '2025-10-08T08:00:00+08:00',
    phone_masked: '138****5678',
    nickname: admin ? '值守道童' : '清和',
    login_methods: ['phone', 'password'],
  }
}

// 与后端 backend/app/memory/case_notes.py 同一套标签，保持 Mock 案卷摘要口径一致。
const METHOD_LABELS = {
  liuyao: '六爻',
  meihua: '梅花易数',
  bazi: '八字',
  ziwei: '紫微斗数',
  huangli: '黄历',
  qiufu: '求籤',
  fengshui: '风水',
  face: '面相',
  palm: '手相',
}

/** 把 reader_summary 组装成记忆卡片的 Markdown 正文，镜像 backend 的 render_case_markdown。 */
function renderCaseMarkdown(summary) {
  const lines = []
  const method = summary?.method
  if (method) lines.push(`**术法**：${METHOD_LABELS[method] || method}`)
  const context = String(summary?.context || '').trim()
  if (context) lines.push(`**背景**：${context}`)
  const findings = (summary?.key_findings || []).map((item) => String(item).trim()).filter(Boolean)
  if (findings.length) lines.push(`**发现**：\n${findings.map((item) => `- ${item}`).join('\n')}`)
  const recommendations = (summary?.recommendations || []).map((item) => String(item).trim()).filter(Boolean)
  if (recommendations.length) lines.push(`**建议**：\n${recommendations.map((item) => `- ${item}`).join('\n')}`)
  const followUp = String(summary?.follow_up_at || '').trim()
  if (followUp) lines.push(`**回访**：${followUp}`)
  return lines.join('\n\n')
}

/** 把一条会话投影成 kind="case" 的问卦记录笔记，镜像 backend 的 sync_case_note。 */
function caseNoteFor(row, id) {
  const summary = row.reader_summary || {}
  const at = row.updated_at || nowIso()
  return {
    id,
    title: summary.question || row.title || '未题之问',
    slug: `case-${row.id}`,
    kind: 'case',
    body_md: renderCaseMarkdown(summary),
    status: 'active',
    source_type: 'agent',
    source_ref: row.id,
    person_id: null,
    quote: null,
    importance: 3,
    mention_count: 0,
    verify: null, // 应验只挂预言记忆
    confirmed_at: at,
    last_seen_at: at,
    created_at: at,
    updated_at: at,
  }
}

function conversation(id, title, preview, method, updatedAt, verify = 'pending') {
  return {
    id,
    title,
    preview,
    verify,
    updated_at: updatedAt,
    reader_summary: {
      question: title,
      context: '用于 Dev Mock 的完整案卷样本。',
      method,
      key_findings: ['眼下宜先稳住节奏', '关键在沟通与边界'],
      recommendations: ['先完成可逆的一步', '三日后再复盘'],
      follow_up_at: dateKey(new Date(Date.now() + 3 * 86400000)),
      verification: verify,
    },
  }
}

function detailFor(row) {
  const t0 = new Date(Date.now() - 2 * 3600000)
  const at = (seconds) => new Date(t0.getTime() + seconds * 1000).toISOString()
  const visual = {
    layout_type: row.reader_summary.method === 'huangli' ? 'huangli_almanac' : 'liuyao_transition',
    title: row.reader_summary.method === 'huangli' ? '今日黄历' : '六爻卦盘',
    summary: {
      name: row.reader_summary.method === 'huangli' ? '今日气机' : '风雷益',
      sub: row.reader_summary.method === 'huangli' ? '先难后易' : '初九动',
      verdict: '利有攸往，守正而行',
      tags: ['宜稳', '可进'],
      yao: [true, false, false, false, true, true],
      moving: [1],
      seal: row.reader_summary.method === 'huangli' ? '历' : '卦',
      art: row.reader_summary.method === 'huangli' ? '/dao-flat/scene-huangli.webp' : '/dao-flat/scene-liuyao.webp',
    },
    semantic_graph: {
      nodes: [
        { id: 'root', kind: 'hexagram', label: '风雷益', detail: '损上益下，民说无疆。' },
        { id: 'advice', kind: 'insight', label: '先做可逆的小步', detail: '留出复盘余地。' },
      ],
      edges: [{ source: 'root', target: 'advice', relation: '提示' }],
    },
    details: [
      { label: '本卦', value: '风雷益' },
      { label: '动爻', value: '初九' },
      { label: '用事', value: '先试后定' },
    ],
    insight_layers: [],
  }
  const question = row.preview || row.title
  const answer = '此象不主冒进，也不主空守。先把最小的一步做实，再根据回音决定是否加码；人与事之间，边界说清楚，比一味猜测更有用。'
  return {
    ...row,
    created_at: at(0),
    turn_status: 'idle',
    messages: [
      { seq: 1, role: 'user', content: question, meta: {}, created_at: at(1) },
      { seq: 2, role: 'assistant', content: answer, meta: {}, created_at: at(6) },
    ],
    events: [
      { seq: 1, event: 'thinking', data: {}, created_at: at(2) },
      { seq: 2, event: 'card', data: { card_type: 'chart', payload: visual }, created_at: at(3) },
      { seq: 3, event: 'say', data: { text: answer, sep: false }, created_at: at(4) },
      { seq: 4, event: 'done', data: {}, created_at: at(5) },
    ],
  }
}

function monthFixture(year, month) {
  const count = new Date(year, month, 0).getDate()
  return {
    year,
    month,
    days: Array.from({ length: count }, (_, index) => {
      const day = index + 1
      const date = `${year}-${pad(month)}-${pad(day)}`
      const weekday = new Date(year, month - 1, day).getDay()
      return {
        date,
        day,
        weekday,
        lunarText: day === 1 ? '初一' : `廿${day % 10 || '十'}`,
        jieqi: day === 7 ? '立秋' : '',
        festival: day === 15 ? '中元' : '',
        jianChu: ['建', '除', '满', '平', '定', '执', '破', '危', '成', '收', '开', '闭'][index % 12],
      }
    }),
  }
}

const richFacts = [
  { id: 1, person_id: null, category: '近况', content: '正在评估一次职业方向调整，希望先做可逆的小步试探。', source_type: 'conversation', source_ref: 'mock-career', status: 'confirmed', importance: 4, correction_count: 0, quote: '我最近在考虑换方向', authority: 100, valid_to: null, ...stamp(0, 15, 40) },
  { id: 2, person_id: 11, category: '关系', content: '与阿青共同推进一个长期项目，合作已三年。', source_type: 'conversation', source_ref: 'mock-relation', status: 'confirmed', importance: 3, correction_count: 0, quote: '阿青是我的长期合作伙伴', authority: 100, valid_to: null, ...stamp(1, 9, 20) },
  { id: 3, person_id: null, category: '表达偏好', content: '希望道长说话直接，少用空泛安慰。', source_type: 'user', source_ref: null, status: 'confirmed', importance: 3, correction_count: 0, quote: null, authority: 100, valid_to: null, ...stamp(3, 21, 5) },
  { id: 4, person_id: null, category: '未了之事', content: '月底前要决定是否接受一次外派机会。', source_type: 'agent', source_ref: 'mock-career', status: 'confirmed', importance: 5, correction_count: 0, quote: '这个外派我还没想清楚', authority: 100, valid_to: null, ...stamp(0, 11, 15) },
  { id: 5, person_id: null, category: '作息', content: '习惯夜里十一点后安静思考，白天开会时更倾向短结论。', source_type: 'conversation', source_ref: 'mock-daily', status: 'confirmed', importance: 2, correction_count: 0, quote: '我夜里想得更清楚', authority: 100, valid_to: null, ...stamp(2, 23, 10) },
  { id: 6, person_id: 12, category: '关系', content: '与母亲每周通话一次，重大决定会先跟她通气。', source_type: 'user', source_ref: null, status: 'confirmed', importance: 4, correction_count: 0, quote: null, authority: 100, valid_to: null, ...stamp(5, 19, 40) },
  { id: 7, person_id: null, category: '健康', content: '近来睡眠浅，想在换方向前先把作息稳住。', source_type: 'agent', source_ref: 'mock-daily', status: 'confirmed', importance: 3, correction_count: 0, quote: '最近睡得不太踏实', authority: 100, valid_to: null, ...stamp(4, 7, 30) },
]

const richRelationships = [
  { id: 21, person: { id: 11, display_name: '阿青', alias: '青姐', notes: '长期合作伙伴' }, relation_type: '合伙人', status: 'active', closeness: 4, notes: '合作三年，重大变更提前说', created_at: agoIso(6, 18, 0), updated_at: agoIso(6, 18, 0) },
  { id: 22, person: { id: 12, display_name: '母亲', alias: '妈', notes: '每周通话' }, relation_type: '父母', status: 'active', closeness: 5, notes: '重大决定先通气', created_at: agoIso(8, 20, 0), updated_at: agoIso(8, 20, 0) },
  { id: 23, person: { id: 13, display_name: '陈老师', alias: '陈师', notes: '旧时导师' }, relation_type: '师长', status: 'active', closeness: 3, notes: '偶尔请教方向', created_at: agoIso(20, 15, 30), updated_at: agoIso(12, 11, 0) },
]

const richBirths = [
  {
    id: 31,
    label: '林清和',
    is_self: true,
    source_type: 'user',
    fields_present: ['birth_date', 'birth_time', 'birth_place', 'gender'],
    encryption_version: 'aes-gcm-v1',
    notes: '大事先通气；外派决定前对照流年。',
    dossier: {
      name: '林清和',
      gender: '女',
      age: ageFromBirthDate('1992-08-15'),
      birthDate: '1992-08-15',
      time: '12:00',
      shichenName: '午时',
      shichenRange: '11:00–12:59',
      pillarsText: '甲子 丙寅 戊午 庚午',
      pillars: [
        { name: '年柱', ganzhi: '甲子' },
        { name: '月柱', ganzhi: '丙寅' },
        { name: '日柱', ganzhi: '戊午' },
        { name: '时柱', ganzhi: '庚午' },
      ],
      lunarText: '1992年七月（农）十八',
      solarText: '1992年8月15日 午时（12:00）',
      notes: '大事先通气；外派决定前对照流年。',
    },
    consented_at: agoIso(40, 10, 0),
    created_at: agoIso(40, 10, 0),
    updated_at: agoIso(40, 10, 0),
  },
  {
    id: 32,
    label: '母亲',
    is_self: false,
    source_type: 'user',
    fields_present: ['birth_date', 'birth_time', 'gender'],
    encryption_version: 'aes-gcm-v1',
    notes: '已获本人同意录入；重大决定会先通气。',
    dossier: {
      name: '母亲',
      gender: '女',
      age: ageFromBirthDate('1968-03-22'),
      birthDate: '1968-03-22',
      time: '08:00',
      shichenName: '辰时',
      shichenRange: '07:00–08:59',
      pillarsText: '戊申 乙卯 壬戌 甲辰',
      pillars: [
        { name: '年柱', ganzhi: '戊申' },
        { name: '月柱', ganzhi: '乙卯' },
        { name: '日柱', ganzhi: '壬戌' },
        { name: '时柱', ganzhi: '甲辰' },
      ],
      lunarText: '1968年二月（农）廿四',
      solarText: '1968年3月22日 辰时（08:00）',
      notes: '已获本人同意录入；重大决定会先通气。',
    },
    consented_at: agoIso(25, 16, 20),
    created_at: agoIso(25, 16, 20),
    updated_at: agoIso(25, 16, 20),
  },
]

const richNotes = [
  {
    id: 51,
    title: '近期方向',
    slug: 'recent-direction',
    kind: 'topic',
    body_md: '## 当前判断\n\n先做一轮小范围验证，再决定是否转向。\n\n- 先把现有项目收束\n- 再试探外派是否真的对路\n\n相关：[[外派机会]]、[[与阿青的合作]]',
    status: 'active',
    source_type: 'user',
    source_ref: null,
    person_id: null,
    quote: null,
    importance: 4,
    mention_count: 2,
    ...stamp(0, 16, 5),
  },
  {
    id: 52,
    title: '焦虑来源',
    slug: 'anxiety-source',
    kind: 'insight',
    body_md: '对变化的焦虑，可能来自信息不足，而不是方向本身错了。\n\n> 最近总担心选错\n\n下一步：把「怕」拆成可核实的问题清单。',
    status: 'active',
    source_type: 'agent',
    source_ref: 'mock-career',
    person_id: null,
    quote: '最近总担心选错',
    importance: 3,
    mention_count: 1,
    ...stamp(1, 14, 22),
  },
  {
    id: 53,
    title: '外派机会',
    slug: 'overseas-offer',
    kind: 'event',
    body_md: '## 事实\n\n月底前要回复是否接受外派。\n\n## 顾虑\n\n1. 现有合作节奏会被打断\n2. 家人适应成本未知\n\n## 可逆试探\n\n先问清期限、回程节奏，再对照[[近期方向]]。',
    status: 'active',
    source_type: 'user',
    source_ref: null,
    person_id: null,
    quote: null,
    importance: 5,
    mention_count: 1,
    ...stamp(2, 10, 8),
  },
  {
    id: 54,
    title: '与阿青的合作',
    slug: 'partner-aqing',
    kind: 'person',
    body_md: '## 阿青\n\n三年合作伙伴，做事稳，适合共同推进长期项目。\n\n**相处要点**\n\n- 重大变更提前说\n- 边界清晰比热情更重要\n- 外派若成，先谈协作节奏如何拆\n\n相关：[[近期方向]] · [[外派机会]] · [[陈老师的提醒]]',
    status: 'active',
    source_type: 'conversation',
    source_ref: 'mock-relation',
    person_id: 11,
    quote: '阿青是我的长期合作伙伴',
    importance: 3,
    mention_count: 3,
    ...stamp(6, 18, 45),
  },
  {
    id: 55,
    title: '家庭通气习惯',
    slug: 'family-checkin',
    kind: 'person',
    body_md: '## 母亲\n\n每周通话一次。外派、换方向这类大事，会先说一句再定。\n\n- 不求她替我拍板\n- 只求她知情、不突然\n\n对照：[[外派机会]] · [[我的命盘备忘]]',
    status: 'active',
    source_type: 'user',
    source_ref: null,
    person_id: 12,
    quote: null,
    importance: 4,
    mention_count: 1,
    ...stamp(8, 20, 12),
  },
  {
    id: 56,
    title: '夜间思绪',
    slug: 'night-thinking',
    kind: 'insight',
    body_md: '夜里十一点后脑子更清楚，适合写判断，不适合硬推决策。\n\n> 白天开会只留短结论，细节夜里补。\n\n可与[[近期方向]]对照：重要选择留给安静时段。',
    status: 'active',
    source_type: 'conversation',
    source_ref: 'mock-daily',
    person_id: null,
    quote: '我夜里想得更清楚',
    importance: 2,
    mention_count: 1,
    ...stamp(3, 23, 50),
  },
  {
    id: 57,
    title: '杭州驻点备忘',
    slug: 'hangzhou-base',
    kind: 'place',
    body_md: '## 地点\n\n若外派落在杭州，熟悉城西与滨江两片。\n\n- 城西：安静，适合长住\n- 滨江：通勤近，节奏快\n\n先问清驻点，再对照[[外派机会]]与[[家庭通气习惯]]。',
    status: 'active',
    source_type: 'agent',
    source_ref: 'mock-career',
    person_id: null,
    quote: '如果去杭州的话…',
    importance: 3,
    mention_count: 0,
    ...stamp(7, 8, 35),
  },
  {
    id: 58,
    title: '陈老师的提醒',
    slug: 'mentor-chen',
    kind: 'person',
    body_md: '## 陈老师\n\n旧时导师。不常联络，但关键分叉时仍会去请教一句。\n\n**他常说的**\n\n- 先问「可逆吗」\n- 再问「三个月后还认账吗」\n\n与[[与阿青的合作]]、[[近期方向]]对照时，把他的两问贴上。',
    status: 'active',
    source_type: 'user',
    source_ref: null,
    person_id: 13,
    quote: null,
    importance: 3,
    mention_count: 1,
    ...stamp(12, 11, 5),
  },
  {
    id: 59,
    title: '我的命盘备忘',
    slug: 'birth-self-dossier',
    kind: 'insight',
    body_md: '## 日主印象\n\n（解读笔记，**不含**明文生辰。）\n\n- 做事喜先留退路，再加码\n- 外力一紧，容易把「信息不足」误当成「方向错了」\n\n## 用神备忘\n\n近期宜稳沟通、少硬推。重大选择对照[[流年提醒·丙午]]与[[家庭通气习惯]]。\n\n> 生辰原件见加密封存档，不在此页。',
    status: 'active',
    source_type: 'user',
    source_ref: 'birth',
    person_id: null,
    quote: null,
    importance: 5,
    mention_count: 2,
    ...stamp(15, 9, 40),
  },
  {
    id: 60,
    title: '流年提醒·丙午',
    slug: 'birth-year-note',
    kind: 'topic',
    body_md: '## 今年节奏\n\n宜先做可逆试探，再定外派与合作边界。\n\n- 上半年：收束旧项目\n- 下半年：再谈驻点与家庭通气\n\n对照：[[我的命盘备忘]] · [[外派机会]] · [[与阿青的合作]]',
    status: 'active',
    source_type: 'agent',
    source_ref: 'birth',
    person_id: null,
    quote: null,
    importance: 4,
    mention_count: 1,
    ...stamp(10, 14, 18),
  },
  {
    id: 61,
    title: '用神备忘',
    slug: 'birth-yongshen',
    kind: 'insight',
    body_md: '## 取用原则\n\n不写原局数据，只记可执行原则：\n\n1. 先稳住睡眠与作息\n2. 大事先说给知情者，再落笔\n3. 合作变更给对方准备期\n\n详见[[我的命盘备忘]]。',
    status: 'active',
    source_type: 'user',
    source_ref: 'birth',
    person_id: null,
    quote: null,
    importance: 3,
    mention_count: 0,
    ...stamp(18, 21, 0),
  },
  {
    id: 70,
    title: '外派若成，三個月內可核對',
    slug: 'prophecy-overseas',
    kind: 'prophecy',
    body_md: '## 可核驗判斷\n\n若外派敲定，**三個月內**可回來核對協作節奏或駐點安排是否出現明確變化。\n\n- 先做可逆試探\n- 回訪時對照實際結果\n\n相關：[[外派機會]] · [[近期方向]]',
    status: 'active',
    source_type: 'user',
    source_ref: null,
    person_id: null,
    quote: null,
    importance: 4,
    mention_count: 0,
    verify: 'pending',
    ...stamp(1, 20, 15),
  },
]


function graphFixture(empty = false) {
  if (empty) return { nodes: [{ id: 'self', type: 'self', label: '我', data: {} }], edges: [], stats: { nodes: 1, edges: 0 } }
  return {
    nodes: [
      { id: 'self', type: 'self', label: '我', data: {} },
      { id: 'person:11', type: 'person', label: '阿青', data: { person_id: 11 } },
      { id: 'person:12', type: 'person', label: '母亲', data: { person_id: 12 } },
      { id: 'person:13', type: 'person', label: '陈老师', data: { person_id: 13 } },
      { id: 'note:51', type: 'note', label: '近期方向', data: { note_id: 51, kind: 'topic', status: 'active' } },
      { id: 'note:52', type: 'note', label: '焦虑来源', data: { note_id: 52, kind: 'insight', status: 'active' } },
      { id: 'note:53', type: 'note', label: '外派机会', data: { note_id: 53, kind: 'event', status: 'active' } },
      { id: 'note:54', type: 'note', label: '与阿青的合作', data: { note_id: 54, kind: 'person', status: 'active' } },
      { id: 'note:55', type: 'note', label: '家庭通气习惯', data: { note_id: 55, kind: 'person', status: 'active' } },
      { id: 'note:56', type: 'note', label: '夜间思绪', data: { note_id: 56, kind: 'insight', status: 'active' } },
      { id: 'note:57', type: 'note', label: '杭州驻点备忘', data: { note_id: 57, kind: 'place', status: 'active' } },
      { id: 'note:58', type: 'note', label: '陈老师的提醒', data: { note_id: 58, kind: 'person', status: 'active' } },
      { id: 'note:59', type: 'note', label: '我的命盘备忘', data: { note_id: 59, kind: 'insight', status: 'active', source_ref: 'birth', slug: 'birth-self-dossier' } },
      { id: 'note:60', type: 'note', label: '流年提醒·丙午', data: { note_id: 60, kind: 'topic', status: 'active', source_ref: 'birth', slug: 'birth-year-note' } },
      { id: 'note:61', type: 'note', label: '用神备忘', data: { note_id: 61, kind: 'insight', status: 'active', source_ref: 'birth', slug: 'birth-yongshen' } },
      { id: 'fact:1', type: 'fact', label: '职业方向调整', data: { fact_id: 1 } },
      { id: 'fact:4', type: 'fact', label: '外派待决', data: { fact_id: 4 } },
      { id: 'case:mock-career', type: 'case', label: '事业方向怎么选', data: { conversation_id: 'mock-career' } },
      { id: 'case:mock-daily', type: 'case', label: '今日宜如何安排', data: { conversation_id: 'mock-daily' } },
    ],
    edges: [
      { id: 'self-person-11', type: 'relationship', source: 'self', target: 'person:11', data: {} },
      { id: 'self-person-12', type: 'relationship', source: 'self', target: 'person:12', data: {} },
      { id: 'self-person-13', type: 'relationship', source: 'self', target: 'person:13', data: {} },
      { id: 'case-fact', type: 'supports', source: 'case:mock-career', target: 'fact:1', data: {} },
      { id: 'case-fact-4', type: 'supports', source: 'case:mock-career', target: 'fact:4', data: {} },
      { id: 'note-case', type: 'mentions', source: 'note:51', target: 'case:mock-career', data: {} },
      { id: 'note-note', type: 'mentions', source: 'note:51', target: 'note:53', data: {} },
      { id: 'note-person', type: 'mentions', source: 'note:54', target: 'person:11', data: {} },
      { id: 'note-family', type: 'mentions', source: 'note:55', target: 'person:12', data: {} },
      { id: 'note-mentor', type: 'mentions', source: 'note:58', target: 'person:13', data: {} },
      { id: 'note-place', type: 'mentions', source: 'note:57', target: 'note:53', data: {} },
      { id: 'daily-note', type: 'mentions', source: 'case:mock-daily', target: 'note:56', data: {} },
      { id: 'self-birth-59', type: 'mentions', source: 'self', target: 'note:59', data: {} },
      { id: 'self-birth-60', type: 'mentions', source: 'self', target: 'note:60', data: {} },
      { id: 'self-birth-61', type: 'mentions', source: 'self', target: 'note:61', data: {} },
      { id: 'birth-link', type: 'mentions', source: 'note:59', target: 'note:60', data: {} },
    ],
    stats: { nodes: 19, edges: 16 },
  }
}

function codexBooks(empty = false) {
  const catalog = [
    ['hexagram', '六十四卦錄', 64, ['乾', '坤', '益']],
    ['bagua', '八卦圖', 8, ['乾', '坤', '震']],
    ['ganzhi', '六十甲子', 60, ['甲子', '乙丑']],
    ['wuxing', '五行生克', 5, ['木', '火', '土']],
    ['jieqi', '二十四節氣', 24, ['立秋']],
    ['jianchu', '建除十二神', 12, ['成', '开']],
    ['yulu', '道長語錄', null, []],
  ]
  return catalog.map(([codex, label, total, keys]) => ({
    codex,
    label,
    total,
    lit: empty ? 0 : keys.length,
    studied: empty ? 0 : Math.min(1, keys.length),
    entries: empty ? [] : keys.map((key, index) => ({
      key,
      way: index === 0 ? '研习' : (['jieqi', 'jianchu'].includes(codex) ? '时令' : '遇见'),
      at: nowIso(),
      ...(codex === 'yulu' ? { text: key } : {}),
    })),
  }))
}

export function createMockDatabase(scenario = 'member') {
  // 仅「正式用户 · 空状态」为空库；访客临时空间也带演示记忆，方便测记忆库 UI。
  const empty = scenario === 'empty'
  const user = userFor(scenario)
  const rows = empty ? [] : [
    conversation('mock-career', '事业方向怎么选', '最近有两个方向，我该先试哪一个？', 'liuyao', new Date(Date.now() - 3600000).toISOString(), 'hit'),
    conversation('mock-daily', '今日宜如何安排', '请看看今日气机和宜忌。', 'huangli', new Date(Date.now() - 86400000).toISOString()),
  ]
  return {
    user,
    conversations: rows,
    details: Object.fromEntries(rows.map((row) => [row.id, detailFor(row)])),
    pendingAsks: {},
    identities: user.role === 'guest' ? [] : [
      { provider: 'phone', ident: 'phone-hash-mock', label: '138****5678', bound_at: nowIso(), is_last: false, removable: true },
      { provider: 'password', ident: 'password', label: user.email.replace(/^(.).+@/, '$1***@'), bound_at: user.created_at, is_last: false, removable: false },
    ],
    sessions: user.role === 'guest' ? [] : [
      { id: 101, created_at: nowIso(), last_seen_at: nowIso(), expires_at: new Date(Date.now() + 90 * 86400000).toISOString(), is_current: true },
      { id: 102, created_at: new Date(Date.now() - 14 * 86400000).toISOString(), last_seen_at: new Date(Date.now() - 2 * 86400000).toISOString(), expires_at: new Date(Date.now() + 70 * 86400000).toISOString(), is_current: false },
    ],
    profile: { user_id: user.id, display_name: empty ? null : '林清和', preferred_address: empty ? null : '清和', locale: 'zh-CN', timezone: 'Asia/Shanghai', bio: empty ? null : '正在练习把复杂问题拆成可逆的小步。', communication_preferences: {}, created_at: user.created_at, updated_at: nowIso() },
    memorySummary: {
      summary: empty
        ? null
        : [
          '## 我的概況',
          '',
          '清和重视长期选择中的**稳定感**，说话喜欢短结论，夜里更适合深想。',
          '',
          '### 近期关注',
          '',
          '- 职业方向是否转向（先可逆试探）',
          '- 与阿青的合作边界',
          '- 月底前的外派决定，以及是否先与母亲通气',
          '- 睡眠与作息是否稳住',
          '',
          '### 相关笔记',
          '',
          '[[近期方向]] · [[外派机会]] · [[与阿青的合作]] · [[家庭通气习惯]] · [[陈老师的提醒]] · [[我的命盘备忘]] · [[流年提醒·丙午]]',
        ].join('\n'),
      status: empty ? 'draft' : 'confirmed',
      confirmed_at: empty ? null : nowIso(),
      updated_at: nowIso(),
      confirmed_fact_count: empty ? 0 : 7,
      case_summary_count: rows.length,
      facts_by_category: empty ? {} : { 近况: 1, 关系: 2, 表达偏好: 1, 未了之事: 1, 作息: 1, 健康: 1 },
      recent_cases: rows.map((row) => row.reader_summary),
    },
    facts: empty ? [] : structuredClone(richFacts),
    relationships: empty ? [] : structuredClone(richRelationships),
    births: empty ? [] : structuredClone(richBirths),
    // kind=case 问卦记录 + 普通记忆（含预言样例）；前端「记录」/「记忆」各自筛选。
    notes: empty ? [] : [...structuredClone(richNotes), ...rows.map((row, index) => caseNoteFor(row, 62 + index))],
    graph: graphFixture(empty),
    memoryConsent: { enabled: user.role !== 'guest' && !empty, granted_at: user.role !== 'guest' && !empty ? nowIso() : null, revoked_at: null },
    favorites: empty ? [] : [{ id: 71, target_type: 'codex_entry', target_key: 'hexagram:益', title: '益卦', meta: {}, created_at: nowIso() }],
    books: codexBooks(empty),
    cultivation: {
      dao_merit: empty ? 20 : 188,
      realm: 'guanqi',
      realm_name: '观气',
      realm_index: 0,
      tier: '简断',
      cur_threshold: 0,
      next_threshold: 300,
      streak_days: empty ? 0 : 7,
      daily_cap: 200,
      today_earned: empty ? 0 : 20,
      first_cast_done: !empty,
      signed_today: false,
    },
    adminConfigs: {
      harness: {
        enabled: true,
        active: true,
        migration_required: false,
        schema_version: 3,
        provider: 'aliyun-qwen',
        protocol: 'openai-chat-completions',
        // 后台可填的就这三项 + active。
        base_url: 'https://mock.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1',
        model: 'qwen3.7-flash',
        api_key_set: true,
        api_key_masked: 'sk-***mock',
        api_key_broken: false,
        multimodal: true,
        // 厂商硬规格，只读。
        context_window: 1000000,
        max_provider_input: 991808,
        max_provider_thinking_input: 983616,
        max_provider_output: 131072,
        // Agent 写死的运行策略，只读。真源 agent/src/agent/config/qwenPolicy.ts。
        runtime: {
          context_window: 200000,
          max_output_tokens: 32768,
          input_budget_tokens: 167232,
          thinking_enabled: true,
          thinking_budget_tokens: 1024,
          explicit_cache: true,
          parallel_tool_calls: true,
          tool_stream: false,
          vision_max_pixels: 2621440,
          vision_high_resolution: false,
        },
        skills: ['liuyao', 'meihua', 'bazi', 'huangli', 'fengshui'],
      },
      embeddings: { enabled: true, base_url: 'https://mock.invalid/v1', model: 'mock-embedding-v3', api_key_set: true, api_key_masked: 'sk-e***mock', api_key_broken: false },
      wechat: { enabled: true, app_id: 'wx_mock_app', app_secret_set: true, app_secret_masked: 'wx***mock', app_secret_broken: false },
      sms: { enabled: true, provider: 'fake', access_key_id: 'mock-key', access_key_secret_set: true, access_key_secret_masked: 'ak***mock', access_key_secret_broken: false, sign_name: '玄机Mock', template_code: 'SMS_MOCK' },
    },
    adminUsers: [
      { id: 1, email: 'admin@example.com', role: 'admin', dao_merit: 388, realm: '结丹', castings: 82, agent_sessions: 55, created_at: '2025-06-01T08:00:00Z' },
      { id: 42, email: 'yuan@example.com', role: 'user', dao_merit: 188, realm: '观气', castings: 22, agent_sessions: 16, created_at: '2025-10-08T08:00:00Z' },
    ],
    counters: { conversation: 100, fact: 100, relationship: 100, birth: 100, note: 120, favorite: 100 },
  }
}

export function mockHuangli(date = dateKey()) {
  return { date, dayGanzhi: '庚寅', monthZhi: '申', jianChu: '成', luck: '吉', jieqi: '立秋', yi: ['会友', '纳采', '修整', '学习'], ji: ['仓促定约', '远行冒进', '争执'] }
}

export { caseNoteFor, dateKey, detailFor, monthFixture, nowIso, renderCaseMarkdown }
