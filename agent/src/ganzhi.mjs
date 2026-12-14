// 干支与「连续干支纪日」（日柱）——历法层里唯一不依赖节气/真太阳时的部分。
// 锚点：2000-01-01（公历）= 戊午日（干支序 54）。
//
// 锚点出处（别再拿「+n 天后仍自洽」当校验——连续序列自己跟自己永远自洽，
// 锚点本身错了也照样自洽，必须拿外部真值钉）：
//   · 通用式（Yuk Tung Liu《Chinese Calendar》sexagenary，ytliu0.github.io）：
//     以正午儒略日 JDn 计，干 = 1+((JDn-1) mod 10)、支 = 1+((JDn+1) mod 12)，1=甲/子。
//     其参考点 2019-01-27（JDn 2458511）= 甲子，示例 1781-03-13 = 壬戌，本模块两条皆合。
//     该式与本模块逐日比对 1800-01-01 → 2100-01-01 共 109573 日，零处不一致。
//   · 万年历实测：1900-01-01 甲戌、1949-10-01 甲子、2000-01-01 戊午、2050-01-01 辛巳，
//     四点相隔一百五十年，全部吻合。
//
// 口径：按公历自然日（00:00 换日）。子时换日（23:00 起算次日）是另一流派，
// 本模块不替调用方选——bazi.mjs / ziwei.mjs 走 trueSolarDay（默认 lateZiNextDay=true），
// 自行把日期定好再来取；黄历一侧（huangli.mjs / huangli-detail.mjs）恒按自然日。
//
// 两处并排给缘主看时必须交代这个差，而差多大**取决于出生经度**，不是固定的一小时——
// 从前这里写「23:00–23:59 八字快一天」，那只在均时差为零的标准经线上才对。
// 真太阳时 = 钟点 + 4分/° 经度差 + 均时差，两者一起把窗口推得很开（2026 全年逐分钟实测）：
//   · 标准经线 120°E：22:44–23:59，八字**快**一天（均时差最大 +16 分，十一月初）
//   · 北京 116.4°E：22:58–23:59，快一天
//   · 抚远 134.3°E：21:47–23:59，快一天
//   · 喀什 75.9°E：00:00–02:10，八字**慢**一天——偏西的地方方向是反的
// 见 huangli-detail.mjs 的 SHICHEN 子时格注释：那张表按 120°E 标注，本身也是近似。

export const GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
export const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']

// Howard Hinnant days_from_civil：(y,m,d) → 距 1970-01-01 的天数（TZ 无关，纯历法）
function daysFromCivil(y, m, d) {
  const yy = y - (m <= 2 ? 1 : 0)
  const era = Math.floor((yy >= 0 ? yy : yy - 399) / 400)
  const yoe = yy - era * 400
  const doy = Math.floor((153 * (m > 2 ? m - 3 : m + 9) + 2) / 5) + d - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

const ANCHOR_DAYS = daysFromCivil(2000, 1, 1) // 该日 = 戊午(54)

/** 干支序号(0..59) → {index,gan,zhi,ganzhi} */
export function fromIndex(i) {
  const idx = ((i % 60) + 60) % 60
  const gan = GAN[idx % 10]
  const zhi = ZHI[idx % 12]
  return { index: idx, gan, zhi, ganzhi: gan + zhi }
}

/** 公历(y,m,d) → 日柱干支序号(0..59) */
export function dayGanzhiIndex(y, m, d) {
  return ((daysFromCivil(y, m, d) - ANCHOR_DAYS + 54) % 60 + 60) % 60
}

/** 公历(y,m,d) → 日柱 {index,gan,zhi,ganzhi} */
export function dayGanZhi(y, m, d) {
  return fromIndex(dayGanzhiIndex(y, m, d))
}

/** '甲子' 字样 → {index,gan,zhi,ganzhi}（校验组合合法，如「甲丑」非法） */
export function ganzhiFromString(s) {
  if (typeof s !== 'string' || s.length !== 2) throw new Error('bad ganzhi: ' + s)
  const gi = GAN.indexOf(s[0])
  const zi = ZHI.indexOf(s[1])
  if (gi < 0 || zi < 0) throw new Error('bad ganzhi chars: ' + s)
  for (let i = 0; i < 60; i++) if (i % 10 === gi && i % 12 === zi) return { index: i, gan: s[0], zhi: s[1], ganzhi: s }
  throw new Error('invalid ganzhi combo (阴阳不配): ' + s)
}
