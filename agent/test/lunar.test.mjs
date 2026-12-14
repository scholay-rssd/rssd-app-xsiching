// 农历转换金标测试（对已知春节 + 农历日 + 闰月）。node --test。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { solarToLunar } from '../src/lunar.mjs'

function eq(sl, y, m, d, leap = false) {
  return sl.year === y && sl.month === m && sl.day === d && sl.isLeap === leap
}

test('春节（正月初一）对已知年份', () => {
  const cases = [
    [2000, 2, 5, 2000], [2001, 1, 24, 2001], [2004, 1, 22, 2004],
    [2020, 1, 25, 2020], [2023, 1, 22, 2023], [2024, 2, 10, 2024],
  ]
  for (const [y, m, d, ly] of cases) {
    const sl = solarToLunar(y, m, d)
    assert.ok(eq(sl, ly, 1, 1, false), `${y}-${m}-${d} 应=${ly}正月初一, 实=${JSON.stringify(sl)}`)
  }
})

test('已知农历日：2000-01-01 = 农历1999年冬月(十一月)廿五', () => {
  const sl = solarToLunar(2000, 1, 1)
  assert.ok(eq(sl, 1999, 11, 25, false), JSON.stringify(sl))
})

test('闰月：对紫金山天文台历书，含中气临界的四个年份', () => {
  // 从前这四年里 2020/2033 是错的（算成闰五月、闰月整个丢失），
  // 起因是中气按瞬时黄经比而非按日比。这四条就是钉住那个口径的。
  const cases = [
    [2023, 3, 22, 2],   // 闰二月初一
    [2017, 7, 23, 6],   // 闰六月初一
    [2020, 5, 23, 4],   // 闰四月初一——夏至(06-21 05:44)与五月朔(同日 14:41)同日
    [2033, 12, 22, 11], // 闰十一月初一——大寒(2034-01-20 08:27)与腊月朔(同日 18:02)同日
  ]
  for (const [y, m, d, leapMonth] of cases) {
    const sl = solarToLunar(y, m, d)
    assert.ok(sl.month === leapMonth && sl.isLeap === true && sl.day === 1,
      `${y}-${m}-${d} 应=闰${leapMonth}月初一, 实=${JSON.stringify(sl)}`)
  }
})

test('置闰的另两类错法：闰月凭空消失、闰月凭空多出', () => {
  // 上面四条盯的是「闰月挪错了位置」，但按瞬时归属中气还会错出另外两种样子，
  // 这两种在上面四条里一条都碰不到，所以单列。
  //
  // 一是闰月整个丢掉：1984 闰十月、2014 闰九月从前都被算成全年无闰。
  //    1984 是历史上出了名的年份——闰月落在秋冬（Aslaksen §4.4 把 1832/1851/1870/1984
  //    列为"跳出十九年周期"的例外年）。
  assert.ok(eq(solarToLunar(1984, 11, 23), 1984, 10, 1, true),
    `1984-11-23 应=1984闰十月初一, 实=${JSON.stringify(solarToLunar(1984, 11, 23))}`)
  assert.ok(eq(solarToLunar(2014, 10, 24), 2014, 9, 1, true),
    `2014-10-24 应=2014闰九月初一, 实=${JSON.stringify(solarToLunar(2014, 10, 24))}`)

  // 二是凭空多一个：2034 正月确实一个中气都没有，但它所在的那一岁只有十二个整月，
  //    没有闰的位置——它是"假闰月"（Aslaksen §4.4 Table 16）。判闰必须先数岁内月数，
  //    再取岁内第一个无中气之月；只看"有没有中气"就会把它误标成闰正月。
  //    这是 1645 年以来第一个落在闰岁里的假闰月，下一个要等 2129 年。
  //    （按农历年筛，不按公历年：2034 年头几十天还属于农历2033年的闰十一月/腊月）
  for (let t = Date.UTC(2034, 0, 1); t <= Date.UTC(2035, 5, 30); t += 86400000) {
    const d = new Date(t)
    const sl = solarToLunar(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
    if (sl.year !== 2034) continue
    assert.equal(sl.isLeap, false,
      `农历2034年不该有闰月，但 ${d.toISOString().slice(0, 10)} 算成了闰${sl.month}月`)
  }
})

test('2034 正月初一 = 2/19：冬至后第三个朔，不是第二个', () => {
  // "春节 = 冬至后第二个朔"这条民间速算，1645 年以来第一次失效就在 2034——
  // 因为 2033 冬至那个月后面插了闰十一月。正月初一因此比常识晚一个月，
  // 落在 2/19（1645-2644 年间春节的最晚可能是 2/21）。
  assert.ok(eq(solarToLunar(2034, 2, 19), 2034, 1, 1, false),
    `2034-02-19 应=2034正月初一, 实=${JSON.stringify(solarToLunar(2034, 2, 19))}`)
  // 前一日仍是农历2033年的腊月——闰十一月把2033年的月序整个推后了
  const eve = solarToLunar(2034, 2, 18)
  assert.equal(eve.year, 2033)
  assert.equal(eve.month, 12)
})

test('春节前一日 = 上年腊月三十/廿九', () => {
  const sl = solarToLunar(2024, 2, 9) // 2024春节2/10 前一日
  assert.equal(sl.year, 2023)
  assert.equal(sl.month, 12)
  assert.ok(sl.day >= 29)
})
