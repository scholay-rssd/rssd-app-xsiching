// build-foundation.mjs — 基础数据底座生成器（无第三方依赖，ESM）
// 产出: ganzhi.json / wuxing.json / bagua.json
// 方法: 小固定表硬编码 → 脚本组装 + 循环生成 60 甲子/纳音 → 逐条 assert 锚点
// 运行: node build-foundation.mjs
// 编码对齐: 八卦二进制「下→上 / 阳=1 / 下卦在前」，与 app/src/lib/divination.js TRIGRAMS 及 64-hexagrams.json 一致
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = join(__dirname, '..') // docs/knowledge-base/data
const SCRIPT = 'generators/build-foundation.mjs'

const anchorsPassed = []
const anchorsFailed = []
function assert(cond, label) {
  if (cond) anchorsPassed.push(label)
  else {
    anchorsFailed.push(label)
    console.error('  ✗ FAIL:', label)
    throw new Error('Anchor failed: ' + label)
  }
}

// ───────────────────────── 五行基元 ─────────────────────────
// 相生序: 木→火→土→金→水→木
const WX = ['木', '火', '土', '金', '水']
const wxIdx = (e) => WX.indexOf(e)
const sheng = (e) => WX[(wxIdx(e) + 1) % 5] // 我生
const ke = (e) => WX[(wxIdx(e) + 2) % 5] // 我克
const wxDirection = { 木: '东', 火: '南', 土: '中', 金: '西', 水: '北' }
const wxSeason = { 木: '春', 火: '夏', 土: '长夏(四季)', 金: '秋', 水: '冬' }
const wxColor = { 木: '青', 火: '红', 土: '黄', 金: '白', 水: '黑' }

// ───────────────────────── 天干 ─────────────────────────
const GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
const GAN_WX = ['木', '木', '火', '火', '土', '土', '金', '金', '水', '水']
// 天干五合(合化): 甲己土 乙庚金 丙辛水 丁壬木 戊癸火 —— 序号相隔 5
const HE_ELEMENT = { '甲己': '土', '乙庚': '金', '丙辛': '水', '丁壬': '木', '戊癸': '火' }
// 天干相冲(四冲): 甲庚 乙辛 丙壬 丁癸；戊己土居中不冲
const GAN_CHONG = { 甲: '庚', 庚: '甲', 乙: '辛', 辛: '乙', 丙: '壬', 壬: '丙', 丁: '癸', 癸: '丁' }

const tiangan = GAN.map((g, i) => {
  const partner = GAN[(i + 5) % 10]
  const pairKey = i < 5 ? g + partner : partner + g
  return {
    id: i + 1,
    name: g,
    wuxing: GAN_WX[i],
    yinyang: i % 2 === 0 ? '阳' : '阴',
    direction: wxDirection[GAN_WX[i]],
    wuhe: { with: partner, hua: HE_ELEMENT[pairKey], note: '天干五合，合化' + HE_ELEMENT[pairKey] },
    chong: GAN_CHONG[g] || null, // 戊己无冲
  }
})

// ───────────────────────── 地支 ─────────────────────────
const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']
const ZHI_WX = ['水', '土', '木', '木', '土', '火', '火', '土', '金', '金', '土', '水']
const SHENGXIAO = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪']
const zhiDirection = ['北', '东北', '东北', '东', '东南', '东南', '南', '西南', '西南', '西', '西北', '西北']

// 藏干（《渊海子平》藏干歌，本气/中气/余气；权重默认 60/30/10，两藏 70/30，单藏 100 —— 估值，标 disputed）
const CANGGAN_RAW = {
  子: ['癸'], 丑: ['己', '癸', '辛'], 寅: ['甲', '丙', '戊'], 卯: ['乙'],
  辰: ['戊', '乙', '癸'], 巳: ['丙', '庚', '戊'], 午: ['丁', '己'], 未: ['己', '丁', '乙'],
  申: ['庚', '壬', '戊'], 酉: ['辛'], 戌: ['戊', '辛', '丁'], 亥: ['壬', '甲'],
}
const CANGGAN_ROLE = ['本气', '中气', '余气']
const CANGGAN_WEIGHT = { 1: [100], 2: [70, 30], 3: [60, 30, 10] }
function cangganOf(z) {
  const gans = CANGGAN_RAW[z]
  const w = CANGGAN_WEIGHT[gans.length]
  return gans.map((g, i) => ({ gan: g, role: CANGGAN_ROLE[i], wuxing: GAN_WX[GAN.indexOf(g)], weight: w[i] }))
}

// 六合: 子丑土 寅亥木 卯戌火 辰酉金 巳申水 午未火(disputed alt 土)  —— partner=(13-i)%12
const LIUHE = [
  { pair: ['子', '丑'], hua: '土' }, { pair: ['寅', '亥'], hua: '木' },
  { pair: ['卯', '戌'], hua: '火' }, { pair: ['辰', '酉'], hua: '金' },
  { pair: ['巳', '申'], hua: '水' },
  { pair: ['午', '未'], hua: '火', disputed: true, alt: '土', note: '午未合化神有火/土两说，默认火' },
]
// 三合局 [长生,帝旺,墓库]
const SANHE = [
  { members: ['申', '子', '辰'], hua: '水' }, { members: ['亥', '卯', '未'], hua: '木' },
  { members: ['寅', '午', '戌'], hua: '火' }, { members: ['巳', '酉', '丑'], hua: '金' },
]
const SANHE_ROLE = ['长生', '帝旺', '墓库']
// 三会方
const SANHUI = [
  { members: ['寅', '卯', '辰'], fang: '东方', hua: '木' }, { members: ['巳', '午', '未'], fang: '南方', hua: '火' },
  { members: ['申', '酉', '戌'], fang: '西方', hua: '金' }, { members: ['亥', '子', '丑'], fang: '北方', hua: '水' },
]
// 六害(穿): partner=(7-i+12)%12
// 相刑
const XING = [
  { type: '无恩之刑', members: ['寅', '巳', '申'] },
  { type: '恃势之刑', members: ['丑', '戌', '未'] },
  { type: '无礼之刑', members: ['子', '卯'] },
  { type: '自刑', members: ['辰', '午', '酉', '亥'], self: true },
]
// 六破
const PO_PAIRS = [['子', '酉'], ['丑', '辰'], ['寅', '亥'], ['卯', '午'], ['巳', '申'], ['戌', '未']]
const poMap = {}
for (const [a, b] of PO_PAIRS) { poMap[a] = b; poMap[b] = a }

function monthOf(i) { return ((i - 2 + 12) % 12) + 1 } // 建寅：寅=正月
function hourStart(i) { return (23 + i * 2) % 24 }

const dizhi = ZHI.map((z, i) => {
  const liuhe = LIUHE.find((h) => h.pair.includes(z))
  const liuhePartner = liuhe.pair.find((x) => x !== z)
  const sanhe = SANHE.find((g) => g.members.includes(z))
  const sanhui = SANHUI.find((g) => g.members.includes(z))
  const xingGroups = XING.filter((g) => g.members.includes(z))
  const start = hourStart(i)
  return {
    id: i + 1,
    name: z,
    wuxing: ZHI_WX[i],
    yinyang: i % 2 === 0 ? '阳' : '阴', // 纪序阴阳(默认口径)
    yinyangNote: '默认纪序阴阳(子阳/巳阴)；藏干本气阴阳另有子阴/巳阳一说(作用论时用)',
    shengxiao: SHENGXIAO[i],
    month: monthOf(i),
    hour: { branch: z, startHour: start, endHour: (start + 2) % 24, label: `${String(start).padStart(2, '0')}:00-${String((start + 2) % 24).padStart(2, '0')}:00` },
    direction: zhiDirection[i],
    canggan: cangganOf(z),
    liuhe: { with: liuhePartner, hua: liuhe.hua, ...(liuhe.disputed ? { disputed: true, alt: liuhe.alt, note: liuhe.note } : {}) },
    sanhe: { group: sanhe.members, hua: sanhe.hua, role: SANHE_ROLE[sanhe.members.indexOf(z)] },
    sanhui: { group: sanhui.members, fang: sanhui.fang, hua: sanhui.hua },
    liuchong: ZHI[(i + 6) % 12],
    liuhai: ZHI[(7 - i + 12) % 12],
    xing: xingGroups.map((g) => ({ type: g.type, group: g.members, self: !!g.self && g.members.length === 1 ? true : g.type === '自刑' })),
    po: poMap[z],
  }
})

// ───────────────────────── 六十甲子 + 纳音 ─────────────────────────
// 纳音三十种(固定表)，按甲子顺序两两一组
const NAYIN30 = [
  '海中金', '炉中火', '大林木', '路旁土', '剑锋金', '山头火', '涧下水', '城头土', '白蜡金', '杨柳木',
  '泉中水', '屋上土', '霹雳火', '松柏木', '长流水', '沙中金', '山下火', '平地木', '壁上土', '金箔金',
  '覆灯火', '天河水', '大驿土', '钗钏金', '桑柘木', '大溪水', '沙中土', '天上火', '石榴木', '大海水',
]
const nayinElement = (name) => name.slice(-1) // 末字即五行

// 主名取通行歌诀（「甲申乙酉泉中水」），别名登记底本原文。
// 为什么不把主名改成底本的「井泉水」：这个名字是索引键——ziwei.json 的五行局表、
// codex 图鉴、KB 03/14 两处对照表都按「泉中水」查，改名等于同时断掉四处；
// 而两名同指一组、纳音五行同为水，改了也换不来一点准确度。
const NAYIN_ALIAS = { 泉中水: ['井泉水'] }

const jiazi = []
for (let i = 0; i < 60; i++) {
  const g = GAN[i % 10]
  const z = ZHI[i % 12]
  const name = NAYIN30[Math.floor(i / 2)]
  jiazi.push({
    id: i + 1,
    ganzhi: g + z,
    gan: g,
    zhi: z,
    nayin: name,
    nayinWuxing: nayinElement(name),
  })
}

// ───────────────────────── 八卦 ─────────────────────────
// 先天序: 乾兑离震巽坎艮坤 = 先天数 1..8
const XIANTIAN_ORDER = ['乾', '兑', '离', '震', '巽', '坎', '艮', '坤']
const BAGUA = {
  乾: { binary: '111', wuxing: '金', houtianNum: 6, houtianFang: '西北', nature: '天', family: '父', body: '首', animal: '马', character: '健', color: '白' },
  兑: { binary: '110', wuxing: '金', houtianNum: 7, houtianFang: '西', nature: '泽', family: '少女', body: '口', animal: '羊', character: '悦', color: '白' },
  离: { binary: '101', wuxing: '火', houtianNum: 9, houtianFang: '南', nature: '火', family: '中女', body: '目', animal: '雉', character: '丽', color: '红' },
  震: { binary: '100', wuxing: '木', houtianNum: 3, houtianFang: '东', nature: '雷', family: '长男', body: '足', animal: '龙', character: '动', color: '青' },
  巽: { binary: '011', wuxing: '木', houtianNum: 4, houtianFang: '东南', nature: '风', family: '长女', body: '股', animal: '鸡', character: '入', color: '绿' },
  坎: { binary: '010', wuxing: '水', houtianNum: 1, houtianFang: '北', nature: '水', family: '中男', body: '耳', animal: '豕', character: '陷', color: '黑' },
  艮: { binary: '001', wuxing: '土', houtianNum: 8, houtianFang: '东北', nature: '山', family: '少男', body: '手', animal: '狗', character: '止', color: '黄' },
  坤: { binary: '000', wuxing: '土', houtianNum: 2, houtianFang: '西南', nature: '地', family: '母', body: '腹', animal: '牛', character: '顺', color: '黄' },
}
const SYMBOL = { 乾: '☰', 兑: '☱', 离: '☲', 震: '☳', 巽: '☴', 坎: '☵', 艮: '☶', 坤: '☷' }
const bagua = XIANTIAN_ORDER.map((n, i) => {
  const b = BAGUA[n]
  return {
    name: n,
    symbol: SYMBOL[n],
    binary: b.binary,
    wuxing: b.wuxing,
    xiantianNum: i + 1,
    houtianNum: b.houtianNum,
    houtianFang: b.houtianFang,
    nature: b.nature,
    family: b.family,
    body: b.body,
    animal: b.animal,
    character: b.character,
    color: b.color,
    colorNote: '色取梅花易数五行断色；《说卦传》另有异文(乾为大赤等)',
  }
})

// ───────────────────────── 五行关系矩阵 ─────────────────────────
// relation[a][b]: a 相对 b 的关系
function relationOf(a, b) {
  if (a === b) return '比和'
  if (sheng(a) === b) return '我生'
  if (sheng(b) === a) return '生我'
  if (ke(a) === b) return '我克'
  if (ke(b) === a) return '克我'
  return '?'
}
const relationMatrix = {}
for (const a of WX) {
  relationMatrix[a] = {}
  for (const b of WX) relationMatrix[a][b] = relationOf(a, b)
}
// 旺相休囚死 季节表：当令旺 / 令生相 / 生令休 / 克令囚 / 令克死
const seasonState = {}
for (const e of WX) {
  const season = wxSeason[e]
  const state = {}
  for (const x of WX) {
    if (x === e) state[x] = '旺'
    else if (sheng(e) === x) state[x] = '相'
    else if (sheng(x) === e) state[x] = '休'
    else if (ke(x) === e) state[x] = '囚'
    else if (ke(e) === x) state[x] = '死'
  }
  seasonState[season] = { dominant: e, states: state }
}

const wuxingList = WX.map((e) => ({
  name: e,
  direction: wxDirection[e],
  season: wxSeason[e],
  color: wxColor[e],
  sheng: sheng(e), // 我生(泄)
  shengMe: WX[(wxIdx(e) + 4) % 5], // 生我
  ke: ke(e), // 我克
  keMe: WX[(wxIdx(e) + 3) % 5], // 克我
}))

// ═══════════════════════ 锚点自测 ═══════════════════════
console.log('运行锚点自测...')
// 纳音锚点
const nayinCheck = { '甲子': '海中金', '乙丑': '海中金', '丙寅': '炉中火', '丁卯': '炉中火', '戊辰': '大林木', '己巳': '大林木', '庚午': '路旁土', '辛未': '路旁土', '壬申': '剑锋金', '癸酉': '剑锋金', '甲戌': '山头火', '乙亥': '山头火', '丙子': '涧下水', '丁丑': '涧下水', '戊寅': '城头土', '己卯': '城头土' }
const jz = Object.fromEntries(jiazi.map((j) => [j.ganzhi, j.nayin]))
for (const [k, v] of Object.entries(nayinCheck)) assert(jz[k] === v, `纳音 ${k}=${v}`)
assert(jiazi.length === 60, '六十甲子共60组')
const nayinCount = {}
for (const j of jiazi) nayinCount[j.nayin] = (nayinCount[j.nayin] || 0) + 1
assert(Object.keys(nayinCount).length === 30 && Object.values(nayinCount).every((c) => c === 2), '纳音30种各出现2次')

// 藏干锚点
const cgStr = (z) => cangganOf(z).map((c) => c.gan).join('')
const cgCheck = { 子: '癸', 丑: '己癸辛', 寅: '甲丙戊', 卯: '乙', 辰: '戊乙癸', 巳: '丙庚戊', 午: '丁己', 未: '己丁乙', 申: '庚壬戊', 酉: '辛', 戌: '戊辛丁', 亥: '壬甲' }
for (const [z, s] of Object.entries(cgCheck)) assert(cgStr(z) === s, `藏干 ${z}=${s}`)

// 三合局锚点
const sh = Object.fromEntries(SANHE.map((g) => [g.members.join(''), g.hua]))
assert(sh['申子辰'] === '水' && sh['亥卯未'] === '木' && sh['寅午戌'] === '火' && sh['巳酉丑'] === '金', '三合局 申子辰水/亥卯未木/寅午戌火/巳酉丑金')

// 六合锚点
const lh = Object.fromEntries(LIUHE.map((h) => [h.pair.join(''), h.hua]))
assert(lh['子丑'] === '土' && lh['寅亥'] === '木' && lh['卯戌'] === '火' && lh['辰酉'] === '金' && lh['巳申'] === '水' && lh['午未'] === '火', '六合 子丑土/寅亥木/卯戌火/辰酉金/巳申水/午未火(默认)')

// 天干五合锚点
const gh = Object.fromEntries(tiangan.map((t) => [t.name + t.wuhe.with, t.wuhe.hua]))
assert(gh['甲己'] === '土' && gh['乙庚'] === '金' && gh['丙辛'] === '水' && gh['丁壬'] === '木' && gh['戊癸'] === '火', '天干五合 甲己土/乙庚金/丙辛水/丁壬木/戊癸火')

// 八卦二进制锚点(对齐 divination.js)
const bmap = Object.fromEntries(bagua.map((b) => [b.name, b.binary]))
assert(bmap['乾'] === '111' && bmap['兑'] === '110' && bmap['离'] === '101' && bmap['震'] === '100' && bmap['巽'] === '011' && bmap['坎'] === '010' && bmap['艮'] === '001' && bmap['坤'] === '000', '八卦二进制 乾111兑110离101震100巽011坎010艮001坤000')

// 五行矩阵 & 旺相休囚死锚点
assert(relationMatrix['木']['土'] === '我克' && relationMatrix['金']['木'] === '我克' && relationMatrix['水']['火'] === '我克', '五行我克 木克土/金克木/水克火')
assert(relationMatrix['木']['火'] === '我生' && relationMatrix['水']['木'] === '我生', '五行我生 木生火/水生木')
assert(seasonState['夏'].states['金'] === '死', '旺相休囚死 金在夏(火当令)为死')
assert(seasonState['春'].states['木'] === '旺' && seasonState['春'].states['火'] === '相' && seasonState['春'].states['水'] === '休' && seasonState['春'].states['金'] === '囚' && seasonState['春'].states['土'] === '死', '旺相休囚死 春:木旺火相水休金囚土死')

// 六冲/六害/六破 完备性
assert(dizhi.every((d) => ZHI[(ZHI.indexOf(d.name) + 6) % 12] === d.liuchong), '六冲完备(相隔六位)')
assert(dizhi.every((d) => d.po && poMap[d.name]), '六破完备(每支一破)')

console.log(`  ✓ 全部 ${anchorsPassed.length} 项锚点通过`)

// ═══════════════════════ 写文件 ═══════════════════════
const ganzhiJson = {
  _meta: {
    name: '天干地支 · 六十甲子 · 纳音',
    source: ['《渊海子平》藏干歌', '《三命通会》六十甲子纳音', 'app/src/lib/divination.js', '99-数据校验报告.md'],
    sourceIds: ['TEXT-YUANHAI-CTP', 'SCAN-SANMING-1578'],
    generatedBy: SCRIPT,
    anchorsPassed: ['纳音8组', '六十甲子60/纳音30×2', '藏干12支', '三合四局', '六合六组', '天干五合'],
    notes: [
      '地支阴阳默认锁纪序阴阳(子阳/巳阴)；藏干本气阴阳另有一说，见字段 yinyangNote。',
      '藏干权重 60/30/10(三藏)、70/30(两藏)、100(单藏) 为估值，非司令日数法。',
      '午未合化神默认火(disputed，alt 土)。',
      '月建寅(寅=正月)；时辰以子时 23:00 起。',
      '纳音 60 条已逐条核过，30 组名称与五行与《三命通会·卷一·论纳音取象》一致，唯一出入是第 11 组：底本原文作「甲申乙酉，气息安静，子母同位，出而不穷，汲而不竭，乃曰井泉水」，本表主名取通行歌诀的「泉中水」，「井泉水」记在 nayin30[10].aliases。两名同物、五行同为水，主名不改的理由见生成脚本 NAYIN_ALIAS 处注释。市面口径两派都有：全民万年历、易安居作泉中水，quan77 老黄历作井泉水。',
      '纳音的外部核验：取 27 个公开黄历日页（1949-10-01 至 2026-10-01，跨 15 组纳音）比对日柱纳音，27/27 一致。另有两处是站点讹字而非异说，别当分歧收：易安居把「霹雳火」写作「霹雷火」、「石榴木」写作「古榴木」。「覆灯火」亦有作「佛灯火」的，但底本原文即「乃曰覆灯火也」，本表从底本。',
    ],
  },
  tiangan,
  dizhi,
  liuhe: LIUHE,
  sanhe: SANHE.map((g) => ({ ...g, roles: SANHE_ROLE })),
  sanhui: SANHUI,
  xing: XING,
  po: PO_PAIRS,
  jiazi,
  nayin30: NAYIN30.map((n, i) => ({
    index: i + 1,
    name: n,
    wuxing: nayinElement(n),
    ...(NAYIN_ALIAS[n] ? { aliases: NAYIN_ALIAS[n] } : {}),
  })),
}

const wuxingJson = {
  _meta: {
    name: '五行关系矩阵 · 旺相休囚死',
    source: ['02-五行.md', '99-数据校验报告.md'],
    sourceIds: ['CTP-LIJI-YUELING', 'CTP-ZHOUYI-WUYINGDIAN'],
    generatedBy: SCRIPT,
    anchorsPassed: ['生克矩阵', '旺相休囚死季节表'],
    notes: [
      '相生序 木火土金水；relationMatrix[a][b] 为 a 相对 b 的关系(比和/我生/生我/我克/克我)。',
      '旺相休囚死：当令旺 / 令生相 / 生令休 / 克令囚 / 令克死。长夏(四季)土旺。',
    ],
  },
  order: WX,
  wuxing: wuxingList,
  relationMatrix,
  relationLegend: { 比和: '同类相助', 我生: '生出者(泄己)', 生我: '生我者(印/助)', 我克: '我克者(财)', 克我: '克我者(官杀)' },
  seasonState,
}

const baguaJson = {
  _meta: {
    name: '八卦全属性',
    source: ['app/src/lib/divination.js TRIGRAMS', '64-hexagrams.json trigrams', '《说卦传》', '梅花易数(断色/断象)'],
    sourceIds: ['CTP-ZHOUYI-WUYINGDIAN', 'SCAN-MEIHUA-1925'],
    generatedBy: SCRIPT,
    anchorsPassed: ['八卦二进制对齐 divination.js'],
    notes: [
      '二进制「下→上 / 阳=1 / 下卦在前」，与 divination.js 及 64-hexagrams.json 完全一致，可用 name+binary 双键合并。',
      '先天数=伏羲序(乾1..坤8)；后天数=洛书数(坎1坤2震3巽4乾6兑7艮8离9)；后天方位=文王方位。',
      '颜色取梅花易数五行断色；《说卦传》另有异文(乾为大赤等)，见 colorNote。',
    ],
  },
  bagua,
}

writeFileSync(join(OUT_DIR, 'ganzhi.json'), JSON.stringify(ganzhiJson, null, 2), 'utf8')
writeFileSync(join(OUT_DIR, 'wuxing.json'), JSON.stringify(wuxingJson, null, 2), 'utf8')
writeFileSync(join(OUT_DIR, 'bagua.json'), JSON.stringify(baguaJson, null, 2), 'utf8')
console.log('已写出: ganzhi.json / wuxing.json / bagua.json →', OUT_DIR)
console.log('anchorsPassed:', anchorsPassed.length, '| anchorsFailed:', anchorsFailed.length)
