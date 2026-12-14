// 生产前端只表达“想问什么”，不能再次成为排盘事实源。
// 这组静态契约测试专门钉住曾经的三条旁路：把客户端挑出的每日卦写进对话、黄历 widget
// 拼机器文本、Almanac 把页面上的术数字段打包成 prompt。真正的问事结果必须从 Agent
// 的 card/ask 流回来。今日首次弹窗可本地揭示一卦作展示，但不得进入会话账本。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  archivePresentation,
  presentationDetails,
  visionCapability,
} from '../src/stage/lib/agentPresentation.js'
import {
  firstClause,
  guaLines,
  pickDailyGua,
  todayKey,
} from '../src/stage/lib/dailyGua.js'

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

const homeModules = [
  'stage/scenes/AgentHome.jsx',
  'stage/scenes/home/catalog.js',
  'stage/scenes/home/chartBrief.js',
  'stage/scenes/home/Receipt.jsx',
  'stage/scenes/home/ChartSheet.jsx',
  'stage/scenes/home/BirthDatePicker.jsx',
  'stage/scenes/home/VisionComposeSheet.jsx',
  'stage/scenes/home/Card.jsx',
  'stage/scenes/home/AskPanel.jsx',
  'stage/scenes/home/Message.jsx',
]

const dailyGua = source('stage/lib/dailyGua.js')
const widgets = source('stage/components/ChatWidgets.jsx')
const home = homeModules.map(source).join('\n')
const reveal = source('stage/components/DailyGuaReveal.jsx')
const almanac = source('stage/scenes/Almanac.jsx')
const archive = source('stage/scenes/Archive.jsx')
const presentationAdapters = source('stage/lib/agentPresentation.js')
const thread = source('stage/lib/thread.js')

test('日期工具提供今日键，取签仅供首次弹窗揭示', () => {
  assert.match(dailyGua, /export function todayKey/)
  assert.match(dailyGua, /export function pickDailyGua/)
  assert.match(dailyGua, /export async function resolveDailyGuaReveal/)
  assert.match(dailyGua, /不得把这里的结果写进 prompt/)
  assert.equal(pickDailyGua([{ name: '乾' }, { name: '坤' }], '2026-08-04', '庚寅')?.name, pickDailyGua([{ name: '乾' }, { name: '坤' }], '2026-08-04', '庚寅')?.name)
  assert.deepEqual(guaLines({ lower: '震', upper: '巽' }), [1, 0, 0, 0, 1, 1])
  assert.equal(firstClause('利有攸往，利涉大川。次句。'), '利有攸往，利涉大川。')
  assert.match(todayKey(new Date('2026-08-04T12:00:00+08:00')), /^\d{4}-\d{2}-\d{2}$/)
})

test('生产入口没有把客户端每日卦写进对话或黄历旁路', () => {
  const productionPath = `${home}\n${widgets}\n${almanac}`
  for (const forbidden of [
    'TodayHexagram',
    'WIDGET_HUANGLI',
    'CLIENT_RITUALS',
    'pickDailyGua',
    'loadGuaCodex',
    '/gua-codex.json',
  ]) {
    assert.equal(productionPath.includes(forbidden), false, `生产路径不应再包含 ${forbidden}`)
  }
  assert.match(reveal, /resolveDailyGuaReveal/)
  assert.match(home, /DailyGuaReveal/)
  assert.match(home, /agh-home-ritual__feature--gua/)
  assert.match(home, /readDailyGuaSeen|dailyGuaCard/)
  assert.match(home, /今日一籤/)
  assert.match(home, /僅作今日提示，不會保存到問卦記錄/)
  assert.match(reveal, /今日一籤/)
  assert.match(reveal, /僅作今日提示，不會保存到問卦記錄/)
  assert.doesNotMatch(home, /resolveDailyGuaReveal|pickDailyGua|loadGuaCodex/)
})

test('首页术数入口把自然语言 prompt 直接交给 Agent', () => {
  assert.match(home, /id:\s*'huangli'[\s\S]*?prompt:\s*'请为我看看今日黄历与今日宜忌/)
  assert.match(home, /const submitPrepRitual[\s\S]*?send\(\{ text: entry\.prompt \}\)/)
  assert.doesNotMatch(home, /makeMessage\('assistant'[\s\S]*?WIDGET_HUANGLI/)
  assert.doesNotMatch(home, /send\(\{ text: result\.text/)
})

test('六爻浏览器组件只显现 Agent ask 冻结的爻', () => {
  assert.match(home, /payload:\s*\{ frozen: ask\.payload\?\.lines, prompt: ask\.prompt \}/)
  assert.match(home, /onSubmit=\{\(\) => onSubmit\(\{ revealed: true \}\)\}/)
  assert.doesNotMatch(widgets, /gua-codex|guaByBinary|primary:|changed:/)
})

test('生产包不保留客户端八字简排或 demo 绕行', () => {
  assert.doesNotMatch(widgets, /computeBaziLite|BaziPillars|WIDGET_BAZI/)
  assert.doesNotMatch(home, /demo=widgets|demoWidgets|DEMO_LIUYAO_LINES/)
})

test('Almanac 跳转只携带日期与问事意图，不打包页面术数结论', () => {
  const intentLine = almanac.match(/const askIntent = (.+)/)?.[1] || ''
  assert.match(intentLine, /yy.*mm.*dd/)
  assert.doesNotMatch(intentLine, /day\.|dayGanzhi|jianChu|\.yi|\.ji/)
  assert.match(almanac, /new URLSearchParams\(\{ prompt: askIntent \}\)/)
})

test('视觉表单与结果只消费 Agent capability / presentation / handoff / record', () => {
  const recordProjection = home.match(/function stripForRecord[\s\S]*?\n}\n\nexport function visionContinuation/)?.[0] || ''
  const continuation = home.match(/function visionContinuation[\s\S]*?\n}\n\nexport function VisionComposeSheet/)?.[0] || ''
  assert.match(presentationAdapters, /capabilities\?\.ui_capabilities/)
  assert.match(presentationAdapters, /record\(payload\)\.presentation/)
  assert.match(continuation, /const handoff = card\.payload\?\.handoff/)
  assert.match(recordProjection, /const record = payload\?\.record/)
  assert.match(recordProjection, /presentation/)
  assert.equal(home.includes('VISION_TOOLS'), false)
  assert.equal(home.includes('preferChat'), false)
  assert.equal(home.includes('chatPrompt'), false)
  assert.equal(home.includes('submitVisionChat'), false)
  assert.equal(home.includes('visionDetails'), false)
  assert.doesNotMatch(home, /analysis\.(?:lines|regions)/)
  assert.doesNotMatch(home, /purpose\s*===\s*['"](?:face|palm|fengshui|hanzi)['"]/)
  assert.doesNotMatch(recordProjection, /regions\.map\(\(\{ bbox|lines\.map\(\(\{ points/)
  assert.doesNotMatch(continuation, /置信度偏低：只参详|不作医疗或命定判断/)
})

test('案卷卡只渲染 Agent presentation，不从 chart_snapshot 重建术数事实', () => {
  const projection = archive.match(/function ChartCard[\s\S]*?\n}\n\n\/\/ 卦书卷轴/)?.[0] || ''
  assert.match(projection, /archivePresentation\(payload\)/)
  assert.match(presentationAdapters, /presentation\.summary/)
  assert.match(presentationAdapters, /presentation\.semantic_graph/)
  assert.doesNotMatch(projection, /chart_snapshot|jianChu|dayGanzhi|isWorld|isResponse|\.kong/)
  assert.doesNotMatch(projection, /card\?\.card_type\s*===\s*['"]huangli['"]/)
})

test('Agent presentation 通用适配器 fail-closed，不从 raw domain payload 补事实', () => {
  const caps = {
    ui_capabilities: [{
      purpose: 'scene',
      label: '场景',
      title: '场景观察',
      description: '由 Agent 提供',
      placeholder: '补充说明',
      capture: 'environment',
    }],
  }
  assert.deepEqual(visionCapability(caps, 'scene'), {
    purpose: 'scene',
    label: '场景',
    title: '场景观察',
    description: '由 Agent 提供',
    placeholder: '补充说明',
    capture: 'environment',
  })
  assert.equal(visionCapability({ purposes: ['scene'] }, 'scene'), null)

  const raw = {
    analysis: { lines: [{ name: '不应被前端解析' }] },
    chart_snapshot: { primary: { name: '不应被前端重建' } },
    presentation: {
      title: 'Agent 观察',
      details: [{ label: '观察', value: '只显示这一条' }],
      summary: { name: 'Agent 盘面', yao: [true, false, true, false, true, false], moving: [1] },
      semantic_graph: { nodes: [{ id: 'n1' }], edges: [] },
    },
  }
  assert.deepEqual(presentationDetails(raw), [{ label: '观察', value: '只显示这一条' }])
  assert.deepEqual(archivePresentation(raw), {
    presentation: raw.presentation,
    summary: raw.presentation.summary,
    details: raw.presentation.details,
    graphNodes: raw.presentation.semantic_graph.nodes,
    yao: raw.presentation.summary.yao,
    moving: [1],
    tags: [],
    title: 'Agent 盘面',
  })
})

test('盘面摘要与展示素材只消费 Agent presentation，不在客户端按术法重建', () => {
  const projection = home.match(/function chartBrief[\s\S]*?\n}\n\n\/\*\* 仪式提交的回执/)?.[0] || ''
  assert.match(projection, /const summary = visual\?\.summary/)
  assert.doesNotMatch(projection, /layout_type|chart_snapshot|liuyao_transition|bazi_pillars/)
  assert.equal(home.includes('METHOD_SEAL'), false)
  assert.equal(home.includes('RESULT_ART'), false)
  assert.match(home, /chartBrief\(chart\.visual\)\.art/)
  assert.match(home, /brief\.seal \|\| '盘'/)
  const titleProjection = thread.match(/function chartTitle[\s\S]*?\n}/)?.[0] || ''
  assert.match(titleProjection, /payload\.summary\?\.name/)
  assert.doesNotMatch(titleProjection, /chart_snapshot|layout_type|METHOD_LABELS/)
})
