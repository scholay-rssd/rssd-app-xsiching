// 紫微斗数金标测试。node --test。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeZiwei } from '../src/ziwei.mjs'
import { computeBazi } from '../src/bazi.mjs'
import { loadZiwei } from '../src/data.mjs'

const Z = loadZiwei()

test('数据锚点：命宫表/紫微安星/四化（对文档已验证值）', () => {
  assert.equal(Z.mingGong.soulByMonthHour['5']['午'], '子', '五月午时命宫=子')
  assert.equal(Z.ziweiPos.byJuDay['3']['27'], '戌', '木三局27日紫微=戌')
  assert.equal(Z.ziweiPos.byJuDay['6']['13'], '亥', '火六局13日紫微=亥')
  assert.equal(Z.ziweiPos.byJuDay['5']['6'], '未', '土五局6日紫微=未')
  const jia = Z.sihua.byStem.find((s) => s.stem === '甲')
  assert.deepEqual([jia['禄'], jia['权'], jia['科'], jia['忌']], ['廉贞', '破军', '武曲', '太阳'])
})

test('紫微系相对位（紫微在子 → 天机亥/太阳酉/天府辰/七杀戌）', () => {
  const m = Z.majorStars.byZiweiBranch['子']
  assert.equal(m['紫微'], '子')
  assert.equal(m['天机'], '亥')
  assert.equal(m['太阳'], '酉')
  assert.equal(m['天府'], '辰')
  assert.equal(m['七杀'], '戌')
})

test('整盘结构：十二宫、十四主星齐、命身宫、五行局、四化落宫', () => {
  const p = computeZiwei({ year: 2000, month: 6, day: 5, hour: 12 })
  assert.equal(p.palaces.length, 12)
  // 命宫与表一致
  assert.equal(p.soulBranch, Z.mingGong.soulByMonthHour[String(p.lunar.month)][p.hourZhi])
  // 命宫落在被标记 isSoul 的宫、宫名为命宫
  const soulPal = p.palaces.find((x) => x.isSoul)
  assert.equal(soulPal.branch, p.soulBranch)
  assert.equal(soulPal.palace, '命宫')
  // 十二宫名唯一且齐全
  const names = new Set(p.palaces.map((x) => x.palace))
  assert.equal(names.size, 12)
  // 五行局 2..6
  assert.ok(p.ju.num >= 2 && p.ju.num <= 6)
  // 紫微落宫与安星表一致
  assert.equal(p.ziweiBranch, Z.ziweiPos.byJuDay[String(p.ju.num)][String(p.lunar.day)])
  // 十四主星全部落入某宫（各一次）
  const allStars = p.palaces.flatMap((x) => x.stars.map((s) => s.name))
  for (const s of ['紫微', '天府', '太阳', '太阴', '武曲', '天同', '廉贞', '天机', '贪狼', '巨门', '天相', '天梁', '七杀', '破军']) {
    assert.equal(allStars.filter((n) => n === s).length, 1, s + ' 恰落一宫')
  }
  // 四化：四颗星带上化禄/权/科/忌
  const marks = p.palaces.flatMap((x) => x.stars.filter((s) => s.sihua).map((s) => s.sihua))
  for (const h of ['禄', '权', '科', '忌']) assert.ok(marks.includes(h), '有化' + h)
})

test('命身宫距为偶（身宫恒落六宫之一）', () => {
  const p = computeZiwei({ year: 1990, month: 8, day: 20, hour: 8 })
  const bodyPal = p.palaces.find((x) => x.isBody)
  assert.ok(['命宫', '夫妻', '财帛', '迁移', '官禄', '福德'].includes(bodyPal.palace), '身宫=' + bodyPal.palace)
})

test('真太阳时恒启用；缺经度按 120°E 估并如实标出', () => {
  // 时辰的定义是当地视太阳时，缺的只是经度一个输入，均时差与地点无关照样算得出来——
  // 所以缺经度是「给经度一个默认值」，不是「不换算」。理由与出处见 bazi.mjs trueSolarDay。
  const base = computeZiwei({ year: 1992, month: 3, day: 15, hour: 7, minute: 20 })
  assert.equal(base.trueSolar.applied, true, '缺经度也走真太阳时')
  assert.equal(base.trueSolar.longitudeProvided, false, '但要标明经度是估的')
  assert.equal(base.trueSolar.longitude, 120)
  assert.equal(base.trueSolar.defaultMeridian, true)
  assert.ok(base.trueSolar.note.includes('120'), '提示里要写明按标准经线估')
  assert.ok(base.trueSolar.eotMin < 0, '三月中旬均时差为负，缺经度时它是唯一那一项')

  // 北京 116.4°E：经度差 -14.4 分钟 + 均时差 -9 分钟 → 真太阳时 6:56 → 卯时
  const bj = computeZiwei({ year: 1992, month: 3, day: 15, hour: 7, minute: 20, longitude: 116.4 })
  assert.equal(bj.trueSolar.longitudeProvided, true)
  assert.equal(bj.hourZhi, '卯', '真太阳时把 7:20 拉回 6:56，落在卯时')
  assert.equal(bj.trueSolar.defaultMeridian, false)

  // **差一个时辰就是另一张盘** —— 这正是 KB 要求显示出来的那个「差异」
  assert.equal(base.hourZhi, '辰', '按 120°E 估时 7:20 减去 9 分仍是辰时')
  assert.notEqual(base.soulBranch, bj.soulBranch, '时辰变了命宫该跟着变')

  // 报了 120°E 与没报出生地，盘面一样但两回事，不许混为一谈
  const std = computeZiwei({ year: 1992, month: 3, day: 15, hour: 7, minute: 20, longitude: 120 })
  assert.equal(std.trueSolar.defaultMeridian, true)
  assert.equal(std.trueSolar.longitudeProvided, true)
  assert.equal(std.hourZhi, base.hourZhi)
  assert.notEqual(std.trueSolar.note, base.trueSolar.note)
})

test('两术时基同一条：均时差最大的那两天也逐分钟对得上', () => {
  // 斗数的「生时」与子平的「时柱」是同一个十二时辰，没有哪一家说过它们量的是两条轴。
  // 从前紫微缺经度按钟点、八字缺经度按 120°E 真太阳时，2026 全年 525600 个时刻里
  // 时支对不上 31656 个(6.02%)、农历日对不上 2641 个(0.50%)——分歧全来自均时差，
  // 所以取它年内的两个极值日（2-11 约 −14.2 分、11-3 约 +16.5 分）逐分钟扫，最吃紧。
  // 全年覆盖由 bazi.test.mjs「缘主没填出生地」那一条负责，两处不重复跑一整年。
  for (const [month, day] of [[2, 11], [11, 3]]) {
    for (let k = 0; k < 1440; k++) {
      const at = { year: 2026, month, day, hour: Math.floor(k / 60), minute: k % 60 }
      const b = computeBazi(at)
      const z = computeZiwei(at)
      assert.equal(z.hourZhi, b.pillars[3].zhi, `${month}-${day} ${at.hour}:${at.minute} 缺经度时两术时支该相同`)
      assert.equal(z.trueSolar.clockHours, b.trueSolar.clockHours)
    }
  }
  // 给了经度也一样（偏西/偏东各取一个极端）
  for (const longitude of [87.62, 135]) {
    for (const [hour, minute] of [[23, 30], [0, 5], [2, 0], [22, 50], [7, 20], [12, 0]]) {
      const at = { year: 2026, month: 6, day: 10, hour, minute, longitude }
      assert.equal(computeZiwei(at).hourZhi, computeBazi(at).pillars[3].zhi, `${longitude}°E ${hour}:${minute}`)
    }
  }
})

test('真太阳时把时辰推过 23 点：晚子时进一日，农历日跟着走', () => {
  // 紫微的命宫按农历月 + 时辰安，所以跨日必须在算农历**之前**处理，不能事后补。
  // 取一个钟点在 22:5x、往东偏很多的经度，真太阳时越过 23 点。
  const east = computeZiwei({ year: 2000, month: 6, day: 10, hour: 22, minute: 50, longitude: 135 })
  if (east.trueSolar.clockHours >= 23) {
    assert.equal(east.trueSolar.shiftedDay, true, '越过 23 点该归次日')
  }
  // 无论有没有跨日，盘都要排得出来（不许因为边界抛异常）
  assert.ok(east.soulBranch && east.palaces.length === 12)
})
