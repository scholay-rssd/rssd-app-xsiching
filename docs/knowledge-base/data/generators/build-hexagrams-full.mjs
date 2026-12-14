// build-hexagrams-full.mjs
// 周易六十四卦全集生成器（卦爻辞 + 彖象 + 结构字段）
// ------------------------------------------------------------------
// 方法：
//   · 文本类（卦辞/384爻辞/用辞/彖辞/大象辞）取自权威公版数据源，逐条组装；
//     对两源分歧处以 ctext.org（中国哲学书电子化计划）通行本逐条核校后取默认值。
//   · 结构字段（错/综/互卦、卦宫、世应、卦五行、序卦号）一律程序生成，严禁手抄。
//   · 脚本内对给定 anchor cases 写 assert，跑 `node build-hexagrams-full.mjs` 须全绿。
//
// 编码约定（全项目统一）：二进制「下→上 / 阳=1 / 下卦在前」，与
//   app/src/lib/divination.js 的 TRIGRAMS 及 64-hexagrams.json 的 binary 完全一致。
//
// 运行：node docs/knowledge-base/data/generators/build-hexagrams-full.mjs
// 产物：docs/knowledge-base/data/hexagrams-full.json
// ------------------------------------------------------------------

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DATA_DIR = join(__dirname, '..')          // docs/knowledge-base/data
const RAW_DIR = join(DATA_DIR, '_raw')
const REPO_ROOT = join(DATA_DIR, '..', '..', '..') // 8trigrams/
const BASE_JSON = join(REPO_ROOT, '64-hexagrams.json')
const OUT_JSON = join(DATA_DIR, 'hexagrams-full.json')

const SCRIPT_NAME = 'generators/build-hexagrams-full.mjs'

// ---------- 数据源（公版）----------
// 主文本源（简体，已核对匹配乾卦全部锚点）：
//   周易.json / 易传.json —— hanzhaodeng/chinese-ancient-text（GitHub，公版古籍 JSON）
// 交叉校验源（简体）：
//   iching.json / tuan.json / xiang.json —— john-walks-slow/open-iching（GitHub）
// 分歧仲裁源（繁体，逐条核校）：
//   ctext.org 《周易》book-of-changes（中国哲学书电子化计划）
const SOURCES = {
  zhouyi: {
    file: 'hzd__周易.json',
    url: 'https://raw.githubusercontent.com/hanzhaodeng/chinese-ancient-text/01a1183cd9bbc243bb156967043c32b6685c0d2f/%E5%91%A8%E6%98%93.json',
  },
  yizhuan: {
    file: 'hzd__易传.json',
    url: 'https://raw.githubusercontent.com/hanzhaodeng/chinese-ancient-text/01a1183cd9bbc243bb156967043c32b6685c0d2f/%E6%98%93%E4%BC%A0.json',
  },
  oiIching: {
    file: 'iching__iching.json',
    url: 'https://raw.githubusercontent.com/john-walks-slow/open-iching/4c5f00f8cb62c6e0d2471243d28150b473ef592f/iching/iching.json',
  },
  oiTuan: {
    file: 'ichuan__tuan.json',
    url: 'https://raw.githubusercontent.com/john-walks-slow/open-iching/4c5f00f8cb62c6e0d2471243d28150b473ef592f/ichuan/tuan.json',
  },
  oiXiang: {
    file: 'ichuan__xiang.json',
    url: 'https://raw.githubusercontent.com/john-walks-slow/open-iching/4c5f00f8cb62c6e0d2471243d28150b473ef592f/ichuan/xiang.json',
  },
}

async function loadSource(key) {
  const { file, url } = SOURCES[key]
  const path = join(RAW_DIR, file)
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'))
  // 离线优先；缺失时回源抓取并缓存到 _raw（可复现）
  const res = await fetch(url)
  if (res.status !== 200) throw new Error(`fetch ${key} failed: ${res.status} ${url}`)
  const text = await res.text()
  writeFileSync(path, text)
  return JSON.parse(text)
}

// ================================================================
// 一、结构生成工具（可算的一律程序生成）
// ================================================================

// 八卦：二进制(下→上) → 卦名（与 divination.js TRIGRAMS 对齐，用于自校）
const TRIGRAMS = {
  '111': '乾', '000': '坤', '100': '震', '011': '巽',
  '010': '坎', '101': '离', '001': '艮', '110': '兑',
}

// 京房八宫：宫首八纯卦二进制 + 宫五行
const PALACES = [
  { palace: '乾', tri: '111', wuxing: '金' },
  { palace: '兑', tri: '110', wuxing: '金' },
  { palace: '离', tri: '101', wuxing: '火' },
  { palace: '震', tri: '100', wuxing: '木' },
  { palace: '巽', tri: '011', wuxing: '木' },
  { palace: '坎', tri: '010', wuxing: '水' },
  { palace: '艮', tri: '001', wuxing: '土' },
  { palace: '坤', tri: '000', wuxing: '土' },
]

// 八宫内七变 + 本宫：flipIdx=相对宫首所翻的爻序号(0=初爻…5=上爻)
// 世/应爻位（1=初…6=上），依《卜筮正宗》八宫世应规律
const RANKS = [
  { rank: '本宫', flip: [], world: 6, response: 3 },
  { rank: '一世', flip: [0], world: 1, response: 4 },
  { rank: '二世', flip: [0, 1], world: 2, response: 5 },
  { rank: '三世', flip: [0, 1, 2], world: 3, response: 6 },
  { rank: '四世', flip: [0, 1, 2, 3], world: 4, response: 1 },
  { rank: '五世', flip: [0, 1, 2, 3, 4], world: 5, response: 2 },
  { rank: '游魂', flip: [0, 1, 2, 4], world: 4, response: 1 },
  { rank: '归魂', flip: [4], world: 3, response: 6 },
]

const flipBit = (c) => (c === '1' ? '0' : '1')

/** 错卦：六爻全变（逐位取反） */
function cuoBinary(bin) {
  return bin.split('').map(flipBit).join('')
}
/** 综卦：整卦上下颠倒（六爻次序整体反转） */
function zongBinary(bin) {
  return bin.split('').reverse().join('')
}
/** 互卦：下卦取 2-3-4 爻、上卦取 3-4-5 爻（爻序 1..6 → 索引 0..5） */
function huBinary(bin) {
  const lower = bin[1] + bin[2] + bin[3] // 2,3,4 爻
  const upper = bin[2] + bin[3] + bin[4] // 3,4,5 爻
  return lower + upper
}

/** 由八宫算法反推：binary → { palace, rank, world, response, wuxing } */
function buildPalaceMap() {
  const map = new Map()
  for (const p of PALACES) {
    const head = p.tri + p.tri // 八纯卦
    for (const r of RANKS) {
      const arr = head.split('')
      for (const idx of r.flip) arr[idx] = flipBit(arr[idx])
      const bin = arr.join('')
      if (map.has(bin)) throw new Error(`卦宫映射冲突 ${bin}: ${JSON.stringify(map.get(bin))} vs ${p.palace}${r.rank}`)
      map.set(bin, {
        palace: p.palace,
        rank: r.rank,
        world: r.world,
        response: r.response,
        wuxing: p.wuxing,
      })
    }
  }
  if (map.size !== 64) throw new Error(`卦宫映射应覆盖 64 卦，实得 ${map.size}`)
  return map
}

// ================================================================
// 二、文本组装
// ================================================================

const stripLabel = (line) => line.split(/[：:]/).slice(1).join('：').trim()
const norm = (s) => s.replace(/[。，、；：！？　\s“”‘’"「」『』（）()]/g, '')

// 大象辞 = 象传该卦 content[0] 中「小象」之前的部分（以全角空格分隔）
function extractDaXiang(content) {
  return content[0].split(/[　\s]{2,}/)[0].trim()
}

// 全局简体规范：後→后（易传源保留了部分繁体「後」），遯→遁（与底本卦名一致）
function normalizeText(s) {
  return s.replace(/後/g, '后').replace(/遯/g, '遁').replace(/勅/g, '敕').replace(/[ 　]+/g, '')
}

// ---------- 经 ctext.org 通行本逐条核校后的默认修订（覆盖主源笔误）----------
// 每条均已用 ctext《周易》原文对照；括注为主源原误值。
const YAOCI_FIX = {
  // id -> { pos(1..6): correctedText }
  15: { 4: '无不利，撝谦。' },                                  // 主源作「捴谦」
  25: { 2: '不耕获，不菑畬，则利有攸往。' },                    // 主源作「菑畲…则利用攸往」
  29: { 6: '系用徽纆，寘于丛棘，三岁不得，凶。' },              // 主源作「窴于丛棘」
  47: { 6: '困于葛藟，于臲卼，曰动悔。有悔，征吉。' },          // 主源残缺作「臲<臬兀>」
  48: { 5: '井冽，寒泉食。' },                                  // 主源作「井洌」
  51: { 5: '震往来厉，亿无丧，有事。' },                        // 主源作「意无丧」
  55: { 3: '丰其沛，日中见沬，折其右肱，无咎。' },              // 主源作「见沫」
  56: { 6: '鸟焚其巢，旅人先笑后号咷。丧牛于易，凶。' },        // 主源残缺作「后号」
}
const DAXIANG_FIX = {
  10: '上天下泽，履；君子以辨上下，定民志。', // 主源作「辩上下」；ctext本作「安民志」，从通行本「定民志」
  26: '天在山中，大畜；君子以多识前言往行，以畜其德。', // 主源作「多识前贤往行」
}
const TUAN_FIX = {
  22: (s) => s.replace('有攸住', '有攸往'), // 主源笔误「住」
  51: (s) => s.replace(/\[?不丧匕鬯\]?，?/g, ''), // 主源夹入卦辞残片「[不丧匕鬯]，」，通行彖传无此句（连同残留逗号一并删除）
}

// ================================================================
// 三、主流程
// ================================================================

async function main() {
  const base = JSON.parse(readFileSync(BASE_JSON, 'utf8'))
  const baseHex = base.hexagrams
  const zhouyi = (await loadSource('zhouyi')).articles      // 64，含卦辞+爻辞(+用九/用六)
  const yizhuan = (await loadSource('yizhuan')).articles    // 168：彖0-63 / 象64-127 / …
  const oiIching = await loadSource('oiIching')             // 交叉校验：爻辞
  const oiTuan = await loadSource('oiTuan')                 // 交叉校验：彖
  const oiXiang = await loadSource('oiXiang')               // 交叉校验：大象

  const tuanArr = yizhuan.slice(0, 64).map((a) => a.content[0])      // 彖，按 id 顺序
  const xiangArr = yizhuan.slice(64, 128)                            // 象，按 id 顺序

  const byBinary = new Map(baseHex.map((h) => [h.binary, h.id]))
  const palaceMap = buildPalaceMap()

  const assertPass = []
  const crossCheck = { yaoci: [], tuan: [], daxiang: [] }

  const hexagrams = baseHex.map((h, i) => {
    const id = h.id
    const zy = zhouyi[i]

    // --- 爻辞（六爻）+ 用辞 ---
    const yaoLines = zy.content.slice(1)
    const sixYao = yaoLines.filter((l) => !/^用/.test(l.split(/[：:]/)[0]))
    const yongLine = yaoLines.find((l) => /^用/.test(l.split(/[：:]/)[0]))
    if (sixYao.length !== 6) throw new Error(`id${id} 爻辞数应为6，实得 ${sixYao.length}`)

    const yaoci = sixYao.map((line, p) => {
      const name = line.split(/[：:]/)[0].trim()
      // 九=阳(1) 六=阴(0)，须与 binary 逐位一致（文本↔编码自校）
      const yy = /九/.test(name) ? 1 : /六/.test(name) ? 0 : -1
      if (yy !== +h.binary[p]) throw new Error(`id${id} 第${p + 1}爻题「${name}」与 binary[${p}]=${h.binary[p]} 阴阳不符`)
      let text = normalizeText(stripLabel(line))
      if (YAOCI_FIX[id] && YAOCI_FIX[id][p + 1]) text = YAOCI_FIX[id][p + 1]
      return { pos: p + 1, name, text }
    })

    let yong = null
    if (yongLine) {
      yong = { name: yongLine.split(/[：:]/)[0].trim(), text: normalizeText(stripLabel(yongLine)) }
    }

    // --- 彖辞 ---
    let tuan = normalizeText(tuanArr[i])
    if (TUAN_FIX[id]) tuan = TUAN_FIX[id](tuan)

    // --- 大象辞 ---
    let daxiang = normalizeText(extractDaXiang(xiangArr[i].content))
    if (DAXIANG_FIX[id]) daxiang = DAXIANG_FIX[id]

    // --- 交叉校验（记录两源分歧，透明披露）---
    oiIching[i].lines.forEach((l, k) => {
      if (k < 6 && norm(yaoci[k].text) !== norm(l.scripture)) {
        crossCheck.yaoci.push({ id, pos: k + 1, chosen: yaoci[k].text, alt: l.scripture })
      }
    })
    const oiT = oiTuan['iching__' + id]
    if (oiT !== undefined && norm(tuan) !== norm(oiT)) crossCheck.tuan.push({ id })
    const oiX = oiXiang['iching__' + id]
    if (oiX !== undefined && norm(daxiang) !== norm(oiX)) crossCheck.daxiang.push({ id, chosen: daxiang, alt: oiX })

    // --- 结构字段（程序生成）---
    const cuoBin = cuoBinary(h.binary)
    const zongBin = zongBinary(h.binary)
    const huBin = huBinary(h.binary)
    const cuo = byBinary.get(cuoBin)
    const zong = byBinary.get(zongBin)
    const hu = byBinary.get(huBin)
    if (!cuo || !zong || !hu) throw new Error(`id${id} 错综互回查失败 cuo=${cuoBin} zong=${zongBin} hu=${huBin}`)

    const pinfo = palaceMap.get(h.binary)
    if (!pinfo) throw new Error(`id${id} binary=${h.binary} 未定卦宫`)

    return {
      id,
      name: h.name,
      symbol: h.symbol,
      composition: h.composition,
      binary: h.binary,
      originalText: h.originalText,
      meaning: h.meaning,
      yaoci,
      yong,
      tuan,
      daxiang,
      guagong: { palace: pinfo.palace, palaceName: pinfo.palace + '宫', rank: pinfo.rank },
      shiYao: pinfo.world,
      yingYao: pinfo.response,
      wuxing: pinfo.wuxing,
      cuo,
      zong,
      hu,
      xugua: id,
    }
  })

  // ================================================================
  // 四、锚点自测（必须全绿）
  // ================================================================
  const A = (cond, label) => {
    if (!cond) throw new Error('ANCHOR FAILED: ' + label)
    assertPass.push(label)
  }
  const stripTail = (s) => s.replace(/[。，、；！？]+$/g, '')
  const qian = hexagrams[0]
  const kun = hexagrams[1]

  // 乾卦六爻辞 + 用九
  A(stripTail(qian.yaoci[0].text) === '潜龙勿用', '乾·初九=潜龙勿用')
  A(stripTail(qian.yaoci[1].text) === '见龙在田，利见大人', '乾·九二=见龙在田，利见大人')
  A(stripTail(qian.yaoci[2].text) === '君子终日乾乾，夕惕若厉，无咎', '乾·九三=君子终日乾乾，夕惕若厉，无咎')
  A(stripTail(qian.yaoci[3].text) === '或跃在渊，无咎', '乾·九四=或跃在渊，无咎')
  A(stripTail(qian.yaoci[4].text) === '飞龙在天，利见大人', '乾·九五=飞龙在天，利见大人')
  A(stripTail(qian.yaoci[5].text) === '亢龙有悔', '乾·上九=亢龙有悔')
  A(qian.yong && qian.yong.name === '用九' && stripTail(qian.yong.text) === '见群龙无首，吉', '乾·用九=见群龙无首，吉')
  A(kun.yong && kun.yong.name === '用六', '坤·用六 存在')

  // 序卦：首乾(1) 次坤(2) … 末既济(63) 未济(64)
  A(hexagrams[0].name === '乾' && hexagrams[0].xugua === 1, '序卦·首乾(1)')
  A(hexagrams[1].name === '坤' && hexagrams[1].xugua === 2, '序卦·次坤(2)')
  A(hexagrams[62].name === '既济' && hexagrams[62].xugua === 63, '序卦·63既济')
  A(hexagrams[63].name === '未济' && hexagrams[63].xugua === 64, '序卦·64未济')
  hexagrams.forEach((x) => { if (x.xugua !== x.id) throw new Error('xugua≠id @' + x.id) })
  A(true, '序卦·xugua===id 全部一致(64)')

  // 编码
  A(hexagrams[62].binary === '101010', '既济 binary=101010')
  A(hexagrams[63].binary === '010101', '未济 binary=010101')

  // 错/综/互
  A(cuoBinary('111111') === '000000' && qian.cuo === 2, '乾错卦=坤(id2)')
  A(qian.zong === 1, '乾综卦=乾(自综, id1)')
  A(hexagrams[1].cuo === 1, '坤错卦=乾(id1)')
  A(hexagrams[28].zong === 29 && hexagrams[29].zong === 30, '坎/离自综')

  // 卦宫
  A(qian.guagong.palace === '乾' && qian.guagong.rank === '本宫', '乾宫首卦=乾(本宫)')
  A(hexagrams[28].guagong.palace === '坎' && hexagrams[28].guagong.rank === '本宫', '坎宫首卦=坎(本宫)')
  A(qian.wuxing === '金' && hexagrams[28].wuxing === '水', '卦五行 乾=金/坎=水')
  A(qian.shiYao === 6 && qian.yingYao === 3, '乾世应=世6应3')

  // 全覆盖性：错/综/互均落在 1..64；八宫各 8 卦
  hexagrams.forEach((x) => {
    for (const k of ['cuo', 'zong', 'hu']) {
      if (!(x[k] >= 1 && x[k] <= 64)) throw new Error(`id${x.id} ${k} 越界`)
    }
  })
  const palaceCount = {}
  hexagrams.forEach((x) => { palaceCount[x.guagong.palace] = (palaceCount[x.guagong.palace] || 0) + 1 })
  if (Object.values(palaceCount).some((n) => n !== 8) || Object.keys(palaceCount).length !== 8)
    throw new Error('八宫分布应各8卦: ' + JSON.stringify(palaceCount))
  A(true, '八宫各8卦、错综互均∈[1,64]')

  // 互卦交叉验证（经典：既济互未济、乾互乾）
  A(huBinary('101010') === '010101' && hexagrams[62].hu === 64, '既济互卦=未济(id64)')
  A(qian.hu === 1, '乾互卦=乾(id1)')

  // ================================================================
  // 五、写出
  // ================================================================
  const out = {
    _meta: {
      name: '周易六十四卦全集（卦爻辞 + 彖象 + 结构字段）',
      encoding: '二进制 下→上 / 阳=1 / 下卦在前（与 app/src/lib/divination.js TRIGRAMS 及 64-hexagrams.json 对齐）',
      source: [
        '底本结构：/64-hexagrams.json（id/name/symbol/composition/binary/originalText/meaning）',
        '卦辞/爻辞/用辞：hanzhaodeng/chinese-ancient-text《周易.json》（GitHub 公版古籍）',
        '彖辞/大象辞：hanzhaodeng/chinese-ancient-text《易传.json》（彖传/象传）',
        '交叉校验：john-walks-slow/open-iching（iching/tuan/xiang JSON）',
        '分歧仲裁：ctext.org《周易》book-of-changes（中国哲学书电子化计划，逐条核校）',
        '结构规则：京房八宫世应（docs/knowledge-base/11-六爻纳甲.md）',
      ],
      sourceIds: ['CTP-ZHOUYI-WUYINGDIAN', 'CTP-JINGSHI-SIBU', 'DATA-HZD-ANCIENT-TEXT', 'DATA-OPEN-ICHING'],
      generatedBy: SCRIPT_NAME,
      generatedAt: new Date().toISOString().slice(0, 10),
      counts: { hexagrams: hexagrams.length, yaoci: 384, yong: 2, tuan: 64, daxiang: 64 },
      structuralFields: 'guagong/shiYao/yingYao/wuxing/cuo/zong/hu/xugua 均程序生成',
      anchorsPassed: assertPass,
      corrections: {
        note: '以下条目为主文本源笔误，经 ctext.org 通行本逐条核校后就地修订',
        yaoci: Object.keys(YAOCI_FIX).map((id) => +id),
        daxiang: Object.keys(DAXIANG_FIX).map((id) => +id),
        tuan: Object.keys(TUAN_FIX).map((id) => +id),
      },
      crossCheckVariants: {
        note: '两简体源规范化后仍有差异者（多为异体字/断句，默认取已核校主源；alt 为 open-iching 源读法，供比对）',
        yaociDiffCount: crossCheck.yaoci.length,
        yaoci: crossCheck.yaoci,
        daxiang: crossCheck.daxiang,
      },
      notes: [
        '爻题九/六 与 binary 逐位阴阳一致（384 爻全部通过自校）。',
        '错=六爻全变；综=整卦颠倒(反转)；互=下卦取2-3-4爻、上卦取3-4-5爻；均按 binary 计算后回查 id。',
        '八纯卦(乾坤坎离震巽艮兑)为各宫本宫卦；世应位依《卜筮正宗》八宫规律。',
        'originalText(卦辞) 保留 64-hexagrams.json 原值（与主文本源断句略有出入，未覆盖）。',
        '异体字未强改：如 噬嗑六五「噬乾肉」(乾=gān,干肉)、姤初六「蹢躅」(=踯躅)、大畜六五「豶豕」(=豮豕) 均从 ctext 通行本。',
      ],
    },
    hexagrams,
  }
  writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n', 'utf8')

  console.log('✔ 写出:', OUT_JSON)
  console.log('✔ 卦数:', hexagrams.length, '| 爻辞:', hexagrams.reduce((s, x) => s + x.yaoci.length, 0), '| 用辞:', hexagrams.filter((x) => x.yong).length)
  console.log('✔ 锚点通过:', assertPass.length, '项')
  console.log('  两源分歧（已透明记录）: 爻辞', crossCheck.yaoci.length, '/ 彖', crossCheck.tuan.length, '/ 大象', crossCheck.daxiang.length)
  assertPass.forEach((a) => console.log('   ✓', a))
}

main().catch((e) => { console.error('构建失败:', e.message); process.exit(1) })
