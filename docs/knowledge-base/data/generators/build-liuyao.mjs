// build-liuyao.mjs —— 六爻纳甲装卦全表（64卦）程序化生成
// 依据：京房纳甲 /《卜筮正宗》装卦体例。ESM，无第三方依赖。
// 编码：卦/爻二进制「下→上 / 阳=1 / 下卦(内卦)在前3位」，与
//   app/src/lib/divination.js 的 TRIGRAMS 及 64-hexagrams.json 的 binary 完全对齐。
// 用法：node build-liuyao.mjs  →  产出 ../liuyao.json

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '../../../..') // .../8trigrams
const HEX_JSON = resolve(REPO_ROOT, '64-hexagrams.json')
const OUT_JSON = resolve(__dirname, '..', 'liuyao.json')

// ───────────────────────── 基础常量 ─────────────────────────

// 十天干、十二地支
const GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']

// 地支五行
const ZHI_WUXING = {
  子: '水', 丑: '土', 寅: '木', 卯: '木', 辰: '土', 巳: '火',
  午: '火', 未: '土', 申: '金', 酉: '金', 戌: '土', 亥: '水',
}

// 天干五行（备用/纳音无关，此处保留供参考）
const GAN_WUXING = {
  甲: '木', 乙: '木', 丙: '火', 丁: '火', 戊: '土',
  己: '土', 庚: '金', 辛: '金', 壬: '水', 癸: '水',
}

// 五行生克
const SHENG = { 木: '火', 火: '土', 土: '金', 金: '水', 水: '木' } // A 生 SHENG[A]
const KE = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' } // A 克 KE[A]

/** 以「我(卦宫五行)」为主，判某爻支五行的六亲 */
function sixRelative(meWuxing, lineWuxing) {
  if (meWuxing === lineWuxing) return '兄弟' // 比和
  if (SHENG[lineWuxing] === meWuxing) return '父母' // 生我者为父母
  if (SHENG[meWuxing] === lineWuxing) return '子孙' // 我生者为子孙
  if (KE[lineWuxing] === meWuxing) return '官鬼' // 克我者为官鬼
  if (KE[meWuxing] === lineWuxing) return '妻财' // 我克者为妻财
  throw new Error(`六亲判定失败: ${meWuxing} vs ${lineWuxing}`)
}

// 八卦二进制（下→上），与 TRIGRAMS 对齐
const TRIGRAM_NAME = {
  '111': '乾', '000': '坤', '100': '震', '011': '巽',
  '010': '坎', '101': '离', '001': '艮', '110': '兑',
}
const TRIGRAM_BIN = Object.fromEntries(
  Object.entries(TRIGRAM_NAME).map(([b, n]) => [n, b]),
)

// 八卦纳甲：地支序列（自初爻起，共6位，八纯卦时通体如此排布）
// 内卦取索引 0,1,2；外卦取索引 3,4,5。
const TRIGRAM_ZHI = {
  乾: ['子', '寅', '辰', '午', '申', '戌'],
  坤: ['未', '巳', '卯', '丑', '亥', '酉'],
  震: ['子', '寅', '辰', '午', '申', '戌'],
  坎: ['寅', '辰', '午', '申', '戌', '子'],
  艮: ['辰', '午', '申', '戌', '子', '寅'],
  巽: ['丑', '亥', '酉', '未', '巳', '卯'],
  离: ['卯', '丑', '亥', '酉', '未', '巳'],
  兑: ['巳', '卯', '丑', '亥', '酉', '未'],
}

// 八卦纳干：内卦干(下三爻) / 外卦干(上三爻)。六子卦内外同干，仅乾坤分甲壬、乙癸。
const TRIGRAM_GAN = {
  乾: { inner: '甲', outer: '壬' },
  坤: { inner: '乙', outer: '癸' },
  震: { inner: '庚', outer: '庚' },
  坎: { inner: '戊', outer: '戊' },
  艮: { inner: '丙', outer: '丙' },
  巽: { inner: '辛', outer: '辛' },
  离: { inner: '己', outer: '己' },
  兑: { inner: '丁', outer: '丁' },
}

// 八卦五行（宫五行 = 首卦八纯卦之五行）
const TRIGRAM_WUXING = {
  乾: '金', 兑: '金', 坤: '土', 艮: '土',
  坎: '水', 离: '火', 震: '木', 巽: '木',
}

// ───────────────────────── 京房八宫 ─────────────────────────

// 八宫首卦（八纯卦），及生成次序：乾坎艮震巽离坤兑
const PALACE_ORDER = ['乾', '坎', '艮', '震', '巽', '离', '坤', '兑']

// 一宫8卦：本宫→一世→二世→三世→四世→五世→游魂→归魂
// flipBits：相对本宫纯卦，需翻转的爻位索引(0=初爻…5=上爻)
// world：世爻位(1..6)
const PALACE_PATTERN = [
  { type: '本宫卦', world: 6, flip: [] },
  { type: '一世卦', world: 1, flip: [0] },
  { type: '二世卦', world: 2, flip: [0, 1] },
  { type: '三世卦', world: 3, flip: [0, 1, 2] },
  { type: '四世卦', world: 4, flip: [0, 1, 2, 3] },
  { type: '五世卦', world: 5, flip: [0, 1, 2, 3, 4] },
  { type: '游魂卦', world: 4, flip: [0, 1, 2, 4] },
  { type: '归魂卦', world: 3, flip: [4] },
]

/** 应爻 = 世爻 + 3，在 1..6 内环绕 */
function responseOf(world) {
  return ((world - 1 + 3) % 6) + 1
}

/** 八纯卦 binary（下卦=上卦=该三画卦） */
function pureBinary(trigram) {
  const b = TRIGRAM_BIN[trigram]
  return b + b
}

/** 对 binary 字符串按 flip 索引翻转指定爻 */
function applyFlip(binary, flip) {
  const bits = binary.split('')
  for (const i of flip) bits[i] = bits[i] === '1' ? '0' : '1'
  return bits.join('')
}

/**
 * 对给定 binary 装卦（纳干支、五行、六亲），world/response 由所属宫决定。
 * @param binary 6位下→上二进制
 * @param palaceWuxing 宫五行（我）
 * @param world 世爻位
 */
function dressHexagram(binary, palaceWuxing, world, response) {
  const lowerBin = binary.slice(0, 3)
  const upperBin = binary.slice(3, 6)
  const lower = TRIGRAM_NAME[lowerBin]
  const upper = TRIGRAM_NAME[upperBin]

  const lines = []
  for (let pos = 1; pos <= 6; pos++) {
    const inner = pos <= 3
    const tri = inner ? lower : upper
    const zhiIdx = pos - 1 // 内卦用 0,1,2；外卦用 3,4,5（TRIGRAM_ZHI 已按整卦排布）
    const gan = inner ? TRIGRAM_GAN[tri].inner : TRIGRAM_GAN[tri].outer
    const zhi = TRIGRAM_ZHI[tri][zhiIdx]
    const wuxing = ZHI_WUXING[zhi]
    const relative = sixRelative(palaceWuxing, wuxing)
    lines.push({
      position: pos, // 1=初爻 … 6=上爻
      name: LINE_NAMES[pos - 1],
      gan,
      zhi,
      ganzhi: gan + zhi,
      element: wuxing, // 爻五行（地支五行）
      relative, // 六亲
      isWorld: pos === world,
      isResponse: pos === response,
    })
  }
  return { lower, upper, lines }
}

const LINE_NAMES = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻']

// ───────────────────────── 六神起法表 ─────────────────────────

const LIU_SHEN = ['青龙', '朱雀', '勾陈', '螣蛇', '白虎', '玄武']
// 日干起神：甲乙→青龙, 丙丁→朱雀, 戊→勾陈, 己→螣蛇, 庚辛→白虎, 壬癸→玄武
const SIXSHEN_START = {
  甲: 0, 乙: 0, 丙: 1, 丁: 1, 戊: 2, 己: 3, 庚: 4, 辛: 4, 壬: 5, 癸: 5,
}
function sixShenTable() {
  const table = {}
  for (const g of GAN) {
    const start = SIXSHEN_START[g]
    // 自初爻至上爻依次上排
    const arr = []
    for (let i = 0; i < 6; i++) arr.push(LIU_SHEN[(start + i) % 6])
    table[g] = arr // [初,二,三,四,五,上]
  }
  return table
}

// ───────────────────────── 六十甲子 & 旬空 ─────────────────────────

/** 生成六十甲子 */
function sixtyJiazi() {
  const out = []
  for (let i = 0; i < 60; i++) {
    out.push(GAN[i % 10] + ZHI[i % 12])
  }
  return out
}

/**
 * 旬空(空亡)：以旬首(甲X)为起点，10干配10支，余2支为空亡。
 * 返回每个干支对应的旬首与空亡两支，及六旬汇总。
 */
function xunkongTables() {
  const jiazi = sixtyJiazi()
  const perGanzhi = {}
  const perXun = []
  for (let xun = 0; xun < 6; xun++) {
    const headIdx = xun * 10 // 甲子/甲戌/甲申/甲午/甲辰/甲寅
    const head = jiazi[headIdx]
    // 该旬覆盖的地支：headZhiIndex .. +9
    const headZhi = ZHI.indexOf(head[1])
    const covered = new Set()
    for (let k = 0; k < 10; k++) covered.add((headZhi + k) % 12)
    const empty = ZHI.filter((_, idx) => !covered.has(idx)) // 两支
    perXun.push({ xunHead: head, kong: empty })
    for (let k = 0; k < 10; k++) {
      const gz = jiazi[headIdx + k]
      perGanzhi[gz] = { xunHead: head, kong: empty }
    }
  }
  return { perGanzhi, perXun, jiazi }
}

// ───────────────────────── 主装配 ─────────────────────────

function build() {
  const hexRaw = JSON.parse(readFileSync(HEX_JSON, 'utf8'))
  const byBinary = new Map(hexRaw.hexagrams.map((h) => [h.binary, h]))

  const hexagrams = []
  const seenBin = new Set()

  PALACE_ORDER.forEach((palaceTrigram, palaceIdx) => {
    const pure = pureBinary(palaceTrigram)
    const palaceWuxing = TRIGRAM_WUXING[palaceTrigram]
    PALACE_PATTERN.forEach((pat, seq) => {
      const binary = applyFlip(pure, pat.flip)
      const world = pat.world
      const response = responseOf(world)
      const meta = byBinary.get(binary)
      if (!meta) throw new Error(`找不到卦 binary=${binary}`)
      seenBin.add(binary)
      const dressed = dressHexagram(binary, palaceWuxing, world, response)
      hexagrams.push({
        id: meta.id,
        name: meta.name,
        binary,
        symbol: meta.symbol,
        palace: palaceTrigram + '宫',
        palaceTrigram,
        palaceIndex: palaceIdx + 1, // 1..8
        palaceElement: palaceWuxing, // 卦宫五行(我)
        palaceType: pat.type, // 本宫/一世.../游魂/归魂
        palaceSeq: seq + 1, // 宫内次序 1..8
        worldLine: world, // 世爻位
        responseLine: response, // 应爻位
        lowerTrigram: dressed.lower,
        upperTrigram: dressed.upper,
        lines: dressed.lines, // 初→上
      })
    })
  })

  hexagrams.sort((a, b) => a.id - b.id)

  const sixShen = sixShenTable()
  const { perGanzhi, perXun } = xunkongTables()

  return {
    _meta: {
      name: '六爻纳甲装卦全表（64卦）',
      description:
        '京房纳甲装卦：每卦含卦宫、宫五行、世应爻位、六爻纳干支/五行/六亲，附六神起法表与六十甲子旬空表。',
      encoding: '卦/爻二进制「下→上 / 阳=1 / 下卦(内卦)在前3位」，与 64-hexagrams.json、app/src/lib/divination.js 对齐。',
      keys: 'id + binary 双键，可与 64-hexagrams.json 合并。',
      source: [
        '京房《京氏易传》八宫纳甲体例',
        '《卜筮正宗》(清·王洪绪) 装卦纳甲章',
        '本仓 docs/knowledge-base/99-数据校验报告.md 默认口径',
      ],
      sourceIds: ['CTP-JINGSHI-SIBU', 'SCAN-BUSHI-1889'],
      generatedBy: 'docs/knowledge-base/data/generators/build-liuyao.mjs',
      generatedAt: new Date().toISOString().slice(0, 10),
      anchorsPassed: [], // 运行时填充
      notes: [
        '六亲以「宫五行为我」对各爻地支五行取生克：生我=父母、我生=子孙、克我=官鬼、我克=妻财、比和=兄弟。',
        '世应规律：本宫世上爻(6)、一世(1)、二世(2)、三世(3)、四世(4)、五世(5)、游魂(4)、归魂(3)；应=世+3(1..6环绕)。',
        '八宫首卦五行即宫五行：乾兑金、坤艮土、坎水、离火、震巽木。',
      ],
    },
    palaces: PALACE_ORDER.map((t, i) => ({
      index: i + 1,
      palace: t + '宫',
      trigram: t,
      element: TRIGRAM_WUXING[t],
    })),
    naJiaReference: {
      note: '八卦纳甲：地支自初爻起6位（八纯卦排布，内卦取0-2、外卦取3-5）；干为内卦/外卦天干。',
      trigrams: Object.fromEntries(
        Object.keys(TRIGRAM_ZHI).map((t) => [
          t,
          {
            zhi: TRIGRAM_ZHI[t],
            innerGan: TRIGRAM_GAN[t].inner,
            outerGan: TRIGRAM_GAN[t].outer,
            element: TRIGRAM_WUXING[t],
          },
        ]),
      ),
    },
    sixShen: {
      note: '六神(六兽)按日干起，自初爻向上排；顺序 青龙→朱雀→勾陈→螣蛇→白虎→玄武。数组为[初,二,三,四,五,上]。',
      startRule: {
        甲乙: '青龙', 丙丁: '朱雀', 戊: '勾陈', 己: '螣蛇', 庚辛: '白虎', 壬癸: '玄武',
      },
      byDayGan: sixShen,
    },
    xunKong: {
      note: '旬空(空亡)：以旬首甲X为起，10干配10支，余2支为空亡。perXun为六旬汇总，byGanzhi为每个干支所属旬首及空亡两支。',
      perXun,
      byGanzhi: perGanzhi,
    },
    hexagrams,
  }
}

// ───────────────────────── 锚点自测 ─────────────────────────

function runAsserts(data) {
  const passed = []
  const assert = (cond, label) => {
    if (!cond) throw new Error('ANCHOR FAILED: ' + label)
    passed.push(label)
  }

  const byBin = new Map(data.hexagrams.map((h) => [h.binary, h]))
  const zhiStr = (h) => h.lines.map((l) => l.zhi).join('')

  // 1. 八卦纳甲地支（八纯卦，自初爻起）
  const pureZhi = {
    乾: '111111', 坤: '000000', 震: '100100', 坎: '010010',
    艮: '001001', 巽: '011011', 离: '101101', 兑: '110110',
  }
  const expectZhi = {
    乾: '子寅辰午申戌', 坤: '未巳卯丑亥酉', 震: '子寅辰午申戌', 坎: '寅辰午申戌子',
    艮: '辰午申戌子寅', 巽: '丑亥酉未巳卯', 离: '卯丑亥酉未巳', 兑: '巳卯丑亥酉未',
  }
  for (const [t, bin] of Object.entries(pureZhi)) {
    assert(zhiStr(byBin.get(bin)) === expectZhi[t], `八纯卦纳甲地支-${t}=${expectZhi[t]}`)
  }

  // 2. 八卦纳干（八纯卦初爻内干 + 四爻外干）
  const ganCheck = {
    乾: ['甲', '壬'], 坤: ['乙', '癸'], 震: ['庚', '庚'], 坎: ['戊', '戊'],
    艮: ['丙', '丙'], 巽: ['辛', '辛'], 离: ['己', '己'], 兑: ['丁', '丁'],
  }
  for (const [t, [inner, outer]] of Object.entries(ganCheck)) {
    const h = byBin.get(pureZhi[t])
    assert(h.lines[0].gan === inner && h.lines[3].gan === outer, `八纯卦纳干-${t}=内${inner}外${outer}`)
  }

  // 3. 世应规律：逐宫8卦
  const worldSeq = [6, 1, 2, 3, 4, 5, 4, 3]
  const respSeq = worldSeq.map(responseOf)
  const byPalace = {}
  for (const h of data.hexagrams) {
    ;(byPalace[h.palace] ||= []).push(h)
  }
  for (const [pal, arr] of Object.entries(byPalace)) {
    arr.sort((a, b) => a.palaceSeq - b.palaceSeq)
    assert(arr.length === 8, `${pal}含8卦`)
    for (let i = 0; i < 8; i++) {
      assert(arr[i].worldLine === worldSeq[i], `${pal}-${arr[i].palaceType}-世${worldSeq[i]}`)
      assert(arr[i].responseLine === respSeq[i], `${pal}-${arr[i].palaceType}-应${respSeq[i]}`)
    }
  }

  // 4. 乾为天(id1)六亲（金为我）
  const qian = byBin.get('111111')
  const qianRel = qian.lines.map((l) => l.relative).join(',')
  assert(qianRel === '子孙,妻财,父母,官鬼,兄弟,父母', '乾为天六亲=子孙,妻财,父母,官鬼,兄弟,父母')
  assert(qian.worldLine === 6 && qian.responseLine === 3, '乾为天世6应3')
  assert(qian.palace === '乾宫' && qian.palaceType === '本宫卦', '乾为天=乾宫本宫卦')

  // 5. 天风姤(乾宫一世卦)：doc 11 算例
  const gou = byBin.get('011111') // 下巽 上乾
  assert(gou.name === '姤', '姤 binary=011111')
  assert(gou.palace === '乾宫' && gou.palaceType === '一世卦', '天风姤=乾宫一世卦')
  assert(gou.worldLine === 1 && gou.responseLine === 4, '天风姤世1应4')
  const gouGZ = gou.lines.map((l) => l.ganzhi).join(',')
  assert(gouGZ === '辛丑,辛亥,辛酉,壬午,壬申,壬戌', '天风姤纳甲=辛丑辛亥辛酉壬午壬申壬戌')
  const gouRel = gou.lines.map((l) => l.relative).join(',')
  assert(gouRel === '父母,子孙,兄弟,官鬼,兄弟,父母', '天风姤六亲=父母子孙兄弟官鬼兄弟父母')

  // 6. 乾宫八卦卦名核验（本宫→归魂）
  const qianPalaceNames = byPalace['乾宫']
    .slice().sort((a, b) => a.palaceSeq - b.palaceSeq).map((h) => h.name).join(',')
  assert(qianPalaceNames === '乾,姤,遁,否,观,剥,晋,大有', '乾宫八卦=乾姤遁否观剥晋大有')

  // 7. 覆盖全部64卦、双键唯一
  assert(data.hexagrams.length === 64, '共64卦')
  assert(new Set(data.hexagrams.map((h) => h.binary)).size === 64, '64 binary 唯一')
  assert(new Set(data.hexagrams.map((h) => h.id)).size === 64, '64 id 唯一')

  // 8. 六神起法：甲日青龙起、庚日白虎起
  assert(data.sixShen.byDayGan['甲'].join(',') === '青龙,朱雀,勾陈,螣蛇,白虎,玄武', '甲日六神=青龙起')
  assert(data.sixShen.byDayGan['庚'].join(',') === '白虎,玄武,青龙,朱雀,勾陈,螣蛇', '庚日六神=白虎起')
  assert(data.sixShen.byDayGan['戊'][0] === '勾陈' && data.sixShen.byDayGan['己'][0] === '螣蛇', '戊起勾陈/己起螣蛇')

  // 9. 旬空：甲子旬空戌亥、甲午旬空辰巳
  const kongOf = (gz) => data.xunKong.byGanzhi[gz].kong.join('')
  assert(kongOf('甲子') === '戌亥', '甲子旬空戌亥')
  assert(kongOf('甲午') === '辰巳', '甲午旬空辰巳')
  assert(kongOf('甲寅') === '子丑', '甲寅旬空子丑')
  assert(data.xunKong.perXun.length === 6, '六旬')

  return passed
}

// ───────────────────────── 运行 ─────────────────────────

const data = build()
const passed = runAsserts(data)
data._meta.anchorsPassed = passed
writeFileSync(OUT_JSON, JSON.stringify(data, null, 2) + '\n', 'utf8')

console.log('✔ 锚点全部通过：')
for (const p of passed) console.log('  ✓ ' + p)
console.log(`\n✔ 已写出 ${passed.length} 项断言校验，产物：${OUT_JSON}`)
console.log(`✔ 卦数：${data.hexagrams.length}，六神干数：${Object.keys(data.sixShen.byDayGan).length}，旬数：${data.xunKong.perXun.length}`)
