// 万年历月视图：格数、农历、节气与节日对已知历书核验。node --test。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { huangliMonth } from '../src/wannianli.mjs'

const pick = (days, day) => days.find((d) => d.day === day)

test('格数与星期起点：2026-07 共 31 天，1 日为周三', () => {
  const { days } = huangliMonth({ year: 2026, month: 7 })
  assert.equal(days.length, 31)
  assert.equal(days[0].weekday, 3)
  assert.equal(days[0].date, '2026-07-01')
  assert.equal(days[30].date, '2026-07-31')
})

test('农历：初一写月名，其余写日名', () => {
  const { days } = huangliMonth({ year: 2026, month: 7 })
  const chuyi = pick(days, 14) // 2026-07-14 = 六月初一
  assert.equal(chuyi.lunarDay, 1)
  assert.equal(chuyi.lunarMonth, 6)
  assert.equal(chuyi.lunarText, '六月')
  assert.equal(pick(days, 25).lunarText, '十二')
})

test('节气落在正确一天：2026 小暑 7/7、大暑 7/23', () => {
  const { days } = huangliMonth({ year: 2026, month: 7 })
  assert.equal(pick(days, 7).jieqi, '小暑')
  assert.equal(pick(days, 23).jieqi, '大暑')
  // 一个月只交两个节气
  assert.equal(days.filter((d) => d.jieqi).length, 2)
})

test('节日：2026 春节 2/17、除夕 2/16、小年南北各一天', () => {
  const { days } = huangliMonth({ year: 2026, month: 2 })
  assert.equal(pick(days, 17).festival, '春节')
  assert.equal(pick(days, 17).lunarText, '正月')
  assert.equal(pick(days, 16).festival, '除夕')
  // 腊月廿三、廿四各是一处的小年（北方廿三、南方廿四）。两天连着排，
  // 格子里都写「小年」会让人以为是重复，所以数据给了 shortName 区分。
  assert.equal(pick(days, 10).festival, '小年·北')
  assert.equal(pick(days, 11).festival, '小年·南')
  assert.equal(pick(days, 4).jieqi, '立春')
})

test('每格都带黄历要素（干支、建除、吉凶）', () => {
  const { days } = huangliMonth({ year: 2026, month: 7 })
  for (const d of days) {
    assert.match(d.dayGanzhi, /^[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]$/)
    assert.ok(d.jianChu && d.luck, `${d.date} 缺建除/吉凶`)
  }
  assert.equal(pick(days, 25).dayGanzhi, '庚子')
})

test('闰年二月与跨年边界', () => {
  assert.equal(huangliMonth({ year: 2028, month: 2 }).days.length, 29)
  assert.equal(huangliMonth({ year: 2026, month: 2 }).days.length, 28)
  const dec = huangliMonth({ year: 2026, month: 12 })
  assert.equal(dec.days.at(-1).date, '2026-12-31')
  assert.equal(dec.days.filter((d) => d.jieqi).length, 2) // 大雪、冬至
})

test('月份参数非法即报错', () => {
  assert.throws(() => huangliMonth({ year: 2026, month: 13 }))
  assert.throws(() => huangliMonth({ month: 5 }))
})
