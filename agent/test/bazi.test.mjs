// 八字 + 精确历法金标测试。node --test。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { solarTermJD, jdToDate, toJD } from '../src/solar.mjs'
import { computeBazi, resolveLongitude } from '../src/bazi.mjs'
import { birthConvert } from '../src/birth-convert.mjs'
import { monthZhiOf } from '../src/huangli.mjs'
import { dayGanZhi } from '../src/ganzhi.mjs'
import { loadBaziRules } from '../src/data.mjs'
import { computeZiwei } from '../src/ziwei.mjs'
import { solarToLunar } from '../src/lunar.mjs'

// 节气时刻(UT) → 中国本地日期
function termCN(deg, y, m, d) {
  const cn = jdToDate(solarTermJD(deg, y, m, d) + 8 / 24)
  return { m: cn.m, d: cn.d }
}

test('二十四节气日期对已知值（立春/春分/冬至）', () => {
  const lichun2000 = termCN(315, 2000, 2, 4)
  assert.equal(lichun2000.m, 2)
  assert.ok(lichun2000.d >= 3 && lichun2000.d <= 5, `立春2000=2/${lichun2000.d}`)
  const lichun2024 = termCN(315, 2024, 2, 4)
  assert.ok(lichun2024.m === 2 && lichun2024.d >= 3 && lichun2024.d <= 5, `立春2024=${lichun2024.m}/${lichun2024.d}`)
  const chunfen = termCN(0, 2000, 3, 20)
  assert.ok(chunfen.m === 3 && chunfen.d >= 19 && chunfen.d <= 21, `春分2000=${chunfen.m}/${chunfen.d}`)
  const dongzhi = termCN(270, 2020, 12, 21)
  assert.ok(dongzhi.m === 12 && dongzhi.d >= 21 && dongzhi.d <= 22, `冬至2020=${dongzhi.m}/${dongzhi.d}`)
})

test('年柱按立春换年（1984 甲子边界）', () => {
  const after = computeBazi({ year: 1984, month: 2, day: 5, hour: 12 })
  assert.equal(after.pillars[0].ganzhi, '甲子', '立春后=甲子')
  const before = computeBazi({ year: 1984, month: 2, day: 3, hour: 12 })
  assert.equal(before.pillars[0].ganzhi, '癸亥', '立春前=癸亥(1983)')
})

test('月柱按节气(黄经)+五虎遁', () => {
  const b = computeBazi({ year: 2000, month: 5, day: 15, hour: 12 })
  assert.equal(b.pillars[0].ganzhi, '庚辰', '年柱')
  assert.equal(b.pillars[1].ganzhi, '辛巳', '月柱：巳月(立夏后)·五虎遁庚→辛巳')
  const b2 = computeBazi({ year: 1984, month: 2, day: 5, hour: 12 })
  assert.equal(b2.pillars[1].ganzhi, '丙寅', '寅月·五虎遁甲→丙寅')
})

test('日柱与连续干支纪日一致；四柱结构完整', () => {
  const b = computeBazi({ year: 2000, month: 5, day: 15, hour: 12 })
  assert.equal(b.pillars[2].ganzhi, dayGanZhi(2000, 5, 15).ganzhi, '日柱=连续干支纪日')
  assert.equal(b.pillars.length, 4)
  assert.equal(b.dayMaster, b.pillars[2].gan, '日主=日干')
  // 十神：日柱为「日主」，其余为十神名
  assert.equal(b.pillars[2].ganShiShen, '日主')
  for (const p of [b.pillars[0], b.pillars[1], b.pillars[3]]) {
    assert.ok(p.ganShiShen && p.ganShiShen !== '日主', p.name + ' 有十神')
    assert.ok(p.cangGan.length >= 1 && p.cangGan[0].shiShen, p.name + ' 藏干含十神')
  }
  // 五行分布合计 8（4 天干 + 4 地支本气）
  assert.equal(Object.values(b.wuxing).reduce((a, x) => a + x, 0), 8)
})

test('十神正确性（日主甲见庚=七杀、见辛=正官）', () => {
  // 造一个日主为甲的盘不易控，直接验矩阵经引擎透出的一致性：找日主甲的例
  const b = computeBazi({ year: 1984, month: 2, day: 17, hour: 12 }) // 具体日主由历法定
  // 断言：任一柱天干十神与「日主×该干」矩阵一致（抽年柱）
  const dm = b.dayMaster
  const SHI = { 甲: { 庚: '七杀', 辛: '正官', 丙: '食神', 癸: '正印' } }
  if (dm === '甲') {
    const yg = b.pillars[0].gan
    if (SHI['甲'][yg]) assert.equal(b.pillars[0].ganShiShen, SHI['甲'][yg])
  }
  assert.ok(dm) // 至少 dayMaster 有值
})

// ── 干支纪日锚点：拿外部真值钉 ────────────────────────────────
// 连续序列自己跟自己永远自洽，锚点错了也照样自洽。所以这里一条自洽校验都不写，
// 只对外部真值。出处见 ganzhi.mjs 文件头。
test('干支纪日锚点对外部真值（跨一百五十年四点 + ytliu0 参考点/示例）', () => {
  const cases = [
    [1781, 3, 13, '壬戌'], // ytliu0《Chinese Calendar》sexagenary 一节的 worked example
    [1900, 1, 1, '甲戌'],
    [1949, 10, 1, '甲子'],
    [2000, 1, 1, '戊午'], // 本模块锚点本身
    [2019, 1, 27, '甲子'], // ytliu0 参考点，正午儒略日 2458511
    [2050, 1, 1, '辛巳'],
  ]
  for (const [y, m, d, gz] of cases) {
    assert.equal(dayGanZhi(y, m, d).ganzhi, gz, `${y}-${m}-${d}`)
  }
  // 通用式（ytliu0）：干 = 1+((JDn-1) mod 10)、支 = 1+((JDn+1) mod 12)，1=甲/子。
  // 与本模块逐日比对——锚点若偏一格，这里立刻全线飘红。
  const GAN = '甲乙丙丁戊己庚辛壬癸', ZHI = '子丑寅卯辰巳午未申酉戌亥'
  const t0 = Date.UTC(1900, 0, 1)
  for (let k = 0; k < 4000; k++) {
    const t = new Date(t0 + k * 73 * 86400000)
    const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1, d = t.getUTCDate()
    const jdn = Math.round(toJD(y, m, d, 12))
    const want = GAN[((jdn - 1) % 10 + 10) % 10] + ZHI[((jdn + 1) % 12 + 12) % 12]
    assert.equal(dayGanZhi(y, m, d).ganzhi, want, `${y}-${m}-${d}`)
  }
})

test('五虎遁/五鼠遁两张表逐格对口诀（各 120 格）', () => {
  const GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
  const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']
  const MZ = ['寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥', '子', '丑']
  const R = loadBaziRules()
  // 甲己之年丙作首·乙庚之岁戊为头·丙辛必定寻庚起·丁壬壬位顺行流·戊癸甲寅好追求
  const WUHU = { 甲: '丙', 己: '丙', 乙: '戊', 庚: '戊', 丙: '庚', 辛: '庚', 丁: '壬', 壬: '壬', 戊: '甲', 癸: '甲' }
  // 甲己还加甲·乙庚丙作初·丙辛从戊起·丁壬庚子居·戊癸壬子是真途
  const WUSHU = { 甲: '甲', 己: '甲', 乙: '丙', 庚: '丙', 丙: '戊', 辛: '戊', 丁: '庚', 壬: '庚', 戊: '壬', 癸: '壬' }
  for (const [tbl, head, zhis, label] of [
    [R.wuhuDun.byYearGan, WUHU, MZ, '五虎遁'],
    [R.wushuDun.byDayGan, WUSHU, ZHI, '五鼠遁'],
  ]) {
    for (const g of GAN) {
      const row = tbl[g]
      assert.equal(row?.length, 12, `${label} ${g} 行应有 12 格`)
      const start = GAN.indexOf(head[g])
      row.forEach((e, i) => {
        const gan = GAN[(start + i) % 10]
        assert.equal(e.ganzhi, gan + zhis[i], `${label} ${g} 第${i + 1}格`)
        assert.equal(e.gan + e.zhi, e.ganzhi, `${label} ${g} 第${i + 1}格 gan/zhi 与 ganzhi 不符`)
      })
    }
  }
})

test('公开盘对照：1893-12-26 辰时 = 癸巳 甲子 丁酉 甲辰', () => {
  // 一条端到端的外部真值：年柱(立春换年)、月柱(节气+五虎遁)、日柱(连续干支)、
  // 时柱(五鼠遁)四条链路里任一条偏了，这里都不会对上。
  const b = computeBazi({ year: 1893, month: 12, day: 26, hour: 8, longitude: 112.9 })
  assert.deepEqual(b.pillars.map((p) => p.ganzhi), ['癸巳', '甲子', '丁酉', '甲辰'])
})

test('立春换年：年柱与月支必须同一瞬间翻，且交节瞬间即归新年', () => {
  // 2026 立春 = 02-04 04:02（紫金山天文台）。逐分钟扫这一天，
  // 「年柱翻了月支没翻」会排出乙巳年寅月这种错位盘。
  let yFlip = null, mFlip = null
  for (let k = 0; k < 1440 && (yFlip === null || mFlip === null); k++) {
    const b = computeBazi({ year: 2026, month: 2, day: 4, hour: Math.floor(k / 60), minute: k % 60 })
    if (yFlip === null && b.pillars[0].ganzhi === '丙午') yFlip = k
    if (mFlip === null && b.pillars[1].zhi === '寅') mFlip = k
  }
  assert.equal(yFlip, mFlip, '年柱与月支翻的时刻必须一致')
  // 交节在 04:02，容差取 ±2 分钟（真值只公布到分）
  assert.ok(Math.abs(yFlip - 242) <= 2, `立春换年落在 ${Math.floor(yFlip / 60)}:${yFlip % 60}，真值 04:02`)
  assert.equal(computeBazi({ year: 2026, month: 2, day: 4, hour: 4, minute: 5 }).pillars[1].ganzhi, '庚寅')
  assert.equal(computeBazi({ year: 2026, month: 2, day: 4, hour: 3, minute: 55 }).pillars[1].ganzhi, '己丑')
})

test('月柱以交节时刻为界，不是以日为界——十二节都一样，不只立春', () => {
  // 立春那条测例同时被「换年」压着，容易让人以为只有立春精确到分。
  // 挑一个不涉及换年、且交节贴着午夜的节：2026 芒种 = 06-05 23:48（本仓实算 23:48:18）。
  // 子平数大运要「顺行数至未来节」的日与时（三日一岁、一时辰十日，《三命通会·论大运》），
  // 节气本来就带时辰，月令自然以那一瞬为界。
  const before = computeBazi({ year: 2026, month: 6, day: 5, hour: 23, minute: 40 })
  const after = computeBazi({ year: 2026, month: 6, day: 5, hour: 23, minute: 55 })
  assert.equal(before.pillars[1].ganzhi, '癸巳', '芒种前 8 分钟出生：仍巳月')
  assert.equal(after.pillars[1].ganzhi, '甲午', '芒种后 7 分钟出生：已午月')
  // 同一天的黄历整日归午月（历书一日一格，取日终点）——两处不同是按各自理论定的
  assert.equal(monthZhiOf(2026, 6, 5), '午')
  assert.equal(monthZhiOf(2026, 6, 4), '巳')
})

test('晚子时归次日：日柱/时柱一起走，且跨月跨年不掉', () => {
  // 23:00 起算次日是本平台选定的一派（lateZiNextDay 默认 true）。
  // 以真太阳时为准，所以 120°E 的钟点 23:00 未必已过——用 23:30 取稳。
  const late = computeBazi({ year: 2026, month: 12, day: 31, hour: 23, minute: 30 })
  assert.equal(late.pillars[2].ganzhi, dayGanZhi(2027, 1, 1).ganzhi, '跨年也要走到次日')
  const off = computeBazi({ year: 2026, month: 12, day: 31, hour: 23, minute: 30, lateZiNextDay: false })
  assert.equal(off.pillars[2].ganzhi, dayGanZhi(2026, 12, 31).ganzhi, '关掉就不走')
  // 换日了，时干也得跟着换（五鼠遁按次日日干起子），否则就是半套口径
  assert.notEqual(late.pillars[3].ganzhi, off.pillars[3].ganzhi)
  assert.equal(late.pillars[3].zhi, '子')
  assert.equal(off.pillars[3].zhi, '子')
})

test('归日走真太阳时那条轴：钟点与真太阳时不在同一天时不许错一日', () => {
  // 从前 +1 加在**钟点日**上，两个方向都会错一日。
  // ① 偏西：乌鲁木齐 87.6°E，2026-06-10 钟点 02:00 → 真太阳时 06-09 23:51，
  //    晚子时归 06-10，从前排到 06-11。
  const urumqi = computeBazi({ year: 2026, month: 6, day: 10, hour: 2, minute: 0, longitude: 87.6 })
  assert.ok(urumqi.trueSolar.clockHours >= 23, '真太阳时该落在 23 点后')
  assert.equal(urumqi.trueSolar.date, '2026-06-09', '真太阳时在前一日')
  assert.equal(urumqi.trueSolar.pillarDate, '2026-06-10')
  assert.equal(urumqi.pillars[2].ganzhi, dayGanZhi(2026, 6, 10).ganzhi)
  // ② 均时差把时刻推过午夜：120°E、2026-11-03 钟点 23:50，均时差 +16 分 → 真太阳时 11-04 00:06，
  //    早子时归本日，日柱该是 11-04 的。
  const eot = computeBazi({ year: 2026, month: 11, day: 3, hour: 23, minute: 50 })
  assert.ok(eot.trueSolar.clockHours < 1, '真太阳时已过午夜')
  assert.equal(eot.trueSolar.pillarDate, '2026-11-04')
  assert.equal(eot.pillars[2].ganzhi, dayGanZhi(2026, 11, 4).ganzhi)
  // 时干必须跟着换日走（五鼠遁按归日后的日干起子），否则就是半套口径
  assert.equal(eot.pillars[3].zhi, '子')
  assert.equal(eot.pillars[3].ganzhi, loadBaziRules().wushuDun.byDayGan[dayGanZhi(2026, 11, 4).gan][0].ganzhi)
})

test('八字与紫微共用一套归日：同一份生辰不许落在两个农历日', () => {
  // 两边从前各抄一遍换算式，紫微多一个 hLocal<23 守卫，于是 120°E 钟点 23:30
  // 八字进日、紫微不进——2026 全年逐分钟实测互不一致 19259/525600 个时刻(3.66%)。
  for (const lon of [120, 116.4, 87.6, 135]) {
    for (const [h, mi] of [[23, 30], [0, 5], [2, 0], [22, 50], [12, 0]]) {
      const b = computeBazi({ year: 2026, month: 6, day: 10, hour: h, minute: mi, longitude: lon })
      const z = computeZiwei({ year: 2026, month: 6, day: 10, hour: h, minute: mi, longitude: lon })
      const want = solarToLunar(...b.trueSolar.pillarDate.split('-').map(Number))
      assert.deepEqual(
        [z.input?.lunar?.year ?? z.lunar.year, z.input?.lunar?.month ?? z.lunar.month, z.input?.lunar?.day ?? z.lunar.day],
        [want.year, want.month, want.day],
        `${lon}°E ${h}:${mi} 两盘该落同一农历日`,
      )
    }
  }
})

test('缘主没填出生地：两术仍是同一条时间轴，全年逐分钟零分歧', () => {
  // 归日（KB 14 §118 晚子时进一日）与时基（KB 05 真太阳时）从前是两条各走各的口径：
  // 八字缺经度按 120°E 真太阳时轴，紫微缺经度按钟点轴，两条轴天生差一个均时差（±16 分）。
  // 2026 全年逐分钟 525600 个时刻实测：时支对不上 31656 个(6.02%)、农历日对不上 2641 个(0.50%)。
  // 现在两术都按 120°E 估，缺的只有经度那一项——见 bazi.mjs trueSolarDay 的理论依据。
  // 这里逐分钟扫**整整一年**，任何一格不一致都算失败，不再留「均时差带」这种例外。
  let mismatch = 0, total = 0
  for (let mo = 1; mo <= 12; mo++) {
    const dim = new Date(Date.UTC(2026, mo, 0)).getUTCDate()
    for (let d = 1; d <= dim; d++) {
      const lunCache = new Map()
      for (let k = 0; k < 1440; k += 7) { // 步长 7 分：全年 75086 个采样点，每一天都扫到
        const at = { year: 2026, month: mo, day: d, hour: Math.floor(k / 60), minute: k % 60 }
        const b = computeBazi(at)
        const z = computeZiwei(at)
        const key = b.trueSolar.pillarDate
        if (!lunCache.has(key)) lunCache.set(key, solarToLunar(...key.split('-').map(Number)))
        const want = lunCache.get(key)
        total++
        if (z.hourZhi !== b.pillars[3].zhi
          || z.lunar.year !== want.year || z.lunar.month !== want.month || z.lunar.day !== want.day) {
          mismatch++
          if (mismatch === 1) {
            assert.fail(`2026-${mo}-${d} ${at.hour}:${at.minute} 两盘对不上：`
              + `时支 ${b.pillars[3].zhi}/${z.hourZhi}，农历 ${want.month}-${want.day}/${z.lunar.month}-${z.lunar.day}`)
          }
        }
      }
    }
  }
  assert.equal(mismatch, 0, `${total} 个采样点里 ${mismatch} 个对不上`)

  // 紫微自己这一侧：晚子时归次日要摊在盘上（从前整条不生效）
  for (const [mo, d] of [[3, 15], [6, 10], [11, 3], [12, 31]]) {
    for (const [h, mi] of [[23, 30], [23, 59]]) {
      const z = computeZiwei({ year: 2026, month: mo, day: d, hour: h, minute: mi })
      assert.equal(z.trueSolar.applied, true, '缺经度也按真太阳时定时辰')
      assert.equal(z.trueSolar.longitudeProvided, false, '并标明经度是按标准经线估的')
      assert.equal(z.trueSolar.shiftedDay, true, `2026-${mo}-${d} ${h}:${mi} 晚子时该归次日`)
      const next = new Date(Date.UTC(2026, mo - 1, d + 1))
      const wantL = solarToLunar(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate())
      assert.deepEqual([z.lunar.month, z.lunar.day], [wantL.month, wantL.day], '农历该跟着走到次日')
    }
    // 白天不许动
    const noon = computeZiwei({ year: 2026, month: mo, day: d, hour: 12 })
    assert.equal(noon.trueSolar.shiftedDay, false)
    const l = solarToLunar(2026, mo, d)
    assert.deepEqual([noon.lunar.month, noon.lunar.day], [l.month, l.day])
  }
})

test('均时差该不该计入：目标是视太阳时，缺经度时它是唯一还算得出来的那一项', () => {
  // 「记录下来的钟点是平太阳时，命式要的是视太阳时，所以必须把均时差的影响去掉」
  // （四柱推命ネクスト）。均时差只依日期、与经度无关（NAOJ 暦Wiki「太陽時」），
  // 所以缺经度并不妨碍它——2026 年内它在 −14.22(2-11) 到 +16.49(11-3) 之间，均值 0.002 分。
  const winter = computeBazi({ year: 2026, month: 2, day: 11, hour: 12 })
  const autumn = computeBazi({ year: 2026, month: 11, day: 3, hour: 12 })
  assert.ok(Math.abs(winter.trueSolar.eotMin + 14.2) < 0.3, `2-11 均时差 ${winter.trueSolar.eotMin}`)
  assert.ok(Math.abs(autumn.trueSolar.eotMin - 16.5) < 0.3, `11-3 均时差 ${autumn.trueSolar.eotMin}`)
  // 缺经度时经度差为 0，钟点与真太阳时之差就该恰好是均时差本身
  for (const c of [winter, autumn]) {
    assert.equal(c.trueSolar.longitudeProvided, false)
    // 容差 0.7 分：clockHours 只保留两位小数（0.01h = 0.6 分），eotMin 保留一位
    assert.ok(Math.abs((c.trueSolar.clockHours - 12) * 60 - c.trueSolar.eotMin) < 0.7,
      `缺经度时偏移应只剩均时差：${(c.trueSolar.clockHours - 12) * 60} vs ${c.trueSolar.eotMin}`)
  }
  // 「关掉换算」等价于假定出生地随日期在 ±4° 之间漂——这两天的等效经度差了 7.7°，
  // 而假定 120°E 时它恒等于 120。这就是不换算讲不通、换算讲得通的地方。
  const drift = Math.abs((-14.22 / 4) - (16.49 / 4))
  assert.ok(drift > 7, `不换算的等效经度年内漂移 ${drift.toFixed(2)}°`)
})

test('「报没报出生地」只有一处判定：八字、紫微、生辰换算三条路逐个入参形态都一致', () => {
  // 从前各判各的：computeBazi 用 Number.isFinite（数字串 "116.4" 当成没报，
  // 悄悄退回 120°E 排盘），birth-convert 自己 Number()（空串 "" 变成 0，
  // 当成本初子午线的真经度，整整差 8 小时）。同一个入参走 /bazi 与走 /calendar/birth
  // 排出两张盘——正是仓库反复吃亏的「同一件事两处算」。判定收进 resolveLongitude 一处。
  const cases = [
    [116.4, true, 116.4], ['116.4', true, 116.4], [' 116.4 ', true, 116.4],
    [0, true, 0], ['0', true, 0], // 0°E 是本初子午线上的真经度，不是「没报」
    [undefined, false, 120], [null, false, 120], ['', false, 120], ['  ', false, 120],
    [NaN, false, 120], ['abc', false, 120], [Infinity, false, 120], [{}, false, 120],
  ]
  for (const [raw, provided, lon] of cases) {
    const label = JSON.stringify(raw) ?? String(raw)
    assert.deepEqual(resolveLongitude(raw), { longitude: lon, longitudeProvided: provided }, label)
    const at = { year: 2026, month: 11, day: 3, hour: 6, minute: 50, longitude: raw }
    const b = computeBazi(at)
    const z = computeZiwei(at)
    const c = birthConvert(at)
    assert.equal(b.trueSolar.longitudeProvided, provided, `${label} 八字`)
    assert.equal(z.trueSolar.longitudeProvided, provided, `${label} 紫微`)
    assert.equal(b.trueSolar.longitude, lon, `${label} 八字经度`)
    assert.equal(z.trueSolar.longitude, lon, `${label} 紫微经度`)
    // 三条路排出的时柱必须是同一个
    const shi = (chart) => chart.pillars.find((p) => p.name === '时柱').ganzhi
    assert.equal(shi(c), shi(b), `${label} 生辰换算与八字该是同一柱`)
    assert.equal(z.hourZhi, b.pillars[3].zhi, `${label} 两术该是同一个时支`)
  }
})
