// 农历转换（阳历→农历，定气定朔）。
// 朔（新月）用 Meeus《Astronomical Algorithms》ch.49 相位公式（直接精确解朔时刻，~分钟级）；
// 中气用 solar.mjs（黄经 30° 倍数）；无中气之月为闰月；含冬至之月为十一月。
import { deltaT, jdToDate, solarTermJD, sunLongitude, toJD } from './solar.mjs'

const RAD = Math.PI / 180

/**
 * 第 k 个朔（自 2000-01-06 起计）的儒略日，**UT**。Meeus ch.49。
 * ch.49 算出来的是力学时(JDE)，而下游 jdToDayNum 直接当 UT 折成北京日期定初一——
 * 少减 ΔT 就有 ~69 秒的系统偏晚，朔正卡在午夜前后时会把初一整整推后一天。
 * 与 solar.mjs 同一口径：对外的 JD 一律是 UT。
 */
export function newMoonJD(k) {
  const T = k / 1236.85
  let jde = 2451550.09766 + 29.530588861 * k
    + 0.00015437 * T * T - 0.000000150 * T * T * T + 0.00000000073 * T ** 4
  const M = 2.5534 + 29.10535670 * k - 0.0000014 * T * T - 0.00000011 * T ** 3
  const Mp = 201.5643 + 385.81693528 * k + 0.0107582 * T * T + 0.00001238 * T ** 3 - 0.000000058 * T ** 4
  const F = 160.7108 + 390.67050284 * k - 0.0016118 * T * T - 0.00000227 * T ** 3 + 0.000000011 * T ** 4
  const Om = 124.7746 - 1.56375588 * k + 0.0020672 * T * T + 0.00000215 * T ** 3
  const E = 1 - 0.002516 * T - 0.0000074 * T * T
  const s = (deg) => Math.sin(deg * RAD)
  const corr =
    -0.40720 * s(Mp) + 0.17241 * E * s(M) + 0.01608 * s(2 * Mp) + 0.01039 * s(2 * F)
    + 0.00739 * E * s(Mp - M) - 0.00514 * E * s(Mp + M) + 0.00208 * E * E * s(2 * M)
    - 0.00111 * s(Mp - 2 * F) - 0.00057 * s(Mp + 2 * F) + 0.00056 * E * s(2 * Mp + M)
    - 0.00042 * s(3 * Mp) + 0.00042 * E * s(M + 2 * F) + 0.00038 * E * s(M - 2 * F)
    - 0.00024 * E * s(2 * Mp - M) - 0.00017 * s(Om) - 0.00007 * s(Mp + 2 * M)
    + 0.00004 * s(2 * Mp - 2 * F) + 0.00004 * s(3 * M) + 0.00003 * s(Mp + M - 2 * F)
    + 0.00003 * s(2 * Mp + 2 * F) - 0.00003 * s(Mp + M + 2 * F) + 0.00003 * s(Mp - M + 2 * F)
    - 0.00002 * s(Mp - M - 2 * F) - 0.00002 * s(3 * Mp + M) + 0.00002 * s(4 * Mp)
  // ch.49 附加行星项（主要几项）
  const A = 0.000325 * s(299.77 + 0.107408 * k - 0.009173 * T * T)
    + 0.000165 * s(251.88 + 0.016321 * k) + 0.000164 * s(251.83 + 26.651886 * k)
    + 0.000126 * s(349.42 + 36.412478 * k) + 0.000110 * s(84.66 + 18.206239 * k)
  const tt = jde + corr + A
  return tt - deltaT(2000 + (tt - 2451545.0) / 365.25) / 86400
}

/** 中国本地日序（整数，每日 +1；以本地正午 JD 取整） */
function dayNum(y, m, d) { return Math.round(toJD(y, m, d, 12)) }
function jdToDayNum(jdUT) { const c = jdToDate(jdUT + 8 / 24); return dayNum(c.y, c.m, c.d) }

const NM0 = jdToDayNum(newMoonJD(0))
function newMoonDayNum(k) { return jdToDayNum(newMoonJD(k)) }

/** 不晚于日序 D 的朔的 lunation 序号 */
function newMoonOnOrBefore(D) {
  let k = Math.round((D - NM0) / 29.530588861)
  while (newMoonDayNum(k) > D) k--
  while (newMoonDayNum(k + 1) <= D) k++
  return k
}

/** 冬至（本地）日序 */
function winterSolsticeDayNum(year) { return jdToDayNum(solarTermJD(270, year, 12, 22)) }

/**
 * 该朔月是否含中气（黄经跨越 30° 倍数）。
 *
 * 按**日**比对，不按瞬时——这是 GB/T 33661《农历的编算和颁行》的口径，
 * 也是这份文件其余部分（dayNum / newMoonDayNum）一直在用的口径。
 * 从前这里拿朔的瞬时黄经比，与同月同气却分属两日的情形对不上：
 * 2034 大寒在 01-20 08:27、朔在同日 18:02，按瞬时算大寒归上一个朔月，
 * 于是 2033 年的闰十一月凭空消失；1990–2039 十九个闰月里这样错了九个
 * （1993/1995/1998/2001/2014/2020/2025/2031/2033），改按日比对后十九个全对。
 */
function monthHasZhongqi(k) {
  const lonAtDayStart = (dn) => sunLongitude(dn - 0.5 - 8 / 24) // 该日北京零点
  const za = Math.floor(lonAtDayStart(newMoonDayNum(k)) / 30)
  const zb = Math.floor(lonAtDayStart(newMoonDayNum(k + 1)) / 30)
  return za !== zb
}

/**
 * 阳历(公历) → 农历。返回 {year,month,day,isLeap}（year 为农历年，用于年干支）。
 */
export function solarToLunar(y, m, d) {
  const D = dayNum(y, m, d)
  // 定含冬至之十一月（其起始朔）
  let sy = y
  let k11 = newMoonOnOrBefore(winterSolsticeDayNum(y))
  if (D < newMoonDayNum(k11)) { sy = y - 1; k11 = newMoonOnOrBefore(winterSolsticeDayNum(y - 1)) }
  const k11next = newMoonOnOrBefore(winterSolsticeDayNum(sy + 1))
  const nMonths = k11next - k11 // 12 或 13
  const kCur = newMoonOnOrBefore(D)
  const offset = kCur - k11 // 0 = 十一月

  let leapOff = -1
  if (nMonths === 13) {
    for (let i = 1; i < nMonths; i++) {
      if (!monthHasZhongqi(k11 + i)) { leapOff = i; break }
    }
  }

  let isLeap = false
  let monthNum
  if (leapOff >= 0 && offset === leapOff) {
    isLeap = true
    monthNum = ((11 - 1 + (offset - 1)) % 12) + 1
  } else {
    const eff = offset - (leapOff >= 0 && offset > leapOff ? 1 : 0)
    monthNum = ((11 - 1 + eff) % 12) + 1
  }
  const day = D - newMoonDayNum(kCur) + 1
  const lunarYear = monthNum >= 11 ? sy : sy + 1
  return { year: lunarYear, month: monthNum, day, isLeap }
}
