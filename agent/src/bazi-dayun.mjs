// 八字大运 —— 确定性，禁 LLM 硬算。
//
// bazi.mjs 只排四柱。缺了大运，八字就只剩「你是什么样的人」，
// 说不了「什么时候」——而缘主问的十有八九是后者。
//
// 三步（子平法）：
//   ① 顺逆：年干阴阳 × 性别。阳男阴女顺排，阴男阳女逆排。
//   ② 起运：顺排数到**下一个节**、逆排数到**上一个节**，三日折一年。
//      注意是「节」不是「气」——立春惊蛰清明立夏芒种小暑立秋白露寒露立冬大雪小寒，
//      黄经每 30° 一个，与月柱换柱同源。
//   ③ 排运：自月柱起，按顺逆推十步，每步十年。
//
// 门派分歧（一律标 disputed，不替用户拍板）：
//   · 起运岁数的余数折算（1日=4月、1时辰=5日）各家取舍不同，本引擎给到「几年几月」并标注
//   · 交运日的精确时刻算法不一，只给年龄与虚岁区间

import { GAN, ZHI, fromIndex, ganzhiFromString } from './ganzhi.mjs'
import { solarTermJD, sunLongitude, toJD } from './solar.mjs'

export const ENGINE_VERSION = 'bazi-dayun@0.1.0'

// 十二「节」的黄经度数（每 30°，立春 315° 起）。「气」不参与换柱，故不列。
const JIE_DEGREES = [315, 345, 15, 45, 75, 105, 135, 165, 195, 225, 255, 285]
const JIE_NAMES = ['立春', '惊蛰', '清明', '立夏', '芒种', '小暑',
  '立秋', '白露', '寒露', '立冬', '大雪', '小寒']

const GAN_YANG = new Set(['甲', '丙', '戊', '庚', '壬'])

/** 找出生时刻前后最近的「节」的儒略日。 */
function neighborJie(birthJD, year) {
  const found = []
  for (const y of [year - 1, year, year + 1]) {
    for (let i = 0; i < JIE_DEGREES.length; i++) {
      // 用黄经反查大致月份，再交给 solarTermJD 迭代收敛
      const guessM = ((i + 1) % 12) + 1
      const jd = solarTermJD(JIE_DEGREES[i], y, guessM, 6)
      found.push({ jd, name: JIE_NAMES[i], deg: JIE_DEGREES[i] })
    }
  }
  found.sort((a, b) => a.jd - b.jd)
  const prev = [...found].reverse().find((t) => t.jd <= birthJD) ?? null
  const next = found.find((t) => t.jd > birthJD) ?? null
  return { prev, next }
}

/**
 * 起运与十步大运。
 * @param opts {year,month,day,hour,minute,gender,yearGan,monthGanzhi,steps}
 *   yearGan / monthGanzhi 来自 bazi.computeBazi 的产物（须传，避免这里重算四柱而与它漂移）
 *   gender: '男' | '女'
 */
export function computeDayun(opts = {}) {
  const {
    year, month, day, hour = 12, minute = 0,
    gender = null, yearGan, monthGanzhi, steps = 10,
  } = opts
  if (!yearGan || !monthGanzhi) {
    throw new Error('computeDayun 需 yearGan 与 monthGanzhi（取自 computeBazi，避免两处各算一遍四柱）')
  }
  // **缺性别不排大运。**
  //
  // 顺逆由「阳男阴女顺、阴男阳女逆」定，性别一缺，整条时间轴的方向就是未知的。
  // 从前这里默认 '男'：女命缺性别时大运整个反向，而四柱、十神、旺衰全都对得上，
  // 盘面自洽、毫无征兆——每一句「什么时候转运」都是错的，且没人看得出来。
  //
  // 与断法层「未提供月建，旺衰与月破一律不推」同一条纪律：宁可不说，不可猜。
  // 不 throw：四柱与十神照给，只是大运这一段如实标 unavailable。
  if (gender !== '男' && gender !== '女') {
    return {
      engineVersion: ENGINE_VERSION,
      direction: null,
      directionReason: null,
      startAt: null,
      dayun: [],
      unavailable: '大运顺逆依「阳男阴女顺、阴男阳女逆」而定，未知男女则方向无从判起。请缘主补一句男女，再排大运。',
      disputed: [],
    }
  }

  const birthJD = toJD(year, month, day, hour + minute / 60 - 8) // 中国标准时 → UT
  const yangYear = GAN_YANG.has(yearGan)
  const male = gender !== '女'
  // ① 阳男阴女顺，阴男阳女逆
  const forward = (yangYear && male) || (!yangYear && !male)

  // ② 起运：顺数到下一节，逆数到上一节；三日折一年
  const { prev, next } = neighborJie(birthJD, year)
  const target = forward ? next : prev
  if (!target) throw new Error('未能定位相邻节气，无法起运')
  const days = Math.abs(target.jd - birthJD)
  const totalMonths = Math.round(days * 4) // 3日=1年 → 1日=4个月
  const startYear = Math.floor(totalMonths / 12)
  const startMonth = totalMonths % 12

  // ③ 排运：自月柱起顺/逆推
  const mz = ganzhiFromString(monthGanzhi)
  const mIdx = GAN.indexOf(mz.gan) + ZHI.indexOf(mz.zhi) * 10 // 仅用于校验
  let idx = jiaziIndexOf(monthGanzhi)
  const list = []
  for (let i = 1; i <= steps; i++) {
    idx = (idx + (forward ? i : -i) - (forward ? i - 1 : -(i - 1)) + 60) % 60
    const gz = fromIndex(idx)
    const from = startYear + (i - 1) * 10
    list.push({
      step: i,
      ganzhi: gz.ganzhi,
      gan: gz.gan,
      zhi: gz.zhi,
      startAge: from,
      endAge: from + 10,
      // 虚岁区间：民间说大运多用虚岁，两个都给，免得解读时张冠李戴
      startAgeNominal: from + 1,
      years: [year + from, year + from + 10],
    })
  }

  return {
    engineVersion: ENGINE_VERSION,
    direction: forward ? '顺排' : '逆排',
    directionReason:
      `${yangYear ? '阳' : '阴'}年干「${yearGan}」配${male ? '男' : '女'}命 → ${forward ? '顺' : '逆'}行`,
    startAt: {
      years: startYear,
      months: startMonth,
      text: startMonth ? `${startYear} 岁 ${startMonth} 个月起运` : `${startYear} 岁起运`,
      countedTo: target.name,
      countedDays: Math.round(days * 100) / 100,
    },
    dayun: list,
    disputed: [
      '起运余数折算（1日=4月、1时辰=5日）各家取舍不同，本引擎按 3日=1年 线性折算',
      '交运的精确时刻算法门派不一，只给年龄区间，不报交运日',
    ],
  }
}

/** 六十甲子序号（甲子=0）。 */
function jiaziIndexOf(ganzhi) {
  const { gan, zhi } = ganzhiFromString(ganzhi)
  const g = GAN.indexOf(gan)
  const z = ZHI.indexOf(zhi)
  for (let i = 0; i < 60; i++) {
    if (i % 10 === g && i % 12 === z) return i
  }
  throw new Error(`非法干支：${ganzhi}`)
}

/** 流年：给定年份区间，逐年干支 + 与日主的十神。 */
export function liunian(fromYear, toYear) {
  const out = []
  for (let y = fromYear; y <= toYear; y++) {
    const idx = ((y - 1984) % 60 + 60) % 60
    out.push({ year: y, ...fromIndex(idx) })
  }
  return out
}
