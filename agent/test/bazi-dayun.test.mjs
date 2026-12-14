// 八字大运测试。规则来自子平法，每条都能对着口诀核。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeBazi } from '../src/bazi.mjs'
import { computeDayun, liunian } from '../src/bazi-dayun.mjs'

const run = (o) => {
  const b = computeBazi(o)
  return {
    bazi: b,
    dayun: computeDayun({ ...o, yearGan: b.pillars[0].gan, monthGanzhi: b.pillars[1].ganzhi }),
  }
}

test('阳男顺排、阴男逆排（阳年干 = 甲丙戊庚壬）', () => {
  // 1990 庚午年，庚为阳干
  assert.equal(run({ year: 1990, month: 5, day: 20, hour: 10, gender: '男' }).dayun.direction, '顺排')
  assert.equal(run({ year: 1990, month: 5, day: 20, hour: 10, gender: '女' }).dayun.direction, '逆排')
  // 1991 辛未年，辛为阴干 → 男逆女顺
  assert.equal(run({ year: 1991, month: 5, day: 20, hour: 10, gender: '男' }).dayun.direction, '逆排')
  assert.equal(run({ year: 1991, month: 5, day: 20, hour: 10, gender: '女' }).dayun.direction, '顺排')
})

test('顺逆理由要写清楚，解读者能复核', () => {
  const { dayun } = run({ year: 1990, month: 5, day: 20, hour: 10, gender: '男' })
  assert.match(dayun.directionReason, /阳年干.*庚.*男命.*顺/)
})

test('大运自月柱起，按顺逆连排', () => {
  const { bazi, dayun } = run({ year: 1990, month: 5, day: 20, hour: 10, gender: '男' })
  assert.equal(bazi.pillars[1].ganzhi, '辛巳')
  // 辛巳 顺推 → 壬午 癸未 甲申 乙酉 …
  assert.deepEqual(dayun.dayun.slice(0, 4).map((d) => d.ganzhi), ['壬午', '癸未', '甲申', '乙酉'])
})

test('逆排从月柱往回走', () => {
  const { bazi, dayun } = run({ year: 1990, month: 5, day: 20, hour: 10, gender: '女' })
  assert.equal(bazi.pillars[1].ganzhi, '辛巳')
  // 辛巳 逆推 → 庚辰 己卯 戊寅 丁丑 …
  assert.deepEqual(dayun.dayun.slice(0, 4).map((d) => d.ganzhi), ['庚辰', '己卯', '戊寅', '丁丑'])
})

test('起运三日折一年，且说清数到哪个节', () => {
  const { dayun } = run({ year: 1990, month: 5, day: 20, hour: 10, gender: '男' })
  const { years, months, countedTo, countedDays } = dayun.startAt
  assert.equal(countedTo, '芒种', '顺排应数到下一个节')
  // 3 日 = 1 年 → 天数/3 应与「岁+月/12」吻合（容 0.1 年误差）
  assert.ok(Math.abs(countedDays / 3 - (years + months / 12)) < 0.1)
})

test('每步十年，虚岁与周岁都给（民间多用虚岁，别张冠李戴）', () => {
  const { dayun } = run({ year: 1990, month: 5, day: 20, hour: 10, gender: '男' })
  for (const d of dayun.dayun) {
    assert.equal(d.endAge - d.startAge, 10)
    assert.equal(d.startAgeNominal, d.startAge + 1)
  }
  const ages = dayun.dayun.map((d) => d.startAge)
  assert.deepEqual(ages, [...ages].sort((a, b) => a - b), '大运岁数必须递增')
})

test('默认排十步，够看一辈子', () => {
  assert.equal(run({ year: 1990, month: 5, day: 20, gender: '男' }).dayun.dayun.length, 10)
})

test('缺月柱直接报错，不猜——两处各算一遍四柱必然漂移', () => {
  assert.throws(() => computeDayun({ year: 1990, month: 5, day: 20, gender: '男' }), /monthGanzhi/)
})

test('门派分歧标 disputed，不替用户拍板', () => {
  const { dayun } = run({ year: 1990, month: 5, day: 20, gender: '男' })
  assert.ok(dayun.disputed.some((d) => d.includes('起运余数')))
  assert.ok(dayun.disputed.some((d) => d.includes('交运')))
})

test('流年干支连续', () => {
  const ys = liunian(2024, 2027)
  assert.deepEqual(ys.map((y) => y.ganzhi), ['甲辰', '乙巳', '丙午', '丁未'])
})

test('缺性别不排大运 —— 女命默认按男会让整条时间轴反向', () => {
  const b = computeBazi({ year: 1990, month: 6, day: 15, hour: 10 })
  const base = { year: 1990, month: 6, day: 15, hour: 10,
                 yearGan: b.pillars[0].gan, monthGanzhi: b.pillars[1].ganzhi }
  for (const g of [undefined, '', null, '未知']) {
    const d = computeDayun({ ...base, gender: g })
    assert.equal(d.direction, null, `gender=${g} 不该定出方向`)
    assert.deepEqual(d.dayun, [])
    assert.equal(d.startAt, null)
    assert.match(d.unavailable, /男女/)
  }
  // 有性别照常排，且男女顺逆相反
  const male = computeDayun({ ...base, gender: '男' })
  const female = computeDayun({ ...base, gender: '女' })
  assert.ok(male.dayun.length > 0 && female.dayun.length > 0)
  assert.notEqual(male.direction, female.direction, '同一八字男女大运必须反向')
})
