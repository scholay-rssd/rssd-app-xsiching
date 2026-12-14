// 万年历（整月视图）：一次算完一个公历月的日历格数据。
// 每格 = 公历日 + 星期 + 农历月日 + 节气 + 节日 + 建除吉凶，供前端月历直接铺格，
// 免得三十来天各发一次请求。
// 农历走 lunar.mjs 的定气定朔；节气由太阳黄经跨 15° 倍数判定（本地零点比较，落在哪天算哪天）。
import { derived, loadHuangli } from './data.mjs'
import { dayGanZhi } from './ganzhi.mjs'
import { huangliDay } from './huangli.mjs'
import { solarToLunar } from './lunar.mjs'
import { SOLAR_TERMS_BY_LONGITUDE, sunLongitude, toJD } from './solar.mjs'

export const ENGINE_VERSION = 'wannianli@0.1.0'

// 节气名的唯一事实源在 solar.mjs（从前本文件与 huangli.mjs 各写了一份一样的）
const TERMS = SOLAR_TERMS_BY_LONGITUDE

const LUNAR_MONTHS = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊']
const LUNAR_DAYS = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
]

// 节日表从 kb-data 读（原来是这里写死的两张各十条的表）。
// 月历格子只要一个名字，所以取 name；完整来历与习俗在单日视图的 detail 层给。
// 读不到资料文件不炸月历——那格小字空着而已，日历本身照排。
// derived()：懒建**且**换版即失效。names() 造的是**新字符串对象**的映射，
// mergeInPlace 的就地改写够不着——冻在旧数据上就一直是旧节日名。
const festivals = derived(() => {
  try {
    const f = loadHuangli().festival || {}
    // 优先取 short：月历格子只有几个字宽。不走这一步的话，9 月 3 日那格会铺出
    // 「中国人民抗日战争胜利纪念日」十三个字；腊月廿三/廿四同名「小年」
    //（北方/南方各行其一）连着两天也会看着像重复。完整名称与来历在单日视图给。
    const names = (obj) => Object.fromEntries(
      Object.entries(obj || {}).map(([k, v]) => [k, typeof v === 'string' ? v : (v?.short || v?.name)]),
    )
    return { solar: names(f.solar), lunar: names(f.lunar) }
  } catch (e) {
    // **留声。** 这个 catch 返回空表对 derived() 来说是一次「成功的 build」，
    // 会被盖上当前 epoch 的戳——于是某次水合恰好不含 huangli.json 时，
    // 整月节日**静默为空**，月历照排、每格都少一条，界面上一切正常。
    // 这个仓库最反对的就是这类静默降级，所以至少要在日志里留一行。
    console.warn(JSON.stringify({
      level: 'WARN', msg: 'festival_table_unavailable',
      hint: '本次水合取不到 huangli.json 的 festival，本月历节日将为空',
      err: String(e && e.message || e),
    }))
    return { solar: {}, lunar: {} }
  }
})

/** 本地零点（UTC+8）所在时刻的太阳黄经落在第几个 15° 区间 */
function termIndexAtLocalMidnight(y, m, d) {
  return Math.floor(sunLongitude(toJD(y, m, d, -8)) / 15)
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function shiftDate(y, m, d, delta) {
  const dt = new Date(Date.UTC(y, m - 1, d + delta))
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }
}

function lunarText(lunar) {
  // 初一显示月名（正月/腊月…），其余显示日名——这是纸历的老规矩
  if (lunar.day === 1) return `${lunar.isLeap ? '闰' : ''}${LUNAR_MONTHS[lunar.month - 1]}月`
  return LUNAR_DAYS[lunar.day - 1] || `${lunar.day}`
}

/** 除夕：次日是正月初一 */
function isChuxi(y, m, d) {
  const next = shiftDate(y, m, d, 1)
  const nl = solarToLunar(next.y, next.m, next.d)
  return nl.month === 1 && nl.day === 1 && !nl.isLeap
}

/**
 * 一个公历月的日历格。
 * @param opts {year, month}
 */
export function huangliMonth(opts = {}) {
  const year = Number(opts.year)
  const month = Number(opts.month)
  if (!year || !month || month < 1 || month > 12) {
    throw new Error('huangliMonth 需 year 与 1..12 的 month')
  }
  const total = daysInMonth(year, month)
  const days = []

  let prevTermIdx = termIndexAtLocalMidnight(year, month, 1)
  for (let d = 1; d <= total; d += 1) {
    const next = shiftDate(year, month, d, 1)
    const nextTermIdx = termIndexAtLocalMidnight(next.y, next.m, next.d)
    // 黄经在本日内跨过 15° 倍数 → 本日交节
    const jieqi = nextTermIdx !== prevTermIdx ? TERMS[((nextTermIdx % 24) + 24) % 24] : null
    prevTermIdx = nextTermIdx

    const lunar = solarToLunar(year, month, d)
    const gz = dayGanZhi(year, month, d)
    const hl = huangliDay({ year, month, day: d })

    const fest = festivals()
    const festival = fest.solar[`${month}-${d}`]
      || (!lunar.isLeap ? fest.lunar[`${lunar.month}-${lunar.day}`] : undefined)
      || (isChuxi(year, month, d) ? '除夕' : undefined)
      || null

    days.push({
      date: `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      day: d,
      weekday: new Date(Date.UTC(year, month - 1, d)).getUTCDay(),
      dayGanzhi: gz.ganzhi,
      lunarMonth: lunar.month,
      lunarDay: lunar.day,
      lunarLeap: lunar.isLeap,
      // 格子里那行小字：初一写月名，交节写节气，逢节写节日（优先级：节日 > 节气 > 农历）
      lunarText: lunarText(lunar),
      jieqi,
      festival,
      jianChu: hl.jianChu,
      luck: hl.luck,
    })
  }

  return {
    engineVersion: ENGINE_VERSION,
    method: '万年历·月视图',
    year,
    month,
    days,
    note: '农历为定气定朔推算；月建仍依节气近似，与单日黄历口径一致。',
  }
}
