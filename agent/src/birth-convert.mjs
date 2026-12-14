// 生辰换算：公历日期(+时辰) → 农历文案 + 八字四柱。
// 供档案页预览与公共日用 API；不落库、不算大运断法。
import { computeBazi } from './bazi.mjs'
import { solarToLunar } from './lunar.mjs'

export const ENGINE_VERSION = 'birth-convert@0.1.0'

const LUNAR_MONTHS = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊']
const LUNAR_DAYS = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
]

function lunarLabel(lunar) {
  const month = `${lunar.isLeap ? '闰' : ''}${LUNAR_MONTHS[lunar.month - 1]}月`
  const day = LUNAR_DAYS[lunar.day - 1] || String(lunar.day)
  return `${lunar.year}年${month}${day}`
}

/**
 * @param opts {{ year, month, day, hour?: number, minute?: number, longitude?: number }}
 */
export function birthConvert(opts = {}) {
  const year = Number(opts.year)
  const month = Number(opts.month)
  const day = Number(opts.day)
  if (!year || !month || !day) throw new Error('birthConvert 需 year/month/day')

  const hour = opts.hour == null ? 12 : Number(opts.hour)
  const minute = opts.minute == null ? 0 : Number(opts.minute)
  // 经度原样透传，这里既不补 120 也不自己 Number()：补默认值会让「时辰是估的」再也分辨不出来；
  // 自己转数又会跟 computeBazi 判成两套（"" 在这里变 0、在那边算没报），
  // 判定统一在 bazi.mjs resolveLongitude 一处。
  const lunar = solarToLunar(year, month, day)
  const bazi = computeBazi({ year, month, day, hour, minute, longitude: opts.longitude })
  const pillars = bazi.pillars.map((p) => ({ name: p.name, ganzhi: p.ganzhi }))

  return {
    engineVersion: ENGINE_VERSION,
    method: '生辰·公历转农历与四柱',
    solar: {
      year,
      month,
      day,
      hour,
      minute,
      text: `${year}年${month}月${day}日 ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    },
    lunar: {
      year: lunar.year,
      month: lunar.month,
      day: lunar.day,
      isLeap: lunar.isLeap,
      text: lunarLabel(lunar),
    },
    // 日柱直接取四柱里的那一根，不另算一遍。
    // 从前这里是 dayGanZhi(year, month, day)——按钟点自然日，而 pillars[2] 走真太阳时归日，
    // 于是同一份返回里两个日柱能各说各话：120°E 23:30 生的人顶层写乙卯、四柱里是丙辰；
    // dayMaster 又是从四柱来的（丙），跟顶层的乙卯天干对不上——日主按定义就是日柱天干，
    // 这不是口径分歧，是自相矛盾。档案页预览和公共日用 API 都在读这个字段。
    dayGanzhi: bazi.pillars[2].ganzhi,
    dayMaster: bazi.dayMaster,
    pillars,
    pillarsText: pillars.map((p) => p.ganzhi).join(' '),
  }
}
