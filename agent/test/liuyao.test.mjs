// 六爻引擎金标测试（排盘正确率）——node --test。
// 断言引擎装卦对已校验 liuyao.json 全 64 卦 0 误差，且六神/旬空/日柱/动变逻辑正确。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildChart, castLines, classifyLine } from '../src/liuyao.mjs'
import { dayGanZhi, ganzhiFromString } from '../src/ganzhi.mjs'
import { loadLiuyao } from '../src/data.mjs'

const LY = loadLiuyao()

// 由卦的 binary 造「无动爻」的六爻（初→上），供装卦回归用
function linesFromBinary(bin) {
  return [...bin].map((c, i) => ({ index: i + 1, value: +c, moving: false, tag: +c ? '少阳' : '少阴' }))
}

test('全 64 卦装卦对 liuyao.json 0 误差（纳甲/六亲/世应）', () => {
  for (const h of LY.hexagrams) {
    const chart = buildChart(linesFromBinary(h.binary), { dayGanzhi: '甲子' })
    assert.equal(chart.primary.name, h.name, `卦名 ${h.binary}`)
    assert.equal(chart.baseBinary, h.binary, `binary 下→上映射 ${h.name}`)
    assert.equal(chart.primary.worldLine, h.worldLine, `世爻 ${h.name}`)
    assert.equal(chart.primary.responseLine, h.responseLine, `应爻 ${h.name}`)
    h.lines.forEach((pl, i) => {
      const r = chart.lines[i]
      assert.equal(r.najia, pl.ganzhi, `${h.name} 第${i + 1}爻纳甲`)
      assert.equal(r.element, pl.element, `${h.name} 第${i + 1}爻五行`)
      assert.equal(r.relative, pl.relative, `${h.name} 第${i + 1}爻六亲`)
      assert.equal(r.isWorld, !!pl.isWorld, `${h.name} 第${i + 1}爻世`)
      assert.equal(r.isResponse, !!pl.isResponse, `${h.name} 第${i + 1}爻应`)
    })
  }
})

test('六神按日干起（甲日青龙起初、丙日朱雀起初）', () => {
  const jia = buildChart(linesFromBinary('111111'), { dayGanzhi: '甲子' })
  assert.deepEqual(jia.lines.map((r) => r.liuShen),
    ['青龙', '朱雀', '勾陈', '螣蛇', '白虎', '玄武'])
  const bing = buildChart(linesFromBinary('111111'), { dayGanzhi: '丙子' })
  assert.equal(bing.lines[0].liuShen, '朱雀')
  assert.equal(bing.lines[5].liuShen, '青龙')
})

test('旬空按日柱（甲子旬空戌亥：乾上爻戌空、初爻子不空）', () => {
  const qian = buildChart(linesFromBinary('111111'), { dayGanzhi: '甲子' })
  assert.deepEqual(qian.day.kong, ['戌', '亥'])
  const shang = qian.lines[5] // 上爻 壬戌
  const chu = qian.lines[0] // 初爻 甲子
  assert.equal(shang.najia, '壬戌')
  assert.equal(shang.kong, true, '戌 在甲子旬空')
  assert.equal(chu.kong, false, '子 不空')
})

test('日柱连续干支纪日（锚点与自洽）', () => {
  assert.equal(dayGanZhi(1949, 10, 1).ganzhi, '甲子', '国标解读锚点 1949-10-01=甲子日')
  assert.equal(dayGanZhi(2000, 1, 1).ganzhi, '戊午', '锚点 2000-01-01=戊午')
  assert.equal(dayGanZhi(2024, 1, 1).ganzhi, '甲子', '2024-01-01=甲子（日干甲，与万年历一致）')
  // 连续两日干支序 +1（60 环绕）
  assert.equal((dayGanZhi(2000, 1, 1).index + 1) % 60, dayGanZhi(2000, 1, 2).index)
  // 非法组合应拒绝
  assert.throws(() => ganzhiFromString('甲丑'), /阴阳不配|invalid/)
})

test('动爻 → 变卦（乾初九动 → 天风姤）', () => {
  const lines = linesFromBinary('111111')
  lines[0] = { index: 1, value: 1, moving: true, tag: '老阳' } // 初爻老阳动
  const chart = buildChart(lines, { dayGanzhi: '甲子' })
  assert.deepEqual(chart.movingLines, [1])
  assert.equal(chart.changedBinary, '011111')
  assert.equal(chart.changed.name, '姤')
  assert.ok(chart.lines[0].changedTo, '动爻带变爻信息')
  // 无动爻时 changed 为 null
  const still = buildChart(linesFromBinary('111111'), { dayGanzhi: '甲子' })
  assert.equal(still.changed, null)
})

test('天风姤 = 乾宫一世，世1应4（对 doc11 算例）', () => {
  const chart = buildChart(linesFromBinary('011111'), { dayGanzhi: '甲子' })
  assert.equal(chart.primary.name, '姤')
  assert.equal(chart.primary.palace, '乾宫')
  assert.equal(chart.primary.worldLine, 1)
  assert.equal(chart.primary.responseLine, 4)
})

test('起卦：判爻规则与服务端熵源', () => {
  // 判爻规则
  assert.deepEqual(classifyLine([1, 1, 1]), { coins: [1, 1, 1], value: 1, moving: true, tag: '老阳' })
  assert.deepEqual(classifyLine([0, 0, 0]), { coins: [0, 0, 0], value: 0, moving: true, tag: '老阴' })
  assert.equal(classifyLine([1, 1, 0]).tag, '少阳')
  assert.equal(classifyLine([1, 0, 0]).tag, '少阴')
  // castLines 用注入 rng（测试）：全 1 → 六爻老阳
  const allYang = castLines(() => 1)
  assert.equal(allYang.length, 6)
  assert.ok(allYang.every((l) => l.tag === '老阳' && l.value === 1 && l.moving))
  // 结构合法性：默认 CSPRNG 起卦，值/标一致
  const real = castLines()
  assert.ok(real.every((l) => (l.value === 0 || l.value === 1) &&
    (l.moving === (l.tag === '老阳' || l.tag === '老阴'))))
})

test('红线：buildChart 拒绝非 6 爻输入（爻值只能来自 castLines，防外部注入）', () => {
  assert.throws(() => buildChart([{ value: 1 }], { dayGanzhi: '甲子' }), /长度 6/)
})

test('盘上自带月建——断法的旺衰与月破全指着它', () => {
  // 月建从前不在盘里，analyze 只能收模型手填的 monthZhi，
  // 而工具描述还写着「不知道就别填」——于是六爻最要紧的两层长期看模型心情。
  // 月建是起卦日期算得出来的（与 bazi.mjs 同一口径：太阳黄经，立春起寅）。
  const c = buildChart(linesFromBinary('111111'), { year: 2026, month: 7, day: 29 })
  assert.equal(c.month.zhi, '未', '2026-07-29 在小暑之后大暑之内，月建未')
  assert.equal(c.month.source, 'engine')

  // 立春前后各取一日，验的是「按节气分月」而不是按公历月
  assert.equal(buildChart(linesFromBinary('111111'), { year: 2026, month: 2, day: 1 }).month.zhi, '丑')
  assert.equal(buildChart(linesFromBinary('111111'), { year: 2026, month: 2, day: 10 }).month.zhi, '寅')
})

test('只给日干支时不硬推月建——推不出就留空，不猜', () => {
  const c = buildChart(linesFromBinary('111111'), { dayGanzhi: '甲辰' })
  assert.equal(c.month, null)
})
