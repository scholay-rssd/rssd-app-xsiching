// 黄历引擎金标测试——node --test。
// 建除十二神逻辑（建=日支合月建、破=日支冲月建）、精确月建、宜忌表完备性、与日柱链路自洽。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { jianChuOf, monthZhiOf, jieqiOf, huangliDay, JIANCHU } from '../src/huangli.mjs'
import { huangliMonth } from '../src/wannianli.mjs'
import { computeBazi } from '../src/bazi.mjs'
import { yearPillar } from '../src/huangli-detail.mjs'
import { loadGanzhi, loadHuangli } from '../src/data.mjs'

test('建除星：日支==月建为「建」，其后顺推', () => {
  assert.equal(jianChuOf('寅', '寅'), '建') // 寅月寅日
  assert.equal(jianChuOf('卯', '寅'), '除')
  assert.equal(jianChuOf('辰', '寅'), '满')
  assert.equal(jianChuOf('丑', '寅'), '闭') // 建前一位
})

test('破日=日支冲月建（寅月申日为破）', () => {
  assert.equal(jianChuOf('申', '寅'), '破') // 申冲寅
  assert.equal(jianChuOf('子', '午'), '破') // 子冲午
})

test('月建按太阳视黄经精确判定', () => {
  // 月建改按太阳视黄经精确判定（原来是一张写死公历日期的近似表，
  // 自称「仅占位」，而历法层 solar.mjs 早就就位并被 bazi/wannianli 用着了）。
  // 精确算法要带年份——交节日期逐年漂移，这正是近似表错的地方。
  assert.equal(monthZhiOf(2026, 2, 4), '寅') // 立春当日起寅月
  assert.equal(monthZhiOf(2026, 2, 3), '丑') // 立春前一日仍丑月
  assert.equal(monthZhiOf(2026, 7, 14), '未') // 小暑后立秋前
  assert.equal(monthZhiOf(2026, 8, 8), '申') // 立秋起申月
  assert.equal(monthZhiOf(2026, 1, 1), '子') // 小寒前属子月
})

test('交节当日整日归新月——哪怕节交在 23:48（历书口径，非我们自选）', () => {
  // 市面三家做法的分歧点，说穿了就是在交节这一天取哪个时刻的黄经：
  // 24:00(整日归新月) / 12:00(正午分界) / 00:00(次日才换月)。
  // 挑交节时刻靠近午夜两端的样本，三家才分得开。
  //
  // 2026 芒种 = 06-05 23:48（本仓 solar.mjs 实算 23:48:18）。差 12 分钟就到次日，
  // 「正午分界」和「次日换月」都会把 06-05 留在巳月。印本黄历不是这样：
  // 老黄历 06-04 己酉日「定」·癸巳月、06-05 庚戌日「定」·甲午月——月柱在交节当日就翻了。
  assert.equal(monthZhiOf(2026, 6, 5), '午', '芒种当日(23:48交节)整日归午月')
  assert.equal(monthZhiOf(2026, 6, 4), '巳', '芒种前一日仍巳月')
  // 另一端：2020 大雪 = 12-07 00:09，交节几乎贴着零点。
  assert.equal(monthZhiOf(2020, 12, 7), '子', '大雪当日(00:09交节)归子月')
  assert.equal(monthZhiOf(2020, 12, 6), '亥', '大雪前一日仍亥月')
  // 下午交节的一组，单独把「正午分界」钉死（2020 立春 = 02-04 17:03）
  assert.equal(monthZhiOf(2020, 2, 4), '寅', '立春当日(17:03交节)整日归寅月，不按正午切')
})

test('「每月交节则叠两值日」——交节当日与前一日同值，其余日子逐日顺推', () => {
  // 《协纪辨方书》卷四引《历书》：「历家以建、除、满、平、定、执、破、危、成、收、
  // 开、闭凡十二日，周而复始，观所值以定吉凶。每月交节则叠两值日。」
  // 这是一道能反推边界的算术题：建除 = 日支 − 月建，日支天天 +1；换月时月建也 +1，
  // 两个 +1 抵消，新月头一日必与前一日同值。重复落在交节日 ⇔ 交节当日已归新月。
  // 所以这条断言与上一条其实是同一件事的两种说法，一起钉住才不会被单点改动绕过。
  const dayOf = (t) => huangliDay({ year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() })
  let dup = 0
  for (let i = 0; i < 365; i++) {
    const cur = new Date(Date.UTC(2026, 0, 1 + i))
    const prev = new Date(Date.UTC(2026, 0, i))
    const a = dayOf(prev), b = dayOf(cur)
    const iso = b.date
    if (a.monthZhi !== b.monthZhi) {
      assert.equal(b.jianChu, a.jianChu, `${iso} 换月首日应叠前一日之值`)
      assert.ok(b.isTermDay, `${iso} 换月只发生在交节日`)
      dup++
    } else {
      const step = (JIANCHU.indexOf(b.jianChu) - JIANCHU.indexOf(a.jianChu) + 12) % 12
      assert.equal(step, 1, `${iso} 非换月日应顺推一位`)
    }
  }
  assert.equal(dup, 12, '一年恰好换月 12 次——换月的是十二「节」，十二「气」不换')
})

test('宜忌表 12 建除星完备（各有吉凶/宜/忌）', () => {
  assert.equal(JIANCHU.length, 12)
  // 子月配 12 日支 → 恰好覆盖 12 建除星（(di-0)mod12 = di）
  const DZ = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']
  const GZ = ['甲子', '乙丑', '丙寅', '丁卯', '戊辰', '己巳', '庚午', '辛未', '壬申', '癸酉', '甲戌', '乙亥']
  const seen = new Set()
  for (let di = 0; di < 12; di++) {
    const h = huangliDay({ year: 2026, month: 1, day: 15, monthZhi: '子', dayGanzhi: GZ[di] })
    assert.equal(h.jianChu, jianChuOf(DZ[di], '子'))
    assert.ok(h.yi.length > 0 && h.ji.length > 0, h.jianChu + ' 有宜有忌')
    assert.ok(h.luck, h.jianChu + ' 有吉凶')
    seen.add(h.jianChu)
  }
  assert.equal(seen.size, 12, '12 建除星全覆盖')
})

test('端到端：日柱链路自洽（2026-07-14 = 己丑日，未月 → 破日）', () => {
  const h = huangliDay({ year: 2026, month: 7, day: 14 })
  assert.equal(h.dayGanzhi, '己丑')
  assert.equal(h.monthZhi, '未')
  assert.equal(h.monthZhiSource, 'exact', '不给月建时由节气算出，不再是近似表')
  // 丑支 vs 未建：(丑1 - 未7) mod12 = 6 → 破
  assert.equal(h.jianChu, '破')
  assert.equal(h.luck, '大凶')
})

test('调用方显式给月建时标 caller，并照它算', () => {
  const h = huangliDay({ year: 2026, month: 7, day: 14, monthZhi: '午' })
  assert.equal(h.monthZhiSource, 'caller')
  assert.equal(h.jianChu, jianChuOf('丑', '午'))
})

test('只给日干支、推不出月建时报错，不猜一个', () => {
  // 从前会退回近似表按「当前公历月日」猜一个月建——而那和这张旧盘的日期无关
  assert.throws(() => huangliDay({ dayGanzhi: '己丑' }), /月建/)
  // 显式补上月建就能回放
  assert.equal(huangliDay({ dayGanzhi: '己丑', monthZhi: '未' }).jianChu, '破')
})

test('八字按交节时刻分月、黄历按日分月——同一天两处不同是按理论定的，不是漏改', () => {
  // 2026 立春 = 02-04 04:02。这一天缘主会同时看到八字盘和当日黄历，两处必然对不上：
  //   · 子平：月令附着在生辰那一瞬，04:02 前生仍属丑月（起大运要数到「未来节」的日与时，
  //     三日折一岁、一时辰折十日，节气不带时辰这套折算落不了地）
  //   · 历书：建除一日一格，交节当日整日归寅月（「每月交节则叠两值日」）
  const early = computeBazi({ year: 2026, month: 2, day: 4, hour: 3, minute: 0 })
  const late = computeBazi({ year: 2026, month: 2, day: 4, hour: 5, minute: 0 })
  assert.equal(early.pillars[1].zhi, '丑', '交节前一小时出生：月支仍丑')
  assert.equal(late.pillars[1].zhi, '寅', '交节后一小时出生：月支已寅')
  assert.equal(early.pillars[0].ganzhi, '乙巳', '年柱同步：立春前仍乙巳')
  assert.equal(late.pillars[0].ganzhi, '丙午')
  // 而黄历这一整天都是寅月——两边故意不同
  assert.equal(monthZhiOf(2026, 2, 4), '寅')
  assert.equal(huangliDay({ year: 2026, month: 2, day: 4 }).monthZhi, '寅')
})

test('日视图与月视图对节气的判定必须一致', () => {
  // 同一件事从前在三处各算一遍、口径还不同：引擎黄历一张近似表、后端道行一张、
  // 前端老黄历又一张。三处都按固定公历日期切，逐年漂移，
  // 于是同一天在月视图和日视图上可能显示不同的节气。
  // 现在只有一处真源（solar.mjs 定气），这条钉住两个视图不再分家。
  let checked = 0
  for (const [y, m] of [[2025, 7], [2026, 2], [2027, 11], [2028, 7]]) {
    for (const cell of huangliMonth({ year: y, month: m }).days) {
      const [Y, M, D] = cell.date.split('-').map(Number)
      const j = jieqiOf(Y, M, D)
      assert.equal(Boolean(cell.jieqi), j.isTermDay, `${cell.date} 交节判定不一致`)
      if (cell.jieqi) assert.equal(cell.jieqi, j.term, `${cell.date} 节气名不一致`)
      checked += 1
    }
  }
  assert.ok(checked > 100)
})

test('节气交节日逐年漂移——这正是近似表错的地方', () => {
  // 近似表把小暑写死在 7/7。真实交节日会移动：
  const days = [2025, 2026, 2027, 2028].map((y) => (
    [6, 7, 8].find((d) => jieqiOf(y, 7, d).isTermDay && jieqiOf(y, 7, d).term === '小暑')
  ))
  assert.ok(new Set(days).size > 1, `小暑不该年年落在同一天：${days}`)
})

test('月建与节气同源——交节日不会出现「大寒·寅月」这种自相矛盾', () => {
  for (const y of [2025, 2026, 2027, 2028]) {
    for (const d of [3, 4, 5]) {
      const h = huangliDay({ year: y, month: 2, day: d })
      // 立春那天：节气是立春，月建就该是寅
      if (h.jieqi === '立春') assert.equal(h.monthZhi, '寅', `${y}-2-${d}`)
      if (h.monthZhi === '丑') assert.notEqual(h.jieqi, '立春', `${y}-2-${d}`)
    }
  }
})

// ── 丰富层（detail）──────────────────────────────────────────
// 这一层的资料在 docs/knowledge-base/data/huangli.json。此前黄历是十三术里
// 唯一把表写死在代码里的，引擎自己的注释也写着「暂不含值神/二十八宿/神煞（后续）」。

test('detail 默认不开：月视图逐日调三十次，不该每次都算农历与交节', () => {
  const plain = huangliDay({ year: 2026, month: 2, day: 17 })
  assert.equal(plain.detail, undefined)
  // 核心层字段一个都不能少——前端老黄历页、图鉴建除点亮、签到都在读它们
  for (const k of ['dayGanzhi', 'monthZhi', 'jieqi', 'isTermDay', 'jianChu', 'luck', 'yi', 'ji']) {
    assert.ok(k in plain, `核心层缺字段 ${k}`)
  }
})

test('干支三柱：年柱立春换年、月柱五虎遁、时辰十二格', () => {
  const d = huangliDay({ year: 2026, month: 2, day: 17, detail: true }).detail
  assert.equal(d.ganzhi.day, '壬戌')
  assert.equal(d.ganzhi.year, '丙午')   // 2026 已过立春
  assert.equal(d.ganzhi.month, '庚寅')  // 丙年寅月 → 庚寅（五虎遁）
  assert.equal(d.shengxiao, '马')
  assert.equal(d.ganzhi.shichen.length, 12)
  assert.equal(d.ganzhi.shichen[0].name, '子时')
  assert.equal(d.ganzhi.shichen[0].ganzhi, '庚子') // 壬日子时起庚子（五鼠遁）

  // 立春**之前**仍算上一年：这正是年柱与元旦/正月初一都不同的地方
  const before = huangliDay({ year: 2026, month: 1, day: 20, detail: true }).detail
  assert.equal(before.ganzhi.year, '乙巳')
})

test('年柱与月建同源——立春当日不会出现「年柱慢一年、月建已翻寅」', () => {
  // 年柱与月建从前各拿各的参考时刻（正午 vs 本日终点）。立春落在正午之后那些年，
  // 月建已翻寅、年柱还停在去年，五虎遁一查就排出去年的正月——干支合法，但错一整年。
  // 1950–2060 的 111 个立春里有 55 个落在正午之后，这条曾经错 55 次。
  let checked = 0
  for (let y = 1950; y <= 2060; y++) {
    for (const d of [3, 4, 5]) {
      if (monthZhiOf(y, 2, d) !== '寅') continue
      // 已进寅月 = 已过立春，年柱必须已经是新一年
      assert.equal(yearPillar(y, 2, d).pillarYear, y, `${y}-02-${d} 已是寅月，年柱却还在 ${yearPillar(y, 2, d).pillarYear}`)
      checked++
    }
  }
  assert.ok(checked >= 111, `应覆盖每年至少一天，实到 ${checked}`)
})

test('三柱对权威万年历（含立春 22:57 那天的换年边界）', () => {
  // 2021-02-03 立春 22:57：整日归新年，与印本黄历一致（改动前这天出「庚子 戊寅」）
  const cases = [
    [2021, 2, 3, '辛丑', '庚寅', '壬午'],
    [2021, 2, 4, '辛丑', '庚寅', '癸未'],
    [2000, 1, 1, '己卯', '丙子', '戊午'],
    [1949, 10, 1, '己丑', '癸酉', '甲子'],
    [2050, 1, 1, '己巳', '丙子', '辛巳'],
  ]
  for (const [y, m, d, yy, mm, dd] of cases) {
    const g = huangliDay({ year: y, month: m, day: d, detail: true }).detail.ganzhi
    assert.deepEqual([g.year, g.month, g.day], [yy, mm, dd], `${y}-${m}-${d}`)
  }
})

test('子时那一格标的是前日 23:00 起——与八字的晚子时归次日对得上', () => {
  const zi = huangliDay({ year: 2026, month: 8, day: 5, detail: true }).detail.ganzhi.shichen[0]
  assert.equal(zi.range, '前日23:00–00:59')
  // 该格干支 = 五鼠遁(本日日干)[子]；覆盖窗口内的两个时刻，八字排出来必须是同一柱
  for (const [y, m, d, hh, mi] of [[2026, 8, 4, 23, 30], [2026, 8, 5, 0, 30]]) {
    const b = computeBazi({ year: y, month: m, day: d, hour: hh, minute: mi })
    assert.equal(b.pillars[3].ganzhi, zi.ganzhi, `${y}-${m}-${d} ${hh}:${mi} 时柱`)
    assert.equal(b.pillars[2].ganzhi, huangliDay({ year: 2026, month: 8, day: 5 }).dayGanzhi, '日柱也该是 8/5 那天')
  }
  // 十二格首尾相接盖满二十四小时：亥时收在 22:59
  const table = huangliDay({ year: 2026, month: 8, day: 5, detail: true }).detail.ganzhi.shichen
  assert.equal(table[11].range, '21:00–22:59')
})

test('节气：交节时刻精确到分，且跨年取到正确的一次', () => {
  const lichun = huangliDay({ year: 2026, month: 2, day: 4, detail: true }).detail.jieqiInfo
  assert.equal(lichun.current, '立春')
  assert.equal(lichun.isTermDay, true)
  // 交节当日的「本次交节」必须是今天，不能因为交节在 03:55 而落到去年
  assert.equal(lichun.currentAt.date, '2026-02-04')

  // 跨年：12 月下旬的下一个节气在次年
  const yearEnd = huangliDay({ year: 2025, month: 12, day: 25, detail: true }).detail.jieqiInfo
  assert.equal(yearEnd.current, '冬至')
  assert.equal(yearEnd.next.name, '小寒')
  assert.equal(yearEnd.next.date.slice(0, 4), '2026')

  // 资料字段随节气一起给出来，前端不必再自己配一张表
  assert.equal(lichun.sunLongitude, 315)
  assert.ok(Array.isArray(lichun.phenology) && lichun.phenology.length === 3)
})

test('节日：公历/农历/除夕三条路都认', () => {
  const chunjie = huangliDay({ year: 2026, month: 2, day: 17, detail: true }).detail
  assert.ok(chunjie.festivals.some((f) => f.name === '春节'))
  assert.equal(chunjie.lunar.full, '正月初一')

  const chuxi = huangliDay({ year: 2026, month: 2, day: 16, detail: true }).detail
  assert.ok(chuxi.festivals.some((f) => f.name === '除夕'), '除夕靠「次日是正月初一」判定')

  const guoqing = huangliDay({ year: 2026, month: 10, day: 1, detail: true }).detail
  assert.ok(guoqing.festivals.some((f) => f.name === '国庆节'))
})

test('二十八宿值日与七曜自洽：同一星期几必是同一五行', () => {
  // 这是二十八宿轮转最硬的一道自校验——错一位，整周的五行就对不上星期
  const byWeekday = {}
  for (let i = 0; i < 21; i += 1) {
    const t = new Date(Date.UTC(2026, 7, 5 + i))
    const r = huangliDay({
      year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), detail: true,
    })
    const wd = t.getUTCDay()
    byWeekday[wd] ??= r.detail.xiu.element
    assert.equal(r.detail.xiu.element, byWeekday[wd],
      `星期${wd} 的宿五行应恒定，${t.toISOString().slice(0, 10)} 却是 ${r.detail.xiu.element}`)
  }
  // 锚点日 2026-08-05（星期三）为壁水貐
  const anchor = huangliDay({ year: 2026, month: 8, day: 5, detail: true }).detail
  assert.equal(anchor.xiu.fullName, '壁水貐')
  assert.equal(anchor.xiu.element, '水')
})

test('值神按闭式落位，冲煞为对宫且煞方合三合口诀', () => {
  const d = huangliDay({ year: 2026, month: 2, day: 17, detail: true }).detail
  assert.ok(d.zhishen && d.zhishen.name, '值神不能空')
  assert.ok(['黄道吉神', '黑道凶神'].includes(d.zhishen.type))

  // 壬戌日：冲辰（对宫，相隔六位）、戌属寅午戌 → 煞北
  assert.equal(d.chongsha.chongZhi, '辰')
  assert.equal(d.chongsha.shaDirection, '北')

  // 彭祖百忌：日柱天干一条、地支一条
  assert.equal(d.pengzu.length, 2)
  assert.ok(d.pengzu[0].text.startsWith('壬'))
  assert.ok(d.pengzu[1].text.startsWith('戌'))
})

test('术数表与代码里的同一张表不许各走各的——冲煞兜底、二十八宿序', () => {
  // 这仓库反复吃过「同一件事算两遍、口径还不同」的亏，这里钉两处已经存在的双份：
  // ① chongshaOf 在数据表缺行时会用代码里那份三合口诀兜底，平时是死代码，
  //    一旦有人只改 huangli.json 的 chongsha，兜底就悄悄换成另一套口径；
  // ② xiuOf 按 order[idx] 取名后再去 xiu[] 查详情，查不到就退回 xiu[idx]——
  //    order 与 xiu[] 的顺序一旦分家，值宿的名字与它的七曜/吉凶会对不上号，
  //    而这种错每天都自洽，测「今天有值宿」是测不出来的。
  const h = loadHuangli()
  const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']
  const SANHE = { 申: '南', 子: '南', 辰: '南', 巳: '东', 酉: '东', 丑: '东',
                  寅: '北', 午: '北', 戌: '北', 亥: '西', 卯: '西', 未: '西' }
  assert.equal(h.chongsha.length, 12)
  for (const row of h.chongsha) {
    const i = ZHI.indexOf(row.dayZhi)
    assert.equal(row.chongZhi, ZHI[(i + 6) % 12], `${row.dayZhi} 冲支应为对宫`)
    assert.equal(row.shaDirection, SANHE[row.dayZhi], `${row.dayZhi} 煞方应合三合口诀`)
  }

  const block = h.shen.ershibaXiu
  assert.deepEqual(block.xiu.map((x) => x.name), block.order,
    'xiu[] 的顺序必须与 order 逐位相同，否则 xiuOf 的兜底会张冠李戴')
  // 七曜按「木金土日月火水」四轮循环，这正是 28 = 4×7 让值宿与星期一一对应的由来
  const YAO = ['木', '金', '土', '日', '月', '火', '水']
  block.xiu.forEach((x, i) => {
    assert.equal(x.fullName[1], YAO[i % 7], `${x.name} 的七曜位次不对`)
  })
})

// ── 术数表的外部金标 ──────────────────────────────────────────────
// 下面两张表不是从本引擎导出来的，是 2026-08 逐日抄自公开老黄历再回填的：
// 值神取 quan77 老黄历（huangli.quan77.cn，自陈《协纪辨方书》算法），
// 值宿取易安居（m.zhouyi.cc）与全民万年历（qmrl888.com）两家一致值，
// 冲煞的地支→煞方对照取全民万年历十二支逐支比对。
// 为什么要钉死具体值：值神起例（青龙落点 2*月支序+8）与二十八宿锚点
// （2026-08-05 = 壁）都是「错一位、整年跟着错」的东西，只测自洽测不出相位偏移——
// 实测 quan77 的值宿一栏就恒差 +16 位，它每一天都自洽。
const GOLD_12 = [
  // 日期        日柱   值神   值宿  煞方   —— 连续十二日，十二值神与十二地支各走满一轮
  ['2026-02-13', '戊午', '白虎', '牛', '北'],
  ['2026-02-14', '己未', '玉堂', '女', '西'],
  ['2026-02-15', '庚申', '天牢', '虚', '南'],
  ['2026-02-16', '辛酉', '玄武', '危', '东'],
  ['2026-02-17', '壬戌', '司命', '室', '北'],
  ['2026-02-18', '癸亥', '勾陈', '壁', '西'],
  ['2026-02-19', '甲子', '青龙', '奎', '南'],
  ['2026-02-20', '乙丑', '明堂', '娄', '东'],
  ['2026-02-21', '丙寅', '天刑', '胃', '北'],
  ['2026-02-22', '丁卯', '朱雀', '昴', '西'],
  ['2026-02-23', '戊辰', '金匮', '毕', '南'],
  ['2026-02-24', '己巳', '天德', '觜', '东'],
]

test('值神与冲煞对得上公开老黄历：十二值神、十二地支各走满一轮', () => {
  for (const [ds, ganzhi, zhishen, , sha] of GOLD_12) {
    const [y, m, d] = ds.split('-').map(Number)
    const dt = huangliDay({ year: y, month: m, day: d, detail: true }).detail
    assert.equal(dt.ganzhi.day, ganzhi, `${ds} 日柱`)
    assert.equal(dt.zhishen.name, zhishen, `${ds} 值神`)
    assert.equal(dt.chongsha.shaDirection, sha, `${ds} 煞方`)
  }
  const seen = new Set(GOLD_12.map((r) => r[2]))
  assert.equal(seen.size, 12, '这十二天必须把十二值神走满，少一位就漏了一个起例分支')
})

test('二十八宿锚点对得上公开老黄历：28 宿逐宿钉住相位', () => {
  // 前十二条来自 GOLD_12，余下十六条另取，凑齐二十八宿；
  // 跨度 1949—2026 是为了顺带验负日数取模与跨闰年不跳格。
  const rest = [
    ['2026-03-05', '角'], ['2026-03-06', '亢'], ['2026-03-07', '氐'], ['2026-03-08', '房'],
    ['2026-03-09', '心'], ['2026-03-10', '尾'], ['2026-03-11', '箕'], ['2026-03-12', '斗'],
    ['2026-01-01', '井'], ['2026-06-19', '鬼'], ['2026-06-20', '柳'], ['2026-03-01', '星'],
    ['2026-01-05', '张'], ['2026-08-18', '翼'], ['2026-02-04', '轸'], ['2025-01-01', '参'],
    ['1949-10-01', '氐'], ['2000-01-01', '胃'],
  ]
  const all = [...GOLD_12.map((r) => [r[0], r[3]]), ...rest]
  for (const [ds, xiu] of all) {
    const [y, m, d] = ds.split('-').map(Number)
    assert.equal(huangliDay({ year: y, month: m, day: d, detail: true }).detail.xiu.name, xiu, `${ds} 值宿`)
  }
  assert.equal(new Set(all.map((r) => r[1])).size, 28, '二十八宿必须全覆盖，漏一宿就漏了一段相位')
})

test('交节当日的月建归属决定当天值神——按历书口径「整日归新月」', () => {
  // 这是市面上真有三种做法的一处：本仓库与全民万年历取整日归新月；
  // quan77／水墨先生取正午分界（节在午后仍算旧月）；易安居取次日才换月。
  // 本仓取第一种，理由是「四立前一辰为四绝日」（《玉门经》）能排除「次日换月」，
  // 且多数通行黄历如此印；《协纪辨方书》「每月交节则叠两值日」给的是机制不是边界，
  // 三家都满足它。完整推导与分歧记录见 huangli.mjs monthZhiOf——是取舍，不是「唯一正统」。
  // 分歧只落在每年十二个交节日上，一年最多影响十二天，钉在这里免得被人当 bug 顺手改掉。
  const lichun = huangliDay({ year: 2026, month: 2, day: 4, detail: true }) // 立春 04:02
  assert.equal(lichun.monthZhi, '寅')
  assert.equal(lichun.detail.zhishen.name, '玄武', '农历月序丑会给出勾陈——那一说本仓库不采')

  const liqiu = huangliDay({ year: 2026, month: 8, day: 7, detail: true }) // 立秋 19:43
  assert.equal(liqiu.monthZhi, '申')
  assert.equal(liqiu.detail.zhishen.name, '明堂', '若交节日仍归未月则为朱雀')
})

test('纳音六十甲子：名称与五行都按《三命通会》口径，异名只作别名不作主名', () => {
  const day = (y, m, d) => huangliDay({ year: y, month: m, day: d, detail: true }).detail
  assert.deepEqual(day(2026, 8, 5).nayin.day, { name: '钗钏金', wuxing: '金' }, '辛亥')
  assert.deepEqual(day(2026, 1, 1).nayin.day, { name: '山头火', wuxing: '火' }, '乙亥')
  assert.deepEqual(day(1949, 10, 1).nayin.day, { name: '海中金', wuxing: '金' }, '甲子')
  assert.deepEqual(day(2026, 3, 11).nayin.day, { name: '泉中水', wuxing: '水' }, '甲申')

  // 甲申乙酉一组底本原文作「井泉水」，但主名是索引键（紫微五行局、图鉴都按它查），
  // 故主名留通行歌诀的「泉中水」，底本写法记在 aliases 里。
  const { nayin30 } = loadGanzhi()
  assert.equal(nayin30.length, 30)
  assert.deepEqual(nayin30[10], { index: 11, name: '泉中水', wuxing: '水', aliases: ['井泉水'] })
  assert.ok(nayin30.every((n) => n.name.slice(-1) === n.wuxing), '纳音末字即其五行')
})

test('取不到黄历表就抛，不许拿另一套宜忌顶上', () => {
  // 这条从前反着断言：读不到资料文件时用一张写死的兜底表照常出结果。
  // 那张表和 huangli.json 各自漂着——「建」日的宜比底本少三条，「开」日多一条
  // 底本没有的「开光」。缘主看到的宜忌既短又混，而一切正常、无人可知。
  //
  // 现在库是唯一副本：宜忌只有 huangli.json 的 jianchu.stars 一份，取不到就响。
  // 黄历少一天可以补，按另一套口径悄悄发出去的宜忌收不回来。
  //
  // 必须起子进程：data.mjs 的 DATA_DIR 在模块加载那一刻就定死了，
  // 同进程里改 env 或给 import 加查询参数都改不动它。
  const script = [
    "const { huangliDay } = await import('./src/huangli.mjs');",
    "try { huangliDay({ year: 2026, month: 2, day: 17, detail: true }); console.log('NO_THROW'); }",
    "catch (e) { console.log('THREW'); }",
  ].join('')
  const out = execFileSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, TRIGRAMS_DATA_DIR: '/nonexistent-huangli-data' },
    encoding: 'utf8',
  })
  assert.equal(out.trim().split('\n').pop(), 'THREW', '取不到口径表必须抛，不能悄悄换一套')
})

test('法定节假日：放假、调休上班、平常日三态，且不拿别年的顶上', () => {
  const at = (ds) => {
    const [y, m, d] = ds.split('-').map(Number)
    return huangliDay({ year: y, month: m, day: d, detail: true }).detail.statutory
  }
  // 2026 年安排（国办发明电〔2025〕7号）
  assert.equal(at('2026-10-01').kind, 'holiday')
  assert.equal(at('2026-10-07').kind, 'holiday')
  assert.equal(at('2026-10-08').kind, 'normal')
  // 补班日在假期**之外**，前后都有，只看 from..to 会漏掉
  assert.equal(at('2026-09-20').kind, 'workday')
  assert.equal(at('2026-10-10').kind, 'workday')
  assert.equal(at('2026-02-15').kind, 'holiday')  // 春节 9 天
  assert.equal(at('2026-02-23').kind, 'holiday')
  assert.equal(at('2026-02-28').kind, 'workday')

  // 逐年文件：没录入的年份要如实说没有，不能拿别年的顶上——
  // 那会让缘主按去年的日子安排事情。
  const future = at('2027-01-01')
  assert.equal(future.known, false)
  assert.match(future.note, /尚未录入/)
})

test('法定节假日的长期规矩与逐年安排分开存，别混', () => {
  const { statutoryHoliday } = loadHuangli()
  const s = statutoryHoliday.statute
  // 《放假办法》2024 修订本：全体公民 7 项共 13 天（春节 4 天含除夕、劳动节 2 天）
  assert.equal(s.allCitizens.length, 7)
  assert.equal(s.allCitizensTotalDays, 13)
  assert.equal(s.allCitizens.reduce((n, x) => n + x.days, 0), 13)
  assert.equal(s.allCitizens.find((x) => x.name === '春节').days, 4)
  assert.equal(s.allCitizens.find((x) => x.name === '劳动节').days, 2)
  // 部分公民放假 4 项——legal=true 不等于全民放假，界面别混标
  assert.equal(s.partialCitizens.length, 4)
  assert.equal(s.effective, '2025-01-01')

  // 逐年安排按年份分桶，每条都带发文字号，好追来源
  const plan = statutoryHoliday.arrangements['2026']
  assert.equal(plan.holidays.length, 7)
  assert.match(plan.docNumber, /国办发明电/)
})
