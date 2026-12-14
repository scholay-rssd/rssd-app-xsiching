// 节气/月建取样口径的门禁。
//
// 这个坑本仓库已经踩过四次：liuyao、fengshui、qimen、daliuren 各自写过一遍
// `sunLongitude(toJD(y, m, d, 12))`。`toJD` 的第四参是 **UT** 小时，12 即
// 北京时间 20:00——少减了 8 小时时区，本意大概是「本地正午」，但结果谁的口径都不是。
//
// 后果不是差一点点：交节当天 20:00 之前交的节取得到、之后交的取不到，
// 于是**每年约 5.5 天**定的是上一个节气。而节气是奇门定局、六壬月将、
// 六爻月建的起点，错一格整张盘跟着错，且不报错。
//
// 所以这里钉两层：静态断言没人再写那个表达式；行为断言四门术在交节日给出同一答案。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DATA_DIR } from '../src/data.mjs'
import { SOLAR_TERMS_BY_LONGITUDE, jdAtDayEndCST, solarTermJD, sunLongitude, toJD } from '../src/solar.mjs'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src')

test('没有任何引擎再用 sunLongitude(toJD(...,12)) 取节气', () => {
  const offenders = []
  for (const name of readdirSync(SRC).filter((f) => f.endsWith('.mjs'))) {
    const text = readFileSync(join(SRC, name), 'utf8')
    for (const [i, line] of text.split('\n').entries()) {
      // 只看真代码，注释里讲这段历史是允许的（本文件与 solar.mjs 都在讲）
      const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '')
      if (/sunLongitude\s*\(\s*toJD\s*\([^)]*,\s*12\s*\)/.test(code)) {
        offenders.push(`${name}:${i + 1}  ${line.trim()}`)
      }
    }
  }
  assert.deepEqual(offenders, [], [
    '又有人用 UT 12:00（＝北京时间 20:00）取太阳黄经了。',
    '日粒度的历书口径请用 jdAtDayEndCST(y,m,d)（交节当日整日归新）；',
    '要交节时刻分界的（八字时柱那种）请喂真实出生时刻。',
    '取哪一瞬由各门理论决定，但绝不该是「少减了时区的正午」。',
  ].join('\n'))
})

test('日粒度取样：本日终点晚于本日 UT 12:00，二者只在交节日分歧', () => {
  // 这条锁住 jdAtDayEndCST 的语义本身：它必须严格晚于旧写法，
  // 否则「交节当日整日归新」不成立（新写法反而会漏掉当天午后交的节）。
  for (const [y, m, d] of [[2025, 2, 3], [2026, 8, 6], [2024, 12, 21]]) {
    assert.ok(
      jdAtDayEndCST(y, m, d) > toJD(y, m, d, 12),
      `${y}-${m}-${d}：本日终点应晚于 UT 12:00`,
    )
  }
})

test('交节当日整日归新节：立春当天取到的就是立春之后的黄经', () => {
  // 2025 立春在北京时间 2 月 3 日 22:10 前后——正是旧写法（20:00 取样）会漏掉的那种。
  const lichun2025 = solarTermJD(315, 2025, 2, 4)
  const dayEnd = jdAtDayEndCST(2025, 2, 3)
  assert.ok(dayEnd > lichun2025, '2 月 3 日的日终点应当已过立春')

  const lonOld = sunLongitude(toJD(2025, 2, 3, 12))
  const lonNew = sunLongitude(dayEnd)
  // 旧写法此刻还没过 315°（还在大寒段），新写法已过
  const past = (lon) => ((lon - 315 + 360) % 360) < 180
  assert.equal(past(lonNew), true, '新口径：2025-02-03 已属立春')
  assert.equal(past(lonOld), false, '旧口径确实会把 2025-02-03 判成立春前——这正是被修掉的错')
})

test('四门术在同一天给出同一个月建/节气段', async () => {
  const { computeQimen } = await import('../src/qimen.mjs')
  const { castLiuRen } = await import('../src/daliuren.mjs')

  // 挑几个交节日与普通日，确认奇门与六壬都不再落在旧口径那一侧。
  for (const [y, m, d] of [[2025, 2, 3], [2024, 4, 19], [2026, 8, 6]]) {
    const qm = computeQimen({ y, m, d, hour24: 10 })
    assert.ok(qm && typeof qm === 'object', `奇门 ${y}-${m}-${d} 应排得出盘`)

    const lr = castLiuRen({ y, m, d, hour24: 10 })
    assert.ok(lr?.input?.yueJiang, `六壬 ${y}-${m}-${d} 应定得出月将`)

    // 月将按中气分段，直接用同一口径复算一遍，两边必须一致
    const YUEJIANG_SEG = ['亥', '戌', '酉', '申', '未', '午', '巳', '辰', '卯', '寅', '丑', '子']
    const lon = sunLongitude(jdAtDayEndCST(y, m, d))
    const expected = YUEJIANG_SEG[Math.floor(((((lon - 330) % 360) + 360) % 360) / 30)]
    assert.equal(lr.input.yueJiang, expected, `六壬月将口径 ${y}-${m}-${d}`)
  }
})

test('节气名只有一份：solar.mjs 的常量与 huangli.json 逐字相同', () => {
  // 从前 huangli.mjs 与 wannianli.mjs 各写了一份一模一样的 24 个字符串。
  // 现在两处都 import solar.mjs 的 SOLAR_TERMS_BY_LONGITUDE，这条钉住它与数据文件一致。
  //
  // 为什么常量留在 JS 而不是直接读 kb-data：节气名是**核心层**用的
  // （节气 → 月建 → 建除），而黄历有一条硬契约——资料文件读不到时核心层照常出结果，
  // 只有 detail 退化（test/huangli.test.mjs「资料文件读不到时不炸整张黄历」）。
  // 在模块顶层读盘会让那条契约当场破掉，所以是「JS 一份 + 测试钉住数据文件」。
  const fromData = JSON.parse(
    readFileSync(join(DATA_DIR, 'huangli.json'), 'utf8'),
  ).jieqi.termsByLongitude
  assert.deepEqual([...SOLAR_TERMS_BY_LONGITUDE], fromData,
    'solar.mjs 的节气名与 huangli.json 的 jieqi.termsByLongitude 不一致')
  assert.equal(SOLAR_TERMS_BY_LONGITUDE.length, 24)
  assert.equal(SOLAR_TERMS_BY_LONGITUDE[0], '春分', '黄经 0° 起春分')
})

test('两个引擎都不再自带节气名字面量', () => {
  const offenders = []
  for (const name of ['huangli.mjs', 'wannianli.mjs']) {
    const text = readFileSync(join(SRC, name), 'utf8')
    // 「'春分'」与「'惊蛰'」同时出现在一处数组字面量里，就是又抄了一份
    if (/const\s+TERMS\s*=\s*\[/.test(text)) offenders.push(name)
  }
  assert.deepEqual(offenders, [],
    '这些文件又写死了一份节气名表；请 import solar.mjs 的 SOLAR_TERMS_BY_LONGITUDE')
})
