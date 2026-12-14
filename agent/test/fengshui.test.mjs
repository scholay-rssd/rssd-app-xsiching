// 八宅命卦：按立春换年，不按元旦。
//
// 生在 1 月 1 日到立春（约 2 月 3–5 日）之间的人，命年算上一年。
// 不调整的话命卦整个翻反、东西四命对调，吉凶方位全错——
// 而盘照样排得整整齐齐，从结果上看不出错。这段人占全年约 9%。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeFengshui } from '../src/fengshui.mjs'
import { yearPillar } from '../src/huangli-detail.mjs'
import { jdToDate, solarTermJD } from '../src/solar.mjs'

test('立春前后命卦不同——这正是从前错的地方', () => {
  const before = computeFengshui({ year: 1990, month: 1, day: 15, gender: '男' })
  const after = computeFengshui({ year: 1990, month: 5, day: 20, gender: '男' })
  assert.equal(before.yearBoundary.year, 1989)
  assert.equal(after.yearBoundary.year, 1990)
  assert.notEqual(before.mingGua.gua, after.mingGua.gua, '同年不同月，命卦该不一样')
  assert.notEqual(before.mingGua.group, after.mingGua.group, '东西四命也对调了')
})

test('立春当天附近取到正确的一侧', () => {
  // 1990 年立春在 2 月 4 日
  assert.equal(computeFengshui({ year: 1990, month: 2, day: 3, gender: '男' }).yearBoundary.year, 1989)
  assert.equal(computeFengshui({ year: 1990, month: 2, day: 10, gender: '男' }).yearBoundary.year, 1990)
})

test('立春交在深夜时，命年与本仓年柱同口径——整日归新年', () => {
  // 塌缩「立春是一个精确时刻」→「日」，本仓统一取本日终点（考据见 huangli.mjs monthZhiOf）。
  // 此前这里喂 toJD(y,m,d,12)＝北京时间 20:00（少减 8 小时时区），1950–2060 的 111 个立春里
  // 有 19 个交在 20:00–24:00，那些年的立春当日生人命年比年柱少一年、东西四命整个翻反。
  // 取三个交节落在该窗口的年份钉住；1984 与 2021 都是常见出生年。
  for (const [y, mo, d] of [[1984, 2, 4], [2021, 2, 3], [2025, 2, 3]]) {
    const at = computeFengshui({ year: y, month: mo, day: d, gender: '男' })
    assert.equal(at.yearBoundary.year, y, `${y}-${mo}-${d} 立春当日应已归 ${y}`)
    // 前一日仍属上一年，边界确实只挪了这一天
    const prev = new Date(Date.UTC(y, mo - 1, d - 1))
    assert.equal(
      computeFengshui({ year: y, month: prev.getUTCMonth() + 1, day: prev.getUTCDate(), gender: '男' }).yearBoundary.year,
      y - 1, `${y} 立春前一日仍属 ${y - 1}`)
  }
  // 与年柱（huangli-detail.yearPillar）逐年对齐：两处都塌缩到本日终点，不许再分家
  for (let y = 1950; y <= 2060; y++) {
    const t = jdToDate(solarTermJD(315, y, 2, 4) + 8 / 24) // 立春的北京时刻
    assert.equal(computeFengshui({ year: y, month: t.m, day: t.d, gender: '男' }).yearBoundary.year,
      yearPillar(y, t.m, t.d).pillarYear, `${y} 立春当日：命年与年柱必须同年`)
  }
})

test('只给年份时不硬猜，在盘上标明未调整', () => {
  const r = computeFengshui({ year: 1990, gender: '男' })
  assert.equal(r.yearBoundary.resolved, false)
  assert.match(r.yearBoundary.note, /立春前/)
  assert.equal(r.yearBoundary.year, 1990, '拿不到月日就按原年算，但要标出来')
})

test('男女命卦公式未被改动（回归）', () => {
  const m = computeFengshui({ year: 1990, month: 5, day: 20, gender: '男' })
  const f = computeFengshui({ year: 1990, month: 5, day: 20, gender: '女' })
  assert.ok(m.mingGua.gua && f.mingGua.gua)
  assert.notEqual(m.mingGua.num, f.mingGua.num)
  assert.equal(m.directions.length, 8)
})
