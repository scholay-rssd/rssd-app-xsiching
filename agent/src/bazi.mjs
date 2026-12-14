// 八字排盘（子平法）——确定性，依赖精确历法层（solar.mjs 节气 + 真太阳时）。
// 年柱按立春换年、月柱按节气(太阳黄经)定支+五虎遁、日柱连续干支纪日、时柱真太阳时+五鼠遁。
// 输入按中国标准时(UTC+8)；出生经度用于真太阳时，缺经度按标准经线 120°E（理由见 trueSolarDay）。

import { GAN, ZHI, dayGanZhi } from './ganzhi.mjs'
import { loadBaziRules } from './data.mjs'
import { computeShenSha } from './bazi-shensha.mjs'
import { equationOfTime, monthZhiAtJD, solarTermJD, toJD } from './solar.mjs'

const R = loadBaziRules()
const WUHU = R.wuhuDun.byYearGan // {年干:[{zhi,gan,ganzhi}...]}
const WUSHU = R.wushuDun.byDayGan // {日干:[{zhi,gan,ganzhi}...]}（自子时起，index0=子）
const SHISHEN = R.shiShen.matrix // {日主:{他干:十神}}
const CANGGAN = R.cangGan.byZhi // {支:{stems:[{gan,wuxing,role}...]}}

export const ENGINE_VERSION = 'bazi@0.1.0'
const GAN_WX = { 甲: '木', 乙: '木', 丙: '火', 丁: '火', 戊: '土', 己: '土', 庚: '金', 辛: '金', 壬: '水', 癸: '水' }

const isoDate = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

function addDays(y, m, d, n) {
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + n)
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }
}

/**
 * 出生钟点 → 真太阳时时刻 + 该时刻归到哪一日。**八字与紫微共用这一处**：
 * 从前两边各抄一遍同一个公式，写法差一小步就成了两种口径（紫微那边多一个
 * `hLocal < 23` 的守卫，于是 120°E 钟点 23:30 的晚子时它根本不进日）。
 *
 * 真太阳时是一整条时间轴，不只是一个钟点：偏移 = 经度差(4min/°) + 均时差，
 * 乌鲁木齐 87.6°E 光经度差就是 −129.6 分，钟点 02:00 的真太阳时落在**前一日** 23:5x。
 * 所以归日两处都要按这条轴量：
 *   ① 「≥23:00 归次日」的门槛用真太阳时而不是钟点，才和定时支的尺子是同一把——
 *      否则会出现「按钟点已过 23 点所以换了日，按真太阳时却还是亥时」的半套口径；
 *   ② 「次日」是**真太阳时那一日**的次日，不是钟点那一日的次日。
 * ① 从前就是对的，② 从前把 +1 加在钟点日上——钟点与真太阳时不在同一公历日的时刻
 * 于是整体错一日，而且两个方向都会错：
 *   · 87.6°E、2026-06-10 钟点 02:00：真太阳时 06-09 23:51，晚子时该归 06-10（乙卯），
 *     从前排到 06-11（丙辰），多走一日；
 *   · 120°E、2026-11-03 钟点 23:50：均时差 +16 分，真太阳时已是 11-04 00:06，
 *     早子时归本日 11-04（壬午），从前还留在 11-03（辛巳），少走一日。
 * 2026 全年逐分钟扫 525600 个时刻：120°E 错 2641 个(0.50%)、北京 116.4°E 错 5499(1.05%)、
 * 乌鲁木齐 87.6°E 错 47489(9.04%)——越往西越重，因为经度差比均时差大一个量级。
 *
 * **缺经度按 120°E 算，而不是「不换算」**——这一条是从理论推的，不是图省事。
 * 时辰的定义就是当地视太阳时（古代授时是日晷定午正、漏刻守时，日晷读的就是视太阳时，
 * 见《人民论坛》「协日正时：我国古代的计时制度」）；而北京时间按定义是东经 120°
 * 的**平**太阳时（不是北京本地的时，北京 116°21′E 与它差约 14.5 分钟）。
 * 两者之差只有两项：4(λ−120) 与均时差。缺的只是 λ 一个输入——
 * 均时差只是日期的函数、与地点无关（NAOJ 暦Wiki「太陽時」），没有出生地照样算得出来。
 * 所以缺经度该做的是给 λ 一个说得出口的默认值，而不是把整条换算关掉：
 * 关掉等价于假定 λ = 120 − 均时差/4，一个随日期在 ±4° 之间来回漂的出生地，讲不通。
 * 取 120°E 也不是猜缘主住哪，而是「零信息」的取法——记录下来的钟点本来就以它为基准。
 * 实测（2026 全年逐日均时差 vs 各城市真值偏移的 RMS 残差，单位分钟）：
 * 假定 120°E 对**每一个**城市都比不换算更近——杭州 8.77→0.64、北京 16.81→14.36、
 * 乌鲁木齐 129.81→129.52。均时差年内均值 0.002 分、RMS 8.75 分，均值近零是它只赚不赔的原因。
 *
 * @param opts {year,month,day,hour,minute,longitude=120,lateZiNextDay=true}
 * @returns {{eot, clock, solarDate:{y,m,d}, pillarDate:{y,m,d}, shiftedDay}}
 */
export function trueSolarDay(opts = {}) {
  const { year, month, day, hour = 12, minute = 0, longitude = 120, lateZiNextDay = true } = opts
  const hLocal = hour + minute / 60
  const eot = equationOfTime(toJD(year, month, day, hLocal - 8))
  const offMin = 4 * (longitude - 120) + eot
  // 时/分分开乘毫秒，不走 hLocal*60——(7+20/60)*60 是 439.99999999999994，
  // 落到 Date 上就成了 07:19:59.999，整点出生的人会被推到前一个时辰去。
  const at = new Date(Date.UTC(year, month - 1, day)
    + hour * 3600000 + minute * 60000 + Math.round(offMin * 60000))
  // 钟点与日期从同一个时刻取，两者不会因为各算一遍而在边界上错开半分钟
  const clock = at.getUTCHours() + at.getUTCMinutes() / 60 + at.getUTCSeconds() / 3600
  const solarDate = { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() }
  const pillarDate = lateZiNextDay && clock >= 23
    ? addDays(solarDate.y, solarDate.m, solarDate.d, 1)
    : { ...solarDate }
  return {
    eot, clock, solarDate, pillarDate,
    shiftedDay: pillarDate.y !== year || pillarDate.m !== month || pillarDate.d !== day,
  }
}

/**
 * 「缘主报没报出生地」这个判定只能有一处——八字、紫微、生辰换算三条路都调它。
 * 从前各判各的：computeBazi 用 Number.isFinite（数字串 "116.4" 当没报），
 * birth-convert 用 Number()（空串 "" 变成 0，被当成本初子午线的真经度）。
 * 同一个入参走 /bazi 与走 /calendar/birth 会排出两张盘，正是仓库反复吃亏的那一类。
 * 判定口径：数字或能整体转成有限数的非空串算「报了」；null/undefined/空串/NaN 算「没报」。
 * 「没报」不是不换算，而是按标准经线 120°E 估（理由见 trueSolarDay）。
 * @returns {{longitude:number, longitudeProvided:boolean}}
 */
export function resolveLongitude(raw) {
  if (raw === null || raw === undefined) return { longitude: 120, longitudeProvided: false }
  if (typeof raw === 'string' && raw.trim() === '') return { longitude: 120, longitudeProvided: false }
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n)) return { longitude: 120, longitudeProvided: false }
  return { longitude: n, longitudeProvided: true }
}

/**
 * @param opts {year,month,day,hour=12,minute=0,longitude?,lateZiNextDay=true}
 *   year/month/day/hour/minute = 出生公历+中国标准时；longitude = 出生地东经（真太阳时）。
 *   longitude 不给按 120°E（理由见 trueSolarDay），并在盘上标 longitudeProvided=false。
 */
export function computeBazi(opts = {}) {
  const { year, month, day, hour = 12, minute = 0, lateZiNextDay = true } = opts
  // 「缘主报了 120°E（湖州、杭州一线）」与「缘主没报出生地」结果一样但不是一回事，
  // 盘上要分得开——从前只有 defaultMeridian 一个字段，两种情形都是 true，
  // 于是「这张盘的时辰是估的」这句话没地方说。
  const { longitude, longitudeProvided } = resolveLongitude(opts.longitude)
  const hLocal = hour + minute / 60
  const birthJD = toJD(year, month, day, hLocal - 8) // → UT

  const ts = trueSolarDay({ year, month, day, hour, minute, longitude, lateZiNextDay })
  const eot = ts.eot
  const tsClock = ts.clock

  // 年柱：立春换年。**交节那一瞬即入新年**，所以是 >= 不是 >。
  // 下面的月支由 monthZhiAtJD 判，走的也是 sunLongitude，而 lichun 是同一个函数的 315° 根，
  // 两者因此必定同一瞬间翻——不会排出「乙巳年寅月」这种年月错位的盘。
  // 逐分钟扫 2026-02-04 验过：年柱与月支都翻在 04:03，紫金山真值 04:02。
  const lichun = solarTermJD(315, year, 2, 4)
  const pillarYear = birthJD >= lichun ? year : year - 1
  const yIdx = ((pillarYear - 1984) % 60 + 60) % 60
  const yearGan = GAN[yIdx % 10]
  const yearZhi = ZHI[yIdx % 12]

  // 月柱：太阳黄经定月支（立春 315° 起寅，每 30° 一支）+ 五虎遁。
  // 喂进去的是**出生那一瞬**——子平的月令附着在时刻上，节前生属旧月、节后生属新月，
  // 精确到分。这不是从简省来的：起大运要「顺行数至未来节」再按三日一岁折算，
  // 一日折四月、一时辰折十日（《三命通会·卷二·论大运》「一日之终，昼夜周而有十二时；
  // 总十年之运气，凡三日有三十六时」），节气若只精确到日，这套折算根本落不了地。
  // 原文 https://www.quanxue.cn/qt_mingxiang/sanmingth/sanmingth14.html
  // 黄历那一侧（huangli.mjs monthZhiOf）喂的是本日终点，交节当日整日归新月——
  // 两处取样时刻不同是按各自的理论定的，不是有一处忘了改，来龙去脉写在 monthZhiOf。
  const monthZhi = monthZhiAtJD(birthJD)
  const mEntry = WUHU[yearGan].find((e) => e.zhi === monthZhi)

  // 时辰归日：见 trueSolarDay——门槛与「次日」都在真太阳时那条轴上量。
  // 顺带记一笔口径差：黄历那一侧（huangli.mjs）恒按公历自然日 00:00 换日，
  // 两处并排给缘主看时会对不上，这是选派不是错，窗口见 ganzhi.mjs 文件头。
  const { y: dY, m: dM, d: dD } = ts.pillarDate
  const dayGZ = dayGanZhi(dY, dM, dD)

  // 时柱：真太阳时定时支 + 五鼠遁（自子时起）
  const hourIdx = Math.floor((tsClock + 1) / 2) % 12
  const hEntry = WUSHU[dayGZ.gan][hourIdx]

  const dayMaster = dayGZ.gan
  const raw = [
    { name: '年柱', gan: yearGan, zhi: yearZhi },
    { name: '月柱', gan: mEntry.gan, zhi: monthZhi },
    { name: '日柱', gan: dayGZ.gan, zhi: dayGZ.zhi },
    { name: '时柱', gan: hEntry.gan, zhi: hEntry.zhi },
  ]
  const wuxing = { 木: 0, 火: 0, 土: 0, 金: 0, 水: 0 }
  const pillars = raw.map((p) => {
    wuxing[GAN_WX[p.gan]]++
    wuxing[CANGGAN[p.zhi].stems[0].wuxing]++ // 地支本气计入
    return {
      name: p.name, ganzhi: p.gan + p.zhi, gan: p.gan, zhi: p.zhi,
      ganWuxing: GAN_WX[p.gan],
      ganShiShen: p.gan === dayMaster ? '日主' : SHISHEN[dayMaster][p.gan],
      cangGan: CANGGAN[p.zhi].stems.map((s) => ({
        gan: s.gan, wuxing: s.wuxing, role: s.role, shiShen: SHISHEN[dayMaster][s.gan],
      })),
    }
  })

  const chart = {
    engineVersion: ENGINE_VERSION,
    method: '八字·四柱（子平）',
    input: { year, month, day, hour, minute, longitude },
    dayMaster,
    // date/pillarDate 摊出来是因为它们从前是隐形的：真太阳时把时刻推过午夜时，
    // 缘主只看到「日柱某某」却无从知道那是哪一天的日柱，错一日也看不出来。
    trueSolar: {
      clockHours: Math.round(tsClock * 100) / 100,
      eotMin: Math.round(eot * 10) / 10,
      longitude, longitudeProvided, defaultMeridian: longitude === 120,
      date: isoDate(ts.solarDate.y, ts.solarDate.m, ts.solarDate.d), // 真太阳时所在公历日
      pillarDate: isoDate(dY, dM, dD), // 归日后、日柱实际取的那一日
      shiftedDay: ts.shiftedDay,
    },
    pillars, // 年月日时
    wuxing,
    notes: '年从立春换、月从节气(太阳黄经)换、时辰按真太阳时。交节时刻与紫金山天文台 2026 年公布的二十四节气逐个核过，最大相差 1 分钟。'
      + '子时归次日（真太阳时 23:00 起算次日）——这一条各家有分歧，本平台取「晚子时进一日」，可由 lateZiNextDay 关掉。'
      + '归日一律在真太阳时那条轴上算：出生地偏西时钟点与真太阳时常常不在同一天（乌鲁木齐差约 129 分钟），'
      + '日柱取 trueSolar.pillarDate 这一日，不是钟点那一日。'
      + '未报出生地时按标准经线 120°E 估（只计均时差、经度差按 0），盘上 trueSolar.longitudeProvided=false；'
      + '补上出生地时辰可能整格改变，紫微斗数走的是同一套换算。',
  }
  // 神煞随盘出（查表，见 bazi-shensha.mjs）。规则表 bazi-rules.json §shenSha 一直是齐的，
  // 缺的只是这一句挂接——在此之前图鉴的神煞册八条只能走研习途径点亮，
  // 「排到自己盘上有天乙贵人」这条最自然的遇见途径一次都不会触发。
  chart.shenSha = computeShenSha(chart)
  return chart
}
