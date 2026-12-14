// 紫微大限测试。规则明确，逐条对口诀核。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeZiwei } from '../src/ziwei.mjs'
import { computeDaxian, daxianAt } from '../src/ziwei-daxian.mjs'

const chart = (o = {}) => computeZiwei({ year: 1990, month: 5, day: 20, hour: 10, ...o })

test('起限岁数 = 命局数，每宫十年', () => {
  const c = chart()
  const d = computeDaxian(c, { gender: '男' })
  assert.equal(d.startAge, c.ju.num, '起限岁数必须等于命局数')
  assert.equal(d.daxian[0].startAge, c.ju.num)
  for (const step of d.daxian) {
    assert.equal(step.endAge - step.startAge, 9, '每限十年（含头含尾）')
  }
})

test('阳男阴女顺行、阴男阳女逆行（与八字大运同一条口径）', () => {
  const c = chart() // 1990 庚午年，庚为阳干
  assert.equal(computeDaxian(c, { gender: '男' }).direction, '顺行')
  assert.equal(computeDaxian(c, { gender: '女' }).direction, '逆行')
  const c91 = chart({ year: 1991 }) // 辛未年，辛为阴干
  assert.equal(computeDaxian(c91, { gender: '男' }).direction, '逆行')
  assert.equal(computeDaxian(c91, { gender: '女' }).direction, '顺行')
})

test('自命宫起，走满十二宫不重不漏', () => {
  const c = chart()
  const d = computeDaxian(c, { gender: '男' })
  assert.equal(d.daxian.length, 12)
  assert.equal(d.daxian[0].branch, c.soulBranch, '第一限必在命宫')
  assert.equal(new Set(d.daxian.map((x) => x.branch)).size, 12, '十二宫各走一次')
})

test('顺逆方向真的反着走', () => {
  const c = chart()
  const f = computeDaxian(c, { gender: '男' }).daxian.map((x) => x.branch)
  const b = computeDaxian(c, { gender: '女' }).daxian.map((x) => x.branch)
  assert.equal(f[0], b[0], '都从命宫起')
  assert.notEqual(f[1], b[1], '第二限应分道扬镳')
  assert.equal(f[1], b[11], '顺行第二 = 逆行最后')
})

test('虚岁周岁都给 —— 紫微传统多用虚岁，别张冠李戴', () => {
  const d = computeDaxian(chart(), { gender: '男' })
  for (const s of d.daxian) {
    assert.equal(s.startAgeNominal, s.startAge + 1)
    assert.equal(s.endAgeNominal, s.endAge + 1)
  }
})

test('每限带宫名与星曜，解读时能直接引', () => {
  const d = computeDaxian(chart(), { gender: '男' })
  assert.ok(d.daxian[0].palace, '第一限应能对上宫名')
  assert.ok(Array.isArray(d.daxian[0].stars))
})

test('按年龄查当前大限', () => {
  const d = computeDaxian(chart(), { gender: '男' })
  const first = d.daxian[0]
  assert.equal(daxianAt(d, first.startAge)?.branch, first.branch)
  assert.equal(daxianAt(d, first.endAge)?.branch, first.branch)
  assert.equal(daxianAt(d, 999), null, '超出十二限要返回 null，不能瞎给一个')
})

test('顺逆理由写清楚，解读者能自己复核', () => {
  const d = computeDaxian(chart(), { gender: '男' })
  assert.match(d.directionReason, /阳年干.*庚.*男命.*顺/)
})

test('缺必要字段直接报错，不猜', () => {
  assert.throws(() => computeDaxian({}, { gender: '男' }), /soulBranch|ju|yearGanzhi/)
})

test('小限流年不做，如实标 disputed', () => {
  const d = computeDaxian(chart(), { gender: '男' })
  assert.ok(d.disputed.some((x) => x.includes('小限')))
  assert.ok(d.disputed.some((x) => x.includes('虚岁')))
})

test('缺性别不排大限 —— 宁可不说，不可默认按男', () => {
  const c = computeZiwei({ year: 1990, month: 6, day: 15, hour: 10 })
  for (const opts of [{}, { gender: '' }, { gender: null }, { gender: '未知' }]) {
    const d = computeDaxian(c, opts)
    assert.equal(d.direction, null, `${JSON.stringify(opts)} 不该定出方向`)
    assert.deepEqual(d.daxian, [])
    assert.match(d.unavailable, /男女/)
  }
  // 给了性别就照常排，且男女方向相反（这条是原有契约，不能被上面那段挡掉）
  assert.equal(computeDaxian(c, { gender: '男' }).direction, '顺行')
  assert.equal(computeDaxian(c, { gender: '女' }).direction, '逆行')
})
