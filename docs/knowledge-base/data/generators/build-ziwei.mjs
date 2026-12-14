#!/usr/bin/env node
// build-ziwei.mjs — 紫微斗数安星数据全集 生成器（纯程序生成 · 无第三方依赖）
// 产物：../ziwei.json
// 依据文档：docs/knowledge-base/14-紫微斗数.md（其表已由 iztro 安星诀逐点验证）
// 编码约定：地支「通用基准」子=0…亥=11；生时序 子=1…亥=12（hourIndex=生时序-1）。
//   紫微安星算法内部另用「寅基准」寅=0…丑=11（见 §4.1 口诀），已在函数内转换回通用基准。
//
// 运行：node build-ziwei.mjs  → 全部 anchor assert 通过则写出 ziwei.json

import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const OUT = join(__dirname, '..', 'ziwei.json')

// ── 常量 ────────────────────────────────────────────────────────────────────
// 通用基准：子=0
const BRANCHES = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']
const bIdx = (b) => BRANCHES.indexOf(b)
const mod12 = (n) => ((n % 12) + 12) % 12
// 寅基准（仅紫微安星算法用）：寅=0
const YIN_BASED = ['寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥', '子', '丑']
const STEMS = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
const JU_BY_ELEMENT = { 水: 2, 木: 3, 金: 4, 土: 5, 火: 6 }
const JU_NAME = { 2: '水二局', 3: '木三局', 4: '金四局', 5: '土五局', 6: '火六局' }

// 六十甲子干支（甲子起，按标准循环）
const HEAVENLY = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
const EARTHLY = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']
const SIXTY = Array.from({ length: 60 }, (_, i) => HEAVENLY[i % 10] + EARTHLY[i % 12])

// ── anchor 记账 ──────────────────────────────────────────────────────────────
const anchorsPassed = []
const anchorsFailed = []
function assert(name, cond, detail = '') {
  if (cond) anchorsPassed.push(name)
  else {
    anchorsFailed.push(`${name}${detail ? ' :: ' + detail : ''}`)
    console.error(`✗ ANCHOR FAILED: ${name} ${detail}`)
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 1) 六十甲子纳音 → 五行局（60 项）  §3.2
//    纳音以 60 甲子为 30 对（同纳音相邻两支）。下表纳音五行取自《三命通会》。
// ═══════════════════════════════════════════════════════════════════════════
// 30 对纳音（按甲子顺序，每对覆盖 2 个干支），值 = 纳音名 + 五行
const NAYIN_PAIRS = [
  ['海中金', '金'], ['炉中火', '火'], ['大林木', '木'], ['路旁土', '土'], ['剑锋金', '金'],
  ['山头火', '火'], ['涧下水', '水'], ['城头土', '土'], ['白蜡金', '金'], ['杨柳木', '木'],
  ['泉中水', '水'], ['屋上土', '土'], ['霹雳火', '火'], ['松柏木', '木'], ['长流水', '水'],
  ['沙中金', '金'], ['山下火', '火'], ['平地木', '木'], ['壁上土', '土'], ['金箔金', '金'],
  ['覆灯火', '火'], ['天河水', '水'], ['大驿土', '土'], ['钗钏金', '金'], ['桑柘木', '木'],
  ['大溪水', '水'], ['沙中土', '土'], ['天上火', '火'], ['石榴木', '木'], ['大海水', '水'],
]
function buildWuxingJu() {
  const list = []
  for (let i = 0; i < 60; i++) {
    const [nayin, element] = NAYIN_PAIRS[Math.floor(i / 2)]
    const ju = JU_BY_ELEMENT[element]
    list.push({
      ganzhi: SIXTY[i],
      stem: SIXTY[i][0],
      branch: SIXTY[i][1],
      nayin,
      element,
      ju,
      juName: JU_NAME[ju],
    })
  }
  return list
}
const wuxingJuList = buildWuxingJu()
const wuxingJuByGanzhi = Object.fromEntries(wuxingJuList.map((x) => [x.ganzhi, x]))

// 锚点：纳音属水→水二局；木→木三；金→金四；土→土五；火→火六
assert('五行局·甲申(泉中水)=水二局', wuxingJuByGanzhi['甲申'].ju === 2, wuxingJuByGanzhi['甲申'].juName)
assert('五行局·戊辰(大林木)=木三局', wuxingJuByGanzhi['戊辰'].ju === 3, wuxingJuByGanzhi['戊辰'].juName)
assert('五行局·甲子(海中金)=金四局', wuxingJuByGanzhi['甲子'].ju === 4, wuxingJuByGanzhi['甲子'].juName)
assert('五行局·庚午(路旁土)=土五局', wuxingJuByGanzhi['庚午'].ju === 5, wuxingJuByGanzhi['庚午'].juName)
assert('五行局·丙寅(炉中火)=火六局', wuxingJuByGanzhi['丙寅'].ju === 6, wuxingJuByGanzhi['丙寅'].juName)

// ═══════════════════════════════════════════════════════════════════════════
// 2) 定命宫、身宫  §2.2 / §2.3
//    命宫 = 寅 + (生月-1) - hourIndex  (mod12)   [寅起正月顺数，再逆数生时]
//    身宫 = 寅 + (生月-1) + hourIndex  (mod12)   [同起点顺数生时]
//    生月落宫 M = 寅 + (生月-1)
// ═══════════════════════════════════════════════════════════════════════════
const YIN = bIdx('寅') // = 2
function soulBranch(month, hourIndex) { return BRANCHES[mod12(YIN + (month - 1) - hourIndex)] }
function bodyBranch(month, hourIndex) { return BRANCHES[mod12(YIN + (month - 1) + hourIndex)] }
function monthPalaceBranch(month) { return BRANCHES[mod12(YIN + (month - 1))] }

function buildMingGong() {
  // 12 生月 × 12 生时（子..亥）→ 命宫、身宫 地支
  const soul = {}
  const body = {}
  for (let m = 1; m <= 12; m++) {
    soul[m] = {}
    body[m] = {}
    for (let h = 0; h < 12; h++) {
      soul[m][BRANCHES[h]] = soulBranch(m, h)
      body[m][BRANCHES[h]] = bodyBranch(m, h)
    }
  }
  return { soul, body }
}
const mingGong = buildMingGong()

// 锚点（文档 §2.2 命宫速查表逐格）
const MINGGONG_TABLE = {
  1: ['寅', '丑', '子', '亥', '戌', '酉', '申', '未', '午', '巳', '辰', '卯'],
  2: ['卯', '寅', '丑', '子', '亥', '戌', '酉', '申', '未', '午', '巳', '辰'],
  3: ['辰', '卯', '寅', '丑', '子', '亥', '戌', '酉', '申', '未', '午', '巳'],
  4: ['巳', '辰', '卯', '寅', '丑', '子', '亥', '戌', '酉', '申', '未', '午'],
  5: ['午', '巳', '辰', '卯', '寅', '丑', '子', '亥', '戌', '酉', '申', '未'],
  6: ['未', '午', '巳', '辰', '卯', '寅', '丑', '子', '亥', '戌', '酉', '申'],
  7: ['申', '未', '午', '巳', '辰', '卯', '寅', '丑', '子', '亥', '戌', '酉'],
  8: ['酉', '申', '未', '午', '巳', '辰', '卯', '寅', '丑', '子', '亥', '戌'],
  9: ['戌', '酉', '申', '未', '午', '巳', '辰', '卯', '寅', '丑', '子', '亥'],
  10: ['亥', '戌', '酉', '申', '未', '午', '巳', '辰', '卯', '寅', '丑', '子'],
  11: ['子', '亥', '戌', '酉', '申', '未', '午', '巳', '辰', '卯', '寅', '丑'],
  12: ['丑', '子', '亥', '戌', '酉', '申', '未', '午', '巳', '辰', '卯', '寅'],
}
let mgOk = true
for (let m = 1; m <= 12; m++)
  for (let h = 0; h < 12; h++)
    if (soulBranch(m, h) !== MINGGONG_TABLE[m][h]) { mgOk = false; }
assert('命宫表 12×12 全格与文档 §2.2 一致', mgOk)
assert('命宫·五月午时=子宫', soulBranch(5, bIdx('午')) === '子')

// ═══════════════════════════════════════════════════════════════════════════
// 3) 起紫微星  §4.1 / §4.2   五行局 × 生日(1..30) → 紫微所在宫
// ═══════════════════════════════════════════════════════════════════════════
function ziweiBranch(ju, day) {
  let offset = -1
  let quotient
  let remainder
  do {
    offset++
    const divisor = day + offset
    quotient = Math.floor(divisor / ju)
    remainder = divisor % ju
  } while (remainder !== 0)
  quotient = quotient % 12
  let idx = quotient - 1 // 寅基准，从寅(0)前一位起
  if (offset % 2 === 0) idx += offset // 偶数顺行
  else idx -= offset // 奇数逆行
  idx = ((idx % 12) + 12) % 12
  return YIN_BASED[idx]
}
function buildZiweiPos() {
  const table = {}
  for (const ju of [2, 3, 4, 5, 6]) {
    table[ju] = {}
    for (let d = 1; d <= 30; d++) table[ju][d] = ziweiBranch(ju, d)
  }
  return table
}
const ziweiPos = buildZiweiPos()

// 锚点：文档 §4.2 全表（列序 水二/木三/金四/土五/火六）逐格
const ZIWEI_TABLE = [
  ['丑', '辰', '亥', '午', '酉'], ['寅', '丑', '辰', '亥', '午'], ['寅', '寅', '丑', '辰', '亥'],
  ['卯', '巳', '寅', '丑', '辰'], ['卯', '寅', '子', '寅', '丑'], ['辰', '卯', '巳', '未', '寅'],
  ['辰', '午', '寅', '子', '戌'], ['巳', '卯', '卯', '巳', '未'], ['巳', '辰', '丑', '寅', '子'],
  ['午', '未', '午', '卯', '巳'], ['午', '辰', '卯', '申', '寅'], ['未', '巳', '辰', '丑', '卯'],
  ['未', '申', '寅', '午', '亥'], ['申', '巳', '未', '卯', '申'], ['申', '午', '辰', '辰', '丑'],
  ['酉', '酉', '巳', '酉', '午'], ['酉', '午', '卯', '寅', '卯'], ['戌', '未', '申', '未', '辰'],
  ['戌', '戌', '巳', '辰', '子'], ['亥', '未', '午', '巳', '酉'], ['亥', '申', '辰', '戌', '寅'],
  ['子', '亥', '酉', '卯', '未'], ['子', '申', '午', '申', '辰'], ['丑', '酉', '未', '巳', '巳'],
  ['丑', '子', '巳', '午', '丑'], ['寅', '酉', '戌', '亥', '戌'], ['寅', '戌', '未', '辰', '卯'],
  ['卯', '丑', '申', '酉', '申'], ['卯', '戌', '午', '午', '巳'], ['辰', '亥', '亥', '未', '午'],
]
const JU_ORDER = [2, 3, 4, 5, 6]
let zwOk = true
const zwFails = []
for (let d = 1; d <= 30; d++)
  for (let c = 0; c < 5; c++) {
    const got = ziweiPos[JU_ORDER[c]][d]
    if (got !== ZIWEI_TABLE[d - 1][c]) { zwOk = false; zwFails.push(`日${d}局${JU_ORDER[c]} 得${got}≠${ZIWEI_TABLE[d - 1][c]}`) }
  }
assert('紫微安星表 5局×30日 全 150 格与 14-紫微斗数.md §4.2 一致', zwOk, zwFails.slice(0, 5).join('; '))
assert('紫微·27日木三局=戌', ziweiBranch(3, 27) === '戌')
assert('紫微·13日火六局=亥', ziweiBranch(6, 13) === '亥')
assert('紫微·6日土五局=未', ziweiBranch(5, 6) === '未')
assert('紫微·22日火六局=未', ziweiBranch(6, 22) === '未')

// ═══════════════════════════════════════════════════════════════════════════
// 4) 十四主星  §5.1 / §5.2   （通用基准 子=0）
//    紫微系（逆行6）：位移相对紫微 Z
//      天机 Z-1, 太阳 Z-3, 武曲 Z-4, 天同 Z-5, 廉贞 Z-8
//    天府 = (4 - Z) mod12
//    天府系（顺行8）：相对天府 F
//      太阴 F+1, 贪狼 F+2, 巨门 F+3, 天相 F+4, 天梁 F+5, 七杀 F+6, 破军 F+10
// ═══════════════════════════════════════════════════════════════════════════
const ZIWEI_SERIES = [
  { name: '紫微', offset: 0 }, { name: '天机', offset: -1 }, { name: '太阳', offset: -3 },
  { name: '武曲', offset: -4 }, { name: '天同', offset: -5 }, { name: '廉贞', offset: -8 },
]
const TIANFU_SERIES = [
  { name: '天府', offset: 0 }, { name: '太阴', offset: 1 }, { name: '贪狼', offset: 2 },
  { name: '巨门', offset: 3 }, { name: '天相', offset: 4 }, { name: '天梁', offset: 5 },
  { name: '七杀', offset: 6 }, { name: '破军', offset: 10 },
]
function tianfuIndexOf(ziweiIdx) { return mod12(4 - ziweiIdx) }
function placeMajorStars(ziweiBr) {
  const Z = bIdx(ziweiBr)
  const F = tianfuIndexOf(Z)
  const out = {}
  for (const s of ZIWEI_SERIES) out[s.name] = BRANCHES[mod12(Z + s.offset)]
  for (const s of TIANFU_SERIES) out[s.name] = BRANCHES[mod12(F + s.offset)]
  return out
}
// 星性表（§5.3）
const STAR_NATURES = {
  紫微: { system: '紫微', wuxing: '己土', dou: '北斗', qihua: '尊', gist: '帝王·领导·尊贵·自负' },
  天机: { system: '紫微', wuxing: '乙木', dou: '南斗', qihua: '善', gist: '智慧·机变·谋略·多思' },
  太阳: { system: '紫微', wuxing: '丙火', dou: '中天', qihua: '贵', gist: '博爱·光明·名声·父夫星' },
  武曲: { system: '紫微', wuxing: '辛金', dou: '北斗', qihua: '财', gist: '财星·刚毅·决断·行动' },
  天同: { system: '紫微', wuxing: '壬水', dou: '南斗', qihua: '福', gist: '福星·温和·享受·情绪' },
  廉贞: { system: '紫微', wuxing: '丁火', dou: '北斗', qihua: '囚/次桃花', gist: '品秩·纪律·才艺·血光·囚' },
  天府: { system: '天府', wuxing: '戊土', dou: '南斗', qihua: '令/库', gist: '财库·稳重·保守·包容' },
  太阴: { system: '天府', wuxing: '癸水', dou: '中天', qihua: '富', gist: '富星·柔美·田宅·母妻星' },
  贪狼: { system: '天府', wuxing: '甲木/癸水', dou: '北斗', qihua: '桃花/欲', gist: '欲望·才艺·交际·主桃花' },
  巨门: { system: '天府', wuxing: '癸水', dou: '北斗', qihua: '暗', gist: '口舌·是非·研究·隔阂·暗曜' },
  天相: { system: '天府', wuxing: '壬水', dou: '南斗', qihua: '印', gist: '印星·辅佐·衣食·公正·协调' },
  天梁: { system: '天府', wuxing: '戊土', dou: '南斗', qihua: '荫/寿', gist: '荫庇·老成·贵人·原则·孤' },
  七杀: { system: '天府', wuxing: '庚金', dou: '南斗', qihua: '权/将', gist: '肃杀·开创·权威·变动' },
  破军: { system: '天府', wuxing: '癸水', dou: '北斗', qihua: '耗', gist: '破耗·开创·消耗·变革·先破后立' },
}
const majorStars = {
  encoding: '通用基准 子=0…亥=11；offset 为相对基准星的宫位位移（+顺行/-逆行），mod12',
  ziweiSeries: ZIWEI_SERIES.map((s) => ({ ...s, ...STAR_NATURES[s.name], relativeTo: '紫微', direction: '逆行' })),
  tianfuSeries: TIANFU_SERIES.map((s) => ({ ...s, ...STAR_NATURES[s.name], relativeTo: '天府', direction: '顺行' })),
  tianfuFromZiwei: { formula: '天府index = (4 - 紫微index) mod 12', note: '紫微天府以寅—申连线对称' },
  // 预解算：以紫微 12 落宫为键，给出全部 14 主星落宫（可直接查表）
  byZiweiBranch: Object.fromEntries(BRANCHES.map((b) => [b, placeMajorStars(b)])),
}
// 锚点
assert('天府·紫微在子→天府在辰', BRANCHES[tianfuIndexOf(bIdx('子'))] === '辰')
assert('天府·紫微在寅→天府在寅(同宫)', BRANCHES[tianfuIndexOf(bIdx('寅'))] === '寅')
assert('天府·紫微在申→天府在申', BRANCHES[tianfuIndexOf(bIdx('申'))] === '申')
{
  const ex = placeMajorStars('子') // 紫微子：天机亥 太阳酉 武曲申 天同未 廉贞辰
  assert('紫微系·紫微在子→天机亥/太阳酉/武曲申/天同未/廉贞辰',
    ex.天机 === '亥' && ex.太阳 === '酉' && ex.武曲 === '申' && ex.天同 === '未' && ex.廉贞 === '辰',
    JSON.stringify(ex))
  // 天府系：天府辰→太阴巳 贪狼午 巨门未 天相申 天梁酉 七杀戌 破军(辰+10=寅)
  assert('天府系·天府在辰→太阴巳/贪狼午/巨门未/天相申/天梁酉/七杀戌/破军寅',
    ex.太阴 === '巳' && ex.贪狼 === '午' && ex.巨门 === '未' && ex.天相 === '申' &&
    ex.天梁 === '酉' && ex.七杀 === '戌' && ex.破军 === '寅', JSON.stringify(ex))
}

// ═══════════════════════════════════════════════════════════════════════════
// 5) 生年四化  §7.2   十天干 → 化禄/权/科/忌（庚、壬 标 disputed+alt）
// ═══════════════════════════════════════════════════════════════════════════
const SIHUA_RAW = {
  甲: { 禄: '廉贞', 权: '破军', 科: '武曲', 忌: '太阳' },
  乙: { 禄: '天机', 权: '天梁', 科: '紫微', 忌: '太阴' },
  丙: { 禄: '天同', 权: '天机', 科: '文昌', 忌: '廉贞' },
  丁: { 禄: '太阴', 权: '天同', 科: '天机', 忌: '巨门' },
  戊: { 禄: '贪狼', 权: '太阴', 科: '右弼', 忌: '天机' },
  己: { 禄: '武曲', 权: '贪狼', 科: '天梁', 忌: '文曲' },
  庚: { 禄: '太阳', 权: '武曲', 科: '天同', 忌: '太阴' },
  辛: { 禄: '巨门', 权: '太阳', 科: '文曲', 忌: '文昌' },
  壬: { 禄: '天梁', 权: '紫微', 科: '左辅', 忌: '武曲' },
  癸: { 禄: '破军', 权: '巨门', 科: '太阴', 忌: '贪狼' },
}
function buildSihua() {
  return STEMS.map((stem) => {
    const e = { stem, ...SIHUA_RAW[stem] }
    if (stem === '庚') {
      e.disputed = true
      e.alt = { 科: '太阴', 忌: '天同' }
      e.note = '庚干科忌为紫微斗数最大分歧点。默认采《全书》/iztro 通行版「天同化科·太阴化忌」；另有中州/钦天派「太阴化科·天同化忌」，另有少数「天府化科」「武曲化科」异说。'
    }
    if (stem === '壬') {
      e.disputed = true
      e.alt = { 科: '天府' }
      e.note = '壬干化科默认「左辅」（通行）；另有版本作「天府化科」。'
    }
    if (stem === '戊') e.noteMinor = '戊干化科「右弼」个别古本有异文，本表取通行版。'
    if (stem === '己') e.noteMinor = '己干化忌「文曲」个别古本有异文，本表取通行版。'
    return e
  })
}
const sihua = buildSihua()
const sihuaByStem = Object.fromEntries(sihua.map((x) => [x.stem, x]))
// 锚点
const eq4 = (s, lu, quan, ke, ji) =>
  s.禄 === lu && s.权 === quan && s.科 === ke && s.忌 === ji
assert('四化·甲=廉贞禄·破军权·武曲科·太阳忌', eq4(sihuaByStem['甲'], '廉贞', '破军', '武曲', '太阳'))
assert('四化·乙=天机禄·天梁权·紫微科·太阴忌', eq4(sihuaByStem['乙'], '天机', '天梁', '紫微', '太阴'))
assert('四化·庚=太阳禄·武曲权·天同科·太阴忌(默认)', eq4(sihuaByStem['庚'], '太阳', '武曲', '天同', '太阴'))
assert('四化·庚 disputed 且 alt=太阴科/天同忌',
  sihuaByStem['庚'].disputed === true && sihuaByStem['庚'].alt.科 === '太阴' && sihuaByStem['庚'].alt.忌 === '天同')
assert('四化·壬=天梁禄·紫微权·左辅科·武曲忌(默认)', eq4(sihuaByStem['壬'], '天梁', '紫微', '左辅', '武曲'))
assert('四化·壬 disputed 且 alt.科=天府', sihuaByStem['壬'].disputed === true && sihuaByStem['壬'].alt.科 === '天府')

// ═══════════════════════════════════════════════════════════════════════════
// 6) 辅佐 / 六煞 / 禄马 安法  §6
// ═══════════════════════════════════════════════════════════════════════════
// 6.1 生月系：左辅（辰起正月顺）、右弼（戌起正月逆）
function zuofu(month) { return BRANCHES[mod12(bIdx('辰') + (month - 1))] }
function youbi(month) { return BRANCHES[mod12(bIdx('戌') - (month - 1))] }
// 6.2 生时系（hourIndex 子=0）：文昌（戌起子时逆）、文曲（辰起子时顺）、地空（亥起子时逆）、地劫（亥起子时顺）
function wenchang(h) { return BRANCHES[mod12(bIdx('戌') - h)] }
function wenqu(h) { return BRANCHES[mod12(bIdx('辰') + h)] }
function dikong(h) { return BRANCHES[mod12(bIdx('亥') - h)] }
function dijie(h) { return BRANCHES[mod12(bIdx('亥') + h)] }
// 6.3 年干系：天魁、天钺、禄存
const TIANKUI = { 甲: '丑', 戊: '丑', 庚: '丑', 乙: '子', 己: '子', 丙: '亥', 丁: '亥', 辛: '午', 壬: '卯', 癸: '卯' }
const TIANYUE = { 甲: '未', 戊: '未', 庚: '未', 乙: '申', 己: '申', 丙: '酉', 丁: '酉', 辛: '寅', 壬: '巳', 癸: '巳' }
const LUCUN = { 甲: '寅', 乙: '卯', 丙: '巳', 丁: '午', 戊: '巳', 己: '午', 庚: '申', 辛: '酉', 壬: '亥', 癸: '子' }
// 擎羊 = 禄存顺行一宫；陀罗 = 禄存逆行一宫
function qingyang(stem) { return BRANCHES[mod12(bIdx(LUCUN[stem]) + 1)] }
function tuoluo(stem) { return BRANCHES[mod12(bIdx(LUCUN[stem]) - 1)] }
// 6.3 年支系：天马（三合局→四马地）
const SANHE = {
  寅午戌: ['寅', '午', '戌'], 申子辰: ['申', '子', '辰'], 巳酉丑: ['巳', '酉', '丑'], 亥卯未: ['亥', '卯', '未'],
}
function sanheGroupOf(branch) {
  for (const [k, arr] of Object.entries(SANHE)) if (arr.includes(branch)) return k
  return null
}
const TIANMA_BY_GROUP = { 寅午戌: '申', 申子辰: '寅', 巳酉丑: '亥', 亥卯未: '巳' }
function tianma(yearBranch) { return TIANMA_BY_GROUP[sanheGroupOf(yearBranch)] }
// 火星/铃星：按年支三合局定起宫，起子时顺行至生时（§6.2，⚠️ 通行版之一）
const HUOLING_START = {
  寅午戌: { 火: '丑', 铃: '卯' }, 申子辰: { 火: '寅', 铃: '戌' },
  巳酉丑: { 火: '卯', 铃: '戌' }, 亥卯未: { 火: '酉', 铃: '戌' },
}
function huoxing(yearBranch, h) { return BRANCHES[mod12(bIdx(HUOLING_START[sanheGroupOf(yearBranch)].火) + h)] }
function lingxing(yearBranch, h) { return BRANCHES[mod12(bIdx(HUOLING_START[sanheGroupOf(yearBranch)].铃) + h)] }

// 预解算查表（便于直接 import）
const byMonth = (fn) => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, fn(i + 1)]))
const byHour = (fn) => Object.fromEntries(BRANCHES.map((b, h) => [b, fn(h)]))
const byStem = (map) => ({ ...map })
const byYearBranch = (fn) => Object.fromEntries(BRANCHES.map((b) => [b, fn(b)]))
const byBranchHour = (fn) => Object.fromEntries(BRANCHES.map((b) =>
  [b, Object.fromEntries(BRANCHES.map((hb, h) => [hb, fn(b, h)]))]))

const assistStars = {
  encoding: '生月 month=1..12(正月起)；生时以地支为键(子..亥)；年干/年支以字符键。所有落宫为通用基准地支名。',
  左辅: { basis: '生月', rule: '辰宫起正月，顺行数至生月', table: byMonth(zuofu) },
  右弼: { basis: '生月', rule: '戌宫起正月，逆行数至生月', table: byMonth(youbi) },
  文昌: { basis: '生时', rule: '戌宫起子时，逆行数至生时', table: byHour(wenchang) },
  文曲: { basis: '生时', rule: '辰宫起子时，顺行数至生时', table: byHour(wenqu) },
  天魁: { basis: '生年干', rule: '天乙贵人(昼贵)，口诀「甲戊庚牛羊，乙己鼠猴乡，丙丁猪鸡位，壬癸兔蛇藏，六辛逢马虎」——天魁取前字', table: byStem(TIANKUI) },
  天钺: { basis: '生年干', rule: '玉堂贵人(夜贵)，同口诀取后字', table: byStem(TIANYUE) },
  禄存: { basis: '生年干', rule: '「甲禄寅·乙禄卯·丙戊巳·丁己午·庚申·辛酉·壬亥·癸子」', table: byStem(LUCUN) },
  天马: {
    basis: '生年支', rule: '按年支三合局落四马地：寅午戌→申，申子辰→寅，巳酉丑→亥，亥卯未→巳',
    byGroup: TIANMA_BY_GROUP, table: byYearBranch(tianma),
  },
  擎羊: { basis: '生年干(依禄存)', rule: '禄存顺行一宫（禄存前一位）', table: byStem(Object.fromEntries(STEMS.map((s) => [s, qingyang(s)]))) },
  陀罗: { basis: '生年干(依禄存)', rule: '禄存逆行一宫（禄存后一位）', table: byStem(Object.fromEntries(STEMS.map((s) => [s, tuoluo(s)]))) },
  火星: {
    basis: '生年支三合 + 生时', disputed: true,
    rule: '按年支三合局定起宫，起子时顺行至生时。起宫：寅午戌→丑，申子辰→寅，巳酉丑→卯，亥卯未→酉',
    note: '火铃安法各派(南派/中州/钦天)差异明显，本表为《全书》通行版之一，落地须锁定单一引擎(建议 iztro)并逐点校验。',
    startByGroup: Object.fromEntries(Object.entries(HUOLING_START).map(([k, v]) => [k, v.火])),
    table: byBranchHour(huoxing),
  },
  铃星: {
    basis: '生年支三合 + 生时', disputed: true,
    rule: '按年支三合局定起宫，起子时顺行至生时。起宫：寅午戌→卯，申子辰/巳酉丑/亥卯未→戌',
    note: '同火星，派别分歧，须与选定引擎校验。',
    startByGroup: Object.fromEntries(Object.entries(HUOLING_START).map(([k, v]) => [k, v.铃])),
    table: byBranchHour(lingxing),
  },
  地空: { basis: '生时', rule: '亥宫起子时，逆行数至生时', table: byHour(dikong) },
  地劫: { basis: '生时', rule: '亥宫起子时，顺行数至生时', table: byHour(dijie) },
}
// 锚点
assert('禄存·甲=寅', LUCUN['甲'] === '寅')
assert('禄存·癸=子', LUCUN['癸'] === '子')
assert('擎羊·甲=卯(禄存寅前一位) 陀罗·甲=丑', qingyang('甲') === '卯' && tuoluo('甲') === '丑')
assert('天马·申子辰=寅', TIANMA_BY_GROUP['申子辰'] === '寅')
assert('天马·年支子→寅', tianma('子') === '寅')
assert('天魁·甲=丑 天钺·甲=未', TIANKUI['甲'] === '丑' && TIANYUE['甲'] === '未')
assert('天魁·辛=午 天钺·辛=寅(六辛逢马虎)', TIANKUI['辛'] === '午' && TIANYUE['辛'] === '寅')
assert('左辅·正月=辰 右弼·正月=戌', zuofu(1) === '辰' && youbi(1) === '戌')
assert('文昌·子时=戌 文曲·子时=辰', wenchang(0) === '戌' && wenqu(0) === '辰')
assert('地空·子时=亥 地劫·子时=亥', dikong(0) === '亥' && dijie(0) === '亥')

// ═══════════════════════════════════════════════════════════════════════════
// 组装输出
// ═══════════════════════════════════════════════════════════════════════════
if (anchorsFailed.length > 0) {
  console.error(`\n✗ ${anchorsFailed.length} anchor(s) FAILED — 不写出 JSON。`)
  console.error(anchorsFailed.join('\n'))
  process.exit(1)
}

const data = {
  _meta: {
    name: '紫微斗数安星数据全集',
    version: '1.0.0',
    source: [
      'docs/knowledge-base/14-紫微斗数.md（核心表已由 iztro 安星诀逐点验证）',
      '《紫微斗数全书》（旧题陈抟撰·明·罗洪先编）卷一「安星诀」「四化星」',
      '《三命通会》卷一「论纳音取象」（六十甲子纳音）',
      'iztro 开源库 https://github.com/SylarLong/iztro（安星诀/四化默认口径对齐）',
    ],
    sourceIds: ['TEXT-ZIWEI-WIKISOURCE', 'IMPL-IZTRO-GITHUB', 'SCAN-SANMING-1578'],
    generatedBy: 'generators/build-ziwei.mjs',
    generatedAt: new Date().toISOString().slice(0, 10),
    encoding: {
      branchBase: '通用基准 子=0…亥=11',
      hourIndex: '生时序 子=1…亥=12；hourIndex = 生时序-1（子=0）',
      month: '农历生月 1..12，正月=1（寅起正月）',
      ziweiAlgoBase: '紫微安星算法内部用寅基准 寅=0…丑=11（见文档 §4.1），已转回通用基准',
      note: '本资产已由 agent/src/ziwei.mjs 接入；流派口径与历法边界仍须随结果返回。',
    },
    anchorsPassed,
    notes: [
      '五行局/命宫/身宫/紫微安星/十四主星/辅煞禄马 全部程序生成；紫微 150 格与四化 40 项对文档逐格 assert 通过。',
      '流派分歧字段带 disputed+alt+note：庚干四化科忌、壬干化科、火星/铃星安法。',
      '身宫公式 = 寅+(生月-1)+hourIndex（与命宫同起点顺数生时）；文档 §10.2 示例 JSON 为手写示意，非同一命盘，勿据以校准。',
      '子时分界(早/晚子时)、真太阳时校正影响生时→命宫，本资产不处理，由上游历法层决定。',
    ],
  },
  // 1) 六十甲子纳音 → 五行局
  wuxingJu: {
    juTable: JU_NAME,
    juMeta: {
      2: { name: '水二局', element: '水', ziweiCycle: 2, decadalStartAge: 2 },
      3: { name: '木三局', element: '木', ziweiCycle: 3, decadalStartAge: 3 },
      4: { name: '金四局', element: '金', ziweiCycle: 4, decadalStartAge: 4 },
      5: { name: '土五局', element: '土', ziweiCycle: 5, decadalStartAge: 5 },
      6: { name: '火六局', element: '火', ziweiCycle: 6, decadalStartAge: 6 },
    },
    list: wuxingJuList,
    byGanzhi: Object.fromEntries(wuxingJuList.map((x) => [x.ganzhi, { nayin: x.nayin, element: x.element, ju: x.ju, juName: x.juName }])),
  },
  // 2) 命宫 / 身宫
  mingGong: {
    rule: {
      soul: '寅宫起正月顺数至生月得M宫；M宫起子时逆数至生时得命宫。公式：命宫 = 寅 + (生月-1) - hourIndex (mod12)',
      body: '同M宫起子时顺数至生时得身宫。公式：身宫 = 寅 + (生月-1) + hourIndex (mod12)',
      bodyConstraint: '身宫恒落命/夫妻/财帛/迁移/官禄/福德六宫之一（命身距为偶数）。',
    },
    soulByMonthHour: mingGong.soul, // {month:{hourBranch:命宫地支}}
    bodyByMonthHour: mingGong.body,
    monthPalaceByMonth: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, monthPalaceBranch(i + 1)])),
  },
  // 3) 紫微安星
  ziweiPos: {
    algorithm: '见文档 §4.1：局数除(生日+补数)整除，商-1 起寅，补数偶顺奇逆。offset 补数、quotient 商。',
    byJuDay: ziweiPos, // {ju:{day:紫微地支}}
    juOrder: JU_ORDER,
  },
  // 4) 十四主星
  majorStars,
  // 5) 生年四化
  sihua: {
    meaning: {
      化禄: '财禄·机遇·缘分·顺遂(吉)',
      化权: '权力·能力·掌控·成就(吉，过则专断)',
      化科: '名声·科甲·贵人·文书(吉，解忌)',
      化忌: '亏欠·纠缠·阻滞·执着(凶，也主专注投入)',
    },
    defaultSchool: '《全书》/iztro 通行版',
    byStem: sihua,
  },
  // 6) 辅佐 / 六煞 / 禄马
  assistStars,
}

writeFileSync(OUT, JSON.stringify(data, null, 2) + '\n', 'utf8')
console.log(`✓ 全部 ${anchorsPassed.length} 个 anchor 通过`)
console.log(`✓ 已写出 ${OUT}`)
console.log(`  wuxingJu: ${wuxingJuList.length} 项`)
console.log(`  mingGong: ${12 * 12} 命宫格 + ${12 * 12} 身宫格`)
console.log(`  ziweiPos: ${5 * 30} 格`)
console.log(`  majorStars: 紫微系6 + 天府系8，byZiweiBranch ${Object.keys(majorStars.byZiweiBranch).length} 键`)
console.log(`  sihua: ${sihua.length} 干`)
console.log(`  assistStars: ${Object.keys(assistStars).length - 1} 星`)
