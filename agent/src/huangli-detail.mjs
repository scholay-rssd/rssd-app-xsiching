// 黄历的「丰富层」：干支三柱、生肖纳音、农历、节气详情、节日、值神、二十八宿、
// 彭祖百忌、冲煞。
//
// 为什么单开一个文件而不是塞进 huangli.mjs：
// huangli.mjs 是**建除核心**，被 wannianli 月视图逐日调用（一个月三十次），
// 它必须保持轻。丰富层只在单日视图上算一次，两者生命周期不同。
//
// 口径纪律：凡是别处已经算过的，一律复用，绝不在这里再写一遍——
// 年柱/月柱的立春换年与五虎遁在 bazi-rules.json，农历在 lunar.mjs，
// 交节时刻在 solar.mjs。这个仓库反复吃过「同一件事算两遍、口径还不同」的亏。
import { loadBaziRules, loadGanzhi, loadHuangli } from './data.mjs'
import { GAN, ZHI, dayGanZhi, fromIndex } from './ganzhi.mjs'
import { solarToLunar } from './lunar.mjs'
import { jdAtDayEndCST, jdToDate, solarTermJD } from './solar.mjs'

const ANIMALS = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪']
const LUNAR_MONTHS = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊']
const LUNAR_DAYS = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
]
// 十二时辰。子时跨日，排在首位与五鼠遁的 index0 对齐。
//
// 子时那一格写「前日23:00」不是啰嗦，是这张表唯一说得清自己的写法。
// 本表的子时干支 = 五鼠遁(**本日**日干)[子]，而全平台（bazi.mjs / ziwei.mjs
// 默认 lateZiNextDay=true）走的是子时换日：一日自 23:00 起算，
// 所以「本日的子时」实际覆盖的是前日 23:00 到本日 00:59。
// 从前只写「23:00–00:59」，缘主会读成本日 23:00——而本日 23:00 出生的人，
// 八字排出来的是**次日**的日柱与时柱。实测 2026-08-05 这一格是戊子：
// 8/4 23:30 与 8/5 00:30 排盘都得辛亥日戊子时，8/5 23:30 排的却是壬子日庚子时。
// 改了标注之后，本表十二格恰好首尾相接盖满二十四小时（前日23:00 → 本日22:59）。
const SHICHEN = [
  ['子', '前日23:00', '00:59'], ['丑', '01:00', '02:59'], ['寅', '03:00', '04:59'],
  ['卯', '05:00', '06:59'], ['辰', '07:00', '08:59'], ['巳', '09:00', '10:59'],
  ['午', '11:00', '12:59'], ['未', '13:00', '14:59'], ['申', '15:00', '16:59'],
  ['酉', '17:00', '18:59'], ['戌', '19:00', '20:59'], ['亥', '21:00', '22:59'],
]

const pad = (n) => String(n).padStart(2, '0')
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`

function shiftDay(y, m, d, delta) {
  const t = new Date(Date.UTC(y, m - 1, d + delta))
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

/** "2月3日—5日" → {month, day}。数据表给的公历近似日期，用作求根初值。 */
function parseApprox(text) {
  const hit = /^(\d+)月(\d+)日/.exec(String(text || ''))
  return hit ? { month: Number(hit[1]), day: Number(hit[2]) } : null
}

/** 交节时刻 → 北京时。
 *
 * 两处都容易错，都踩过：
 * ① solarTermJD 是**求根**，初值决定收敛到哪一次交节。求根器已从二分改成牛顿法，
 *    容差从「必须落在真交节 ±8 日内」放宽到近半年（实测初值偏 182 日仍落回同一次，
 *    偏 190 日就跳去下一年那次）。半年这道坎还在，所以初值照旧取数据表那一栏
 *    公历近似日期（gregorianApprox）——随手传「今天」，跨季度时仍会收敛到另一次交节。
 * ② solarTermJD 返回的是 UT，北京时要 +8。不换算就把交节整整写早八小时。
 */
function termMomentAt(term, guessYear) {
  const approx = parseApprox(term.gregorianApprox)
  if (!approx) return null
  const at = jdToDate(solarTermJD(term.sunLongitude, guessYear, approx.month, approx.day))
  const local = new Date(Date.UTC(at.y, at.m - 1, at.d, 0, 0, 0) + (at.hour + 8) * 3600 * 1000)
  return {
    date: iso(local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate()),
    time: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`,
    _ms: local.getTime(),
  }
}

/** 某节气**相对参考日**的那一次交节。which='last' 取最近一次已过的，'next' 取下一次。
 *
 * 要跨年找：今天是 1 月 10 日时，「当前节气」小寒交节在本年 1 月 5 日，
 * 而「下一个」立春在本年 2 月；但今天若是 12 月 25 日，下一个小寒就在**次年**。
 * 只在本年找，跨年那几天必然算错。
 */
function termMomentNear(term, refY, refM, refD, which) {
  // 基准取**当日终点**而不是零点：交节多半发生在白天，用零点比的话，
  // 交节当天会把「本次交节」判成去年那一次（实测 2026-02-04 立春 03:55
  // 被判到 2025-02-03）。而 jieqiOf 早已认定今天就是这个节气，两处必须一致。
  const ref = Date.UTC(refY, refM - 1, refD) + 86400000 - 1
  const candidates = [refY - 1, refY, refY + 1]
    .map((yy) => termMomentAt(term, yy))
    .filter(Boolean)
  const past = candidates.filter((c) => c._ms <= ref).sort((a, b) => b._ms - a._ms)
  const future = candidates.filter((c) => c._ms > ref).sort((a, b) => a._ms - b._ms)
  const hit = which === 'next' ? future[0] : past[0]
  return hit ? { date: hit.date, time: hit.time } : null
}

/** 年柱：立春换年（不是元旦也不是正月初一）。
 *
 * 参考时刻必须与 huangli.mjs 的月建取同一个——**本日终点（次日本地零点）**。
 * 从前这里取本地正午，而月建 monthZhiOf 取本日终点，两者在立春当天会打架：
 * 立春若落在正午之后（1950–2060 的 111 个立春里有 55 个如此），
 * 月建已翻成寅、年柱却还停在去年，五虎遁一查就得出「去年 + 正月」——
 * 干支本身合法，但那是整整十二个月前的那个正月，缘主看到的是错了一年的年月柱。
 * 实测 2021-02-03（立春 22:57）本仓库出「庚子 戊寅 壬午」，
 * 权威万年历是「辛丑 庚寅 壬午」：日柱对，年月两柱各差一年。
 * 交节日整日归新年，与月建同源，也正是印本黄历的做法。
 */
export function yearPillar(y, m, d) {
  const lichun = solarTermJD(315, y, 2, 4)
  const pillarYear = jdAtDayEndCST(y, m, d) >= lichun ? y : y - 1 // 「本日终点」只此一处算，见 solar.mjs
  return { ...fromIndex(((pillarYear - 1984) % 60 + 60) % 60), pillarYear }
}

/** 月柱：月支由节气定（调用方传入），月干走五虎遁（年干 → 正月起何干）。 */
export function monthPillar(yearGan, monthZhi) {
  const row = loadBaziRules().wuhuDun.byYearGan[yearGan] || []
  const hit = row.find((e) => e.zhi === monthZhi)
  return hit ? { gan: hit.gan, zhi: monthZhi, ganzhi: hit.gan + monthZhi } : null
}

/** 十二时辰各自的干支：五鼠遁（日干 → 子时起何干）。 */
export function shichenTable(dayGan) {
  const row = loadBaziRules().wushuDun.byDayGan[dayGan] || []
  return SHICHEN.map(([zhi, from, to], i) => ({
    name: `${zhi}时`,
    zhi,
    range: `${from}–${to}`,
    ganzhi: row[i] ? row[i].ganzhi : null,
  }))
}

/** 纳音：六十甲子各有其纳音五行，直接查 ganzhi.json，不另建表。 */
export function nayinOf(ganzhi) {
  const hit = (loadGanzhi().jiazi || []).find((e) => e.ganzhi === ganzhi)
  return hit ? { name: hit.nayin, wuxing: hit.nayinWuxing } : null
}

/** 冲煞：冲为对宫（相隔六位），煞方按三合口诀（申子辰煞南、巳酉丑煞东…）。 */
export function chongshaOf(dayZhi) {
  const table = loadHuangli().chongsha || []
  const hit = table.find((e) => e.dayZhi === dayZhi)
  if (hit) return hit
  // 数据表缺这一行时按规则现算——规则本身是确定的，不该因为表没写全就整块缺失
  const i = ZHI.indexOf(dayZhi)
  if (i < 0) return null
  const c = (i + 6) % 12
  const SHA = { 申: '南', 子: '南', 辰: '南', 巳: '东', 酉: '东', 丑: '东',
                寅: '北', 午: '北', 戌: '北', 亥: '西', 卯: '西', 未: '西' }
  return { dayZhi, chongZhi: ZHI[c], chongAnimal: ANIMALS[c], shaDirection: SHA[dayZhi] }
}

/** 彭祖百忌：日柱的天干一条、地支一条（表是 22 条的平表，按 type 分辨）。 */
export function pengzuOf(dayGan, dayZhi) {
  const rows = loadHuangli().pengzu || []
  const g = rows.find((e) => e.type === 'gan' && e.key === dayGan)
  const z = rows.find((e) => e.type === 'zhi' && e.key === dayZhi)
  return [g, z].filter(Boolean)
}

/** 黄道黑道十二值神：由月支起例、日支落位。起例表在数据里，规则不写死在代码。 */
export function zhishenOf(monthZhi, dayZhi) {
  const block = loadHuangli().shen?.huangdaoHeidao
  if (!block) return null
  const order = block.order || []
  const start = block.startByMonthZhi?.[monthZhi]
  if (!order.length || start === undefined) return null
  const offset = ((ZHI.indexOf(dayZhi) - ZHI.indexOf(start)) % 12 + 12) % 12
  const name = order[offset]
  return (block.stars || []).find((s) => s.name === name) || { name }
}

/** 二十八宿值日：以基准日为锚，按 28 日周期轮转。 */
export function xiuOf(y, m, d) {
  const block = loadHuangli().shen?.ershibaXiu
  if (!block?.xiu?.length) return null
  const anchor = block.anchor
  if (!anchor?.date || anchor.index === undefined) return null
  const [ay, am, ad] = anchor.date.split('-').map(Number)
  const days = Math.round(
    (Date.UTC(y, m - 1, d) - Date.UTC(ay, am - 1, ad)) / 86400000,
  )
  // anchor.index 已是 0 基（order[13] = 壁，与锚点日 2026-08-05 对应），不要再减一
  const idx = ((anchor.index + days) % 28 + 28) % 28
  const name = (block.order || [])[idx]
  return block.xiu.find((x) => x.name === name) || block.xiu[idx] || null
}

/** 这一天的节日（可能不止一个：公历、农历、节令能同日）。 */
export function festivalsOf(y, m, d, lunar, jieqi) {
  const f = loadHuangli().festival || {}
  const out = []
  const push = (entry, source) => { if (entry) out.push({ ...entry, source }) }
  push(f.solar?.[`${m}-${d}`], 'solar')
  if (!lunar.isLeap) push(f.lunar?.[`${lunar.month}-${lunar.day}`], 'lunar')
  if (jieqi?.isTermDay) push(f.termFestival?.[jieqi.term], 'term')
  // 除夕靠「次日是正月初一」判定，不是固定日期，所以在这里算而不是查表
  const next = shiftDay(y, m, d, 1)
  const nl = solarToLunar(next.y, next.m, next.d)
  if (nl.month === 1 && nl.day === 1 && !nl.isLeap) {
    push(f.lunar?.chuxi || { name: '除夕', type: '传统节日' }, 'rule')
  }
  return out
}

/** 这一天在法定假期安排里是什么身份：放假、调休上班，还是平常日子。
 *
 * 分两层查，别混：《放假办法》定的是长期规矩（哪些节、放几天），
 * 逐年通知定的才是「今年具体哪天放、哪天补班」。所以只认**当年**那一份，
 * 查不到就如实说没有——拿别年的顶上，会让缘主按去年的日子安排事情。
 */
export function statutoryOf(y, m, d) {
  const block = loadHuangli().statutoryHoliday
  const plan = block?.arrangements?.[String(y)]
  if (!plan) {
    return { known: false, note: `尚未录入 ${y} 年的放假安排（逐年发布，一般在前一年十一月前后）` }
  }
  const today = iso(y, m, d)
  for (const h of plan.holidays || []) {
    if (today >= h.from && today <= h.to) {
      return { known: true, kind: 'holiday', name: h.name, from: h.from, to: h.to, days: h.days,
               docNumber: plan.docNumber }
    }
    if ((h.workdays || []).includes(today)) {
      return { known: true, kind: 'workday', name: h.name, note: `因${h.name}调休，本日照常上班`,
               docNumber: plan.docNumber }
    }
  }
  return { known: true, kind: 'normal', docNumber: plan.docNumber }
}

/** 农历文案：初一写月名（正月/腊月…），其余写日名——纸历的老规矩。 */
export function lunarInfo(y, m, d) {
  const l = solarToLunar(y, m, d)
  const monthName = `${l.isLeap ? '闰' : ''}${LUNAR_MONTHS[l.month - 1]}月`
  const dayName = LUNAR_DAYS[l.day - 1] || String(l.day)
  return { ...l, monthName, dayName, text: l.day === 1 ? monthName : dayName, full: `${monthName}${dayName}` }
}

/** 节气详情：当前节气的资料 + 下一个及其交节时刻。 */
export function jieqiInfoOf(y, m, d, term, isTermDay) {
  const terms = loadHuangli().jieqi?.terms || []
  if (!term) return { current: null, isTermDay: Boolean(isTermDay) }
  const cur = terms.find((t) => t.name === term) || null
  if (!cur) return { current: term, isTermDay }
  const byLon = [...terms].sort((a, b) => a.sunLongitude - b.sunLongitude)
  const at = byLon.findIndex((t) => t.name === term)
  const nextTerm = byLon[(at + 1) % byLon.length]
  const prevTerm = byLon[(at - 1 + byLon.length) % byLon.length]
  return {
    current: term,
    isTermDay,
    ...cur,
    currentAt: termMomentNear(cur, y, m, d, 'last'),
    next: { name: nextTerm.name, ...(termMomentNear(nextTerm, y, m, d, 'next') || {}) },
    prev: { name: prevTerm.name, ...(termMomentNear(prevTerm, y, m, d, 'last') || {}) },
  }
}

/**
 * 单日黄历的丰富层。huangliDay 拿它拼在建除核心之外。
 * @param base {y,m,d,dayGanzhi,monthZhi,jieqi,isTermDay}
 */
export function detailOf({ y, m, d, monthZhi, term, isTermDay }) {
  const day = dayGanZhi(y, m, d)
  const yp = yearPillar(y, m, d)
  const mp = monthPillar(yp.gan, monthZhi)
  const lunar = lunarInfo(y, m, d)
  const jieqi = jieqiInfoOf(y, m, d, term, isTermDay)
  return {
    ganzhi: {
      year: yp.ganzhi,
      month: mp?.ganzhi || null,
      day: day.ganzhi,
      shichen: shichenTable(day.gan),
    },
    shengxiao: ANIMALS[ZHI.indexOf(yp.zhi)] || null,
    nayin: { year: nayinOf(yp.ganzhi), day: nayinOf(day.ganzhi) },
    lunar,
    jieqiInfo: jieqi,
    festivals: festivalsOf(y, m, d, lunar, { term, isTermDay }),
    statutory: statutoryOf(y, m, d),
    zhishen: zhishenOf(monthZhi, day.zhi),
    xiu: xiuOf(y, m, d),
    pengzu: pengzuOf(day.gan, day.zhi),
    chongsha: chongshaOf(day.zhi),
  }
}

export { ANIMALS, LUNAR_DAYS, LUNAR_MONTHS, SHICHEN }
