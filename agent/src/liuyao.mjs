// 六爻纳甲装卦引擎（金钱卦）——确定性，禁 LLM 硬算。
// 起卦：三枚铜钱 × 六爻，熵源为服务端 CSPRNG（红线①：不接受外部注入爻值 → 防「挑卦」）。
// 装卦：查 liuyao.json（已独立校验的 64 卦纳甲/六亲/世应）+ 叠加日柱决定的六神/旬空 + 动爻→变卦。
// 判爻规则（本文件即金标，前端不再自算）：三阳=老阳(动)、三阴=老阴(动)、二阳一阴=少阳、一阳二阴=少阴。

import { randomInt } from 'node:crypto'
import { dayGanZhi, ganzhiFromString } from './ganzhi.mjs'
import { derived, loadLiuyao } from './data.mjs'
import { jdAtDayEndCST, monthZhiAtJD } from './solar.mjs'

const LY = loadLiuyao()
// 派生快照走 derived()：它是一次**复制**，mergeInPlace 的就地改写够不着，
// 事实源换版后必须重建，否则会排出「名按新表、象按旧表」的盘（见 data.mjs）。
const byBinary = derived(() => new Map(LY.hexagrams.map((h) => [h.binary, h])))

export const ENGINE_VERSION = 'liuyao@0.1.0'

/** 三枚铜钱(每枚 0/1) → 一爻 {coins,value,moving,tag} */
export function classifyLine(coins) {
  const ones = coins.reduce((a, b) => a + b, 0)
  if (ones === 3) return { coins, value: 1, moving: true, tag: '老阳' } // 阳动 → 变阴
  if (ones === 0) return { coins, value: 0, moving: true, tag: '老阴' } // 阴动 → 变阳
  if (ones === 2) return { coins, value: 1, moving: false, tag: '少阳' }
  return { coins, value: 0, moving: false, tag: '少阴' }
}

/**
 * 服务端起卦：投六爻（初→上）。熵源默认为 node:crypto（CSPRNG）。
 * @param {() => 0|1} [rng] 仅供测试注入确定性序列；生产用默认 CSPRNG。
 */
export function castLines(rng) {
  const flip = rng || (() => randomInt(0, 2))
  const lines = []
  for (let i = 0; i < 6; i++) {
    const coins = [flip(), flip(), flip()]
    lines.push({ index: i + 1, ...classifyLine(coins) })
  }
  return lines
}

function resolveDay(opts) {
  if (opts.dayGanzhi) return ganzhiFromString(opts.dayGanzhi)
  if (opts.date instanceof Date) return dayGanZhi(opts.date.getFullYear(), opts.date.getMonth() + 1, opts.date.getDate())
  if (opts.year && opts.month && opts.day) return dayGanZhi(opts.year, opts.month, opts.day)
  throw new Error('buildChart 需 opts.date | {year,month,day} | dayGanzhi')
}

/** 起卦当日的月建（节气分月，取本日终点＝历书口径「交节当日整日归新月」）。
 *
 * 断法层的旺相休囚死与月破**全靠月建**，缺了就整段不推。而月建从前不在盘里：
 * analyze 只能收模型在 analyze_liuyao 里手填的 month_zhi，工具描述还写着「不知道就别填」——
 * 于是六爻最要紧的两层长期看模型心情。月建是日期算得出来的，本来就不该问模型要。
 *
 * 只认得出日期时才给：`dayGanzhi` 单独传进来的（回放旧盘）推不出月建，那种情况留空。
 *
 * 取哪一瞬的黄经：**本日终点**，即交节当日整日归新月（考据见 huangli.mjs monthZhiOf）。
 * 六爻按理该和八字一样以起卦那一瞬为界，但本函数拿到的只有「哪一天」——
 * 上游 engine.ts 传的是 `new Date(b.date)`，时刻部分这里本来就取不到；
 * 输入只到日，就按「日」这一粒度的传统口径来读，同时和缘主并排看到的黄历对得上。
 * 将来若把起卦时刻透传下来，这里应改喂那一瞬（与 bazi.mjs 同）。
 *
 * 此前这里喂的是 `toJD(y, m, d, 12)`——toJD 的第四参是 **UT** 小时，12 即北京时间 20:00
 * （本意大概是本地正午，忘了减 8 小时时区），三家口径里哪一家都不是：
 * 2026 芒种交在 06-05 23:48，该日月建按此算成巳，而黄历同日印的是午月，两处当场打架。
 */
function resolveMonthZhi(opts) {
  let y, m, d
  if (opts.date instanceof Date) {
    y = opts.date.getFullYear(); m = opts.date.getMonth() + 1; d = opts.date.getDate()
  } else if (opts.year && opts.month && opts.day) {
    y = opts.year; m = opts.month; d = opts.day
  } else if (!opts.dayGanzhi) {
    const now = new Date()
    y = now.getFullYear(); m = now.getMonth() + 1; d = now.getDate()
  } else {
    return null
  }
  return monthZhiAtJD(jdAtDayEndCST(y, m, d))
}

/**
 * 由六爻（初→上）装出完整卦盘。
 * @param lines 长度6，元素含 {value:0|1, moving:boolean, tag}
 * @param opts  {date|{year,month,day}|dayGanzhi, question?}
 */
export function buildChart(lines, opts = {}) {
  if (!Array.isArray(lines) || lines.length !== 6) throw new Error('lines 必须为长度 6（初→上）')

  const day = resolveDay(opts)
  const monthZhi = resolveMonthZhi(opts)
  const baseBinary = lines.map((l) => l.value).join('')
  const hasMoving = lines.some((l) => l.moving)
  const changedBinary = lines.map((l) => (l.moving ? 1 - l.value : l.value)).join('')

  const primary = byBinary().get(baseBinary)
  if (!primary) throw new Error('未知卦（binary 不在 64 卦内）: ' + baseBinary)
  const changed = hasMoving ? byBinary().get(changedBinary) : null

  const liuShen = LY.sixShen.byDayGan[day.gan] // [初..上]
  const kongPair = (LY.xunKong.byGanzhi[day.ganzhi] || {}).kong || []

  const rows = primary.lines.map((pl, i) => {
    const cl = changed ? changed.lines[i] : null
    return {
      position: pl.position, // 1..6（初..上）
      yinYang: lines[i].value ? '阳' : '阴',
      tag: lines[i].tag,
      moving: !!lines[i].moving,
      najia: pl.ganzhi,
      element: pl.element, // 爻五行
      relative: pl.relative, // 六亲
      liuShen: liuShen[i], // 六神
      kong: kongPair.includes(pl.zhi), // 是否旬空
      isWorld: !!pl.isWorld,
      isResponse: !!pl.isResponse,
      changedTo: cl ? { najia: cl.ganzhi, element: cl.element, relative: cl.relative } : null,
    }
  })

  return {
    engineVersion: ENGINE_VERSION,
    method: '金钱卦·六爻纳甲',
    question: opts.question || null,
    day: { ganzhi: day.ganzhi, gan: day.gan, zhi: day.zhi, kong: kongPair },
    // 月建。断法层的旺相休囚死与月破全指着它（见 resolveMonthZhi 的注释）
    month: monthZhi ? { zhi: monthZhi, source: 'engine' } : null,
    baseBinary,
    changedBinary: hasMoving ? changedBinary : null,
    primary: {
      id: primary.id, name: primary.name, binary: primary.binary,
      palace: primary.palace, palaceElement: primary.palaceElement,
      worldLine: primary.worldLine, responseLine: primary.responseLine,
    },
    changed: changed ? { id: changed.id, name: changed.name, binary: changed.binary, palace: changed.palace } : null,
    movingLines: rows.filter((r) => r.moving).map((r) => r.position),
    lines: rows, // 初→上
    verdicts: {
      worldLine: primary.worldLine,
      responseLine: primary.responseLine,
      movingLines: rows.filter((r) => r.moving).map((r) => r.position),
      emptyLines: rows.filter((r) => r.kong).map((r) => r.position), // 空亡爻
    },
  }
}

/** 一步到位：服务端起卦 + 装卦。 */
export function castChart(opts = {}) {
  const lines = castLines(opts.rng)
  return buildChart(lines, opts)
}
