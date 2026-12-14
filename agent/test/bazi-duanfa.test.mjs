// 八字断法层测试。
//
// 断法是**规则**不是判断，所以每条都能对着知识库 13-八字四柱.md §4.4/§6 手工核算。
// 这一层写成代码而不是留给模型现推，理由就在这些用例里：
// 旺相休囚死的方向、藏干本中余气的十神、得势里「年干与日干同字」这种坑——
// 模型每次凭记忆推，错了没人拦；写成表，golden case 一锁就永远对。
//
// 三个真盘锚点全部由 computeBazi 排出（不是手抄的盘），
// 得分逐维在注释里手工算一遍，断言只锁「方向 + 候选集合」，不锁易碎的措辞。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeBazi } from '../src/bazi.mjs'
import { analyzeBazi, dayMasterStrength, yongshenCandidates, tiaohouHint, wangShuai } from '../src/bazi-duanfa.mjs'
import { loadBaziRules } from '../src/data.mjs'

// ── 手工构盘辅助：按 bazi.mjs 的 pillar 结构如实拼装（cangGan 十神取自同一张表）──
// 只用于「临界带」用例——真盘搜起来碰运气，临界分数要能**手工设计**出来才可控。
const R = loadBaziRules()
const mkChart = (dayMaster, ganzhis) => ({
  engineVersion: 'bazi@0.1.0(hand-built-for-test)',
  dayMaster,
  pillars: ganzhis.map((gz, i) => {
    const [gan, zhi] = [...gz]
    return {
      name: ['年柱', '月柱', '日柱', '时柱'][i], ganzhi: gz, gan, zhi,
      ganWuxing: { 甲: '木', 乙: '木', 丙: '火', 丁: '火', 戊: '土', 己: '土', 庚: '金', 辛: '金', 壬: '水', 癸: '水' }[gan],
      ganShiShen: gan === dayMaster ? '日主' : R.shiShen.matrix[dayMaster][gan],
      cangGan: R.cangGan.byZhi[zhi].stems.map((s) => ({
        gan: s.gan, wuxing: s.wuxing, role: s.role, shiShen: R.shiShen.matrix[dayMaster][s.gan],
      })),
    }
  }),
})

test('§6.1 得令口径 = 旺相休囚死（以月令为主语），与知识库表逐行核对', () => {
  // 冬（水令）：旺水 相木 休金 囚土 死火 —— 甲木亥月=相（印月得令）
  assert.deepEqual(
    Object.fromEntries(['水', '木', '金', '土', '火'].map((e) => [e, wangShuai(e, '水')])),
    { 水: '旺', 木: '相', 金: '休', 土: '囚', 火: '死' },
  )
  // 夏（火令）：旺火 相土 休木 囚水 死金 —— 庚金午月=死（官杀当令）
  assert.deepEqual(
    Object.fromEntries(['火', '土', '木', '水', '金'].map((e) => [e, wangShuai(e, '火')])),
    { 火: '旺', 土: '相', 木: '休', 水: '囚', 金: '死' },
  )
})

// ── 锚点一：甲日主生于亥月（印月，得令）→ 身偏强 ─────────────────
// 真盘：1972-11-19 12:00 → 壬子 辛亥 甲寅 庚午（computeBazi 排出）
// 手工核算（口径见 bazi-duanfa.mjs 头注）：
//   得令：亥本气壬(水)，水生木 → 相 → 30 分，得令 ✓
//   得地：子藏癸(本气正印10) + 亥藏壬(本气偏印10)·甲(中气比肩5) + 寅藏甲(本气比肩10)
//        = raw 35 → 封顶 30
//   得势：年干壬(偏印)10；辛(正官)、庚(七杀)不算 → 10
//   合计 70 > 60 → 偏强，且在临界带外（不 disputed）
test('锚点一：壬子 辛亥 甲寅 庚午 —— 甲生亥月，印月得令，身偏强', () => {
  const chart = computeBazi({ year: 1972, month: 11, day: 19, hour: 12 })
  assert.equal(chart.pillars.map((p) => p.ganzhi).join(' '), '壬子 辛亥 甲寅 庚午', '先锁真盘四柱，盘错则后面全不作数')
  const a = analyzeBazi(chart)

  assert.equal(a.engineVersion, 'bazi-duanfa@0.1.0')
  const s = a.strength
  assert.equal(s.deLing.state, '相', '亥本气壬水生甲木 → 相')
  assert.equal(s.deLing.deLing, true, '印月当令即得令')
  assert.equal(s.deLing.score, 30)
  assert.equal(s.deDi.raw, 35, '子癸10+亥壬10+亥甲5+寅甲10')
  assert.equal(s.deDi.score, 30, 'raw 35 封顶 30')
  assert.equal(s.deShi.score, 10, '只有年干壬一枚印')
  assert.deepEqual(s.deShi.helpers.map((h) => h.gan), ['壬'])
  assert.equal(s.score, 70)
  assert.equal(s.verdict, '偏强')
  assert.equal(s.disputed, false, '70 在临界带外，方向清晰不 disputed')

  // 身强 → 克泄耗为候选：官杀=金(克木)、食伤=火(木生)、财=土(木克)
  assert.equal(a.yongshen.direction, '抑')
  assert.deepEqual(
    Object.fromEntries(a.yongshen.candidates.map((c) => [c.shiShen, c.wuxing])),
    { 官杀: '金', 食伤: '火', 财: '土' },
  )
  // 亥月属冬 → 附调候提示（喜火暖局），且必须标 disputed——调候与扶抑取舍是大分歧点
  assert.equal(a.yongshen.tiaohou.wuxing, '火')
  assert.equal(a.yongshen.tiaohou.disputed, true)
})

// ── 锚点二：庚日主生于午月（官杀当令）→ 身偏弱 ─────────────────
// 真盘：1984-06-15 12:00 → 甲子 庚午 庚辰 壬午（computeBazi 排出）
// 手工核算：
//   得令：午本气丁(火)，火克金 → 死 → 0 分，不得令
//   得地：月午藏己(中气正印5) + 日辰藏戊(本气偏印10) + 时午藏己(中气正印5) = 20
//        （子藏癸=伤官、辰中乙=正财、辰余癸=伤官，皆不帮身不算根）
//   得势：月干庚与日干同字 → 比肩 10（年甲=偏财、时壬=食神不算）
//   合计 0+20+10 = 30 < 40 → 偏弱，临界带外
test('锚点二：甲子 庚午 庚辰 壬午 —— 庚生午月，官杀当令，身偏弱', () => {
  const chart = computeBazi({ year: 1984, month: 6, day: 15, hour: 12 })
  assert.equal(chart.pillars.map((p) => p.ganzhi).join(' '), '甲子 庚午 庚辰 壬午')
  const a = analyzeBazi(chart)

  const s = a.strength
  assert.equal(s.deLing.state, '死', '午本气丁火克庚金 → 死')
  assert.equal(s.deLing.deLing, false)
  assert.equal(s.deLing.score, 0)
  assert.equal(s.deDi.score, 20, '两午中气己各5 + 辰本气戊10')
  // 得势的坑：bazi.mjs 把月干庚也标成 ganShiShen='日主'，但它对日主分明是一枚比肩党羽
  assert.equal(s.deShi.score, 10, '月干庚（与日干同字）按比肩计入得势，不能因标签是「日主」就漏掉')
  assert.deepEqual(s.deShi.helpers, [{ pillar: '月柱', gan: '庚', shiShen: '比肩' }])
  assert.equal(s.score, 30)
  assert.equal(s.verdict, '偏弱')
  assert.equal(s.disputed, false)

  // 身弱 → 生扶为候选：印=土(生金)、比劫=金
  assert.equal(a.yongshen.direction, '扶')
  assert.deepEqual(
    Object.fromEntries(a.yongshen.candidates.map((c) => [c.shiShen, c.wuxing])),
    { 印: '土', 比劫: '金' },
  )
  // 午月属夏 → 调候提示喜水润局，标 disputed
  assert.equal(a.yongshen.tiaohou.wuxing, '水')
  assert.equal(a.yongshen.tiaohou.disputed, true)
})

// ── 锚点三：甲日主生于寅月（比劫当令，旺）→ 身偏强，且验「同字年干」计党 ──
// 真盘：1974-03-04 12:00 → 甲寅 丙寅 甲辰 庚午（惊蛰前，仍寅月）
// 手工核算：
//   得令：寅本气甲(木)同我 → 旺 → 40 分
//   得地：年寅藏甲(本气10) + 月寅藏甲(本气10) + 日辰藏乙(中气劫财5)·癸(余气正印2) = 27
//   得势：年干甲与日干同字 → 比肩 10（丙=食神、庚=七杀不算）
//   合计 77 → 偏强；寅月非冬非夏 → 无调候提示
test('锚点三：甲寅 丙寅 甲辰 庚午 —— 甲生寅月建禄，身偏强，年干同字计入党众', () => {
  const chart = computeBazi({ year: 1974, month: 3, day: 4, hour: 12 })
  assert.equal(chart.pillars.map((p) => p.ganzhi).join(' '), '甲寅 丙寅 甲辰 庚午')
  const a = analyzeBazi(chart)

  const s = a.strength
  assert.equal(s.deLing.state, '旺', '寅本气甲木同我 → 旺（比劫月得令）')
  assert.equal(s.deLing.score, 40)
  assert.equal(s.deDi.raw, 27, '寅甲10×2 + 辰乙5 + 辰癸2')
  assert.deepEqual(s.deShi.helpers, [{ pillar: '年柱', gan: '甲', shiShen: '比肩' }])
  assert.equal(s.score, 77)
  assert.equal(s.verdict, '偏强')
  assert.equal(a.yongshen.direction, '抑')
  assert.equal(a.yongshen.tiaohou, null, '寅月非冬非夏，不给调候——没有的东西不编')
})

// ── 锚点四（手工构造）：临界带 → 中和(disputed)，两组候选都给 ────────
// 盘：戊寅 壬戌 丙午 丙申，日主丙。干支自洽：戊年五虎遁戌月得壬戌、丙日五鼠遁申时得丙申。
// 手工核算：
//   得令：戌本气戊(土)，丙生戊（我生月）→ 休 → 15
//   得地：寅藏甲(本气偏印10)·丙(中气比肩5) + 戌藏丁(余气劫财2) + 午藏丁(本气劫财10) = 27
//        （申藏庚壬戊皆不帮身）
//   得势：时干丙同字 → 比肩 10
//   合计 52 ∈ [45,55] → 中和；且在临界带 [40,60] 内 → 必须 disputed
test('锚点四：戊寅 壬戌 丙午 丙申 —— 总分落临界带，中和只说倾向、一律 disputed', () => {
  const chart = mkChart('丙', ['戊寅', '壬戌', '丙午', '丙申'])
  const a = analyzeBazi(chart)

  const s = a.strength
  assert.equal(s.deLing.state, '休')
  assert.equal(s.deLing.score, 15)
  assert.equal(s.deDi.score, 27, '寅15 + 戌2 + 午10')
  assert.equal(s.deShi.score, 10, '时干丙同字计比肩')
  assert.equal(s.score, 52)
  assert.equal(s.verdict, '中和(disputed)')
  assert.equal(s.disputed, true, '临界带内一律 disputed')
  assert.ok(s.disputedReason.includes('临界'), 'disputed 要写明为什么（权重口径分歧）')

  // 中和 → 扶抑两组候选都列出（官杀/食伤/财 + 印/比劫 = 5 组），不替用户拍板
  assert.equal(a.yongshen.direction, '中和两可(disputed)')
  assert.deepEqual(
    new Set(a.yongshen.candidates.map((c) => c.shiShen)),
    new Set(['官杀', '食伤', '财', '印', '比劫']),
  )
  // 丙火日主的五行方向核对：官杀=水 食伤=土 财=金 印=木 比劫=火
  assert.deepEqual(
    Object.fromEntries(a.yongshen.candidates.map((c) => [c.shiShen, c.wuxing])),
    { 官杀: '水', 食伤: '土', 财: '金', 印: '木', 比劫: '火' },
  )
})

test('候选推演是纯查表：身强身弱两组五行方向逐一核对（乙木为例）', () => {
  // 乙木：克我=金(官杀) 我生=火(食伤) 我克=土(财) 生我=水(印) 同我=木(比劫)
  const strong = yongshenCandidates({ verdict: '偏强' }, '乙')
  assert.deepEqual(Object.fromEntries(strong.candidates.map((c) => [c.shiShen, c.wuxing])), { 官杀: '金', 食伤: '火', 财: '土' })
  const weak = yongshenCandidates({ verdict: '偏弱' }, '乙')
  assert.deepEqual(Object.fromEntries(weak.candidates.map((c) => [c.shiShen, c.wuxing])), { 印: '水', 比劫: '木' })
})

test('调候只认月支季节：冬火夏水，春秋不给', () => {
  for (const z of ['亥', '子', '丑']) assert.equal(tiaohouHint(z).wuxing, '火', `${z}月属冬喜火`)
  for (const z of ['巳', '午', '未']) assert.equal(tiaohouHint(z).wuxing, '水', `${z}月属夏喜水`)
  for (const z of ['寅', '卯', '辰', '申', '酉', '戌']) assert.equal(tiaohouHint(z), null, `${z}月不给调候`)
})

test('notes 结构化提醒：藏干计数口径、量化锁定、合会刑冲未计', () => {
  const a = analyzeBazi(computeBazi({ year: 1984, month: 6, day: 15, hour: 12 }))
  assert.ok(a.notes.some((n) => n.includes('中气余气未计入五行个数')), '要提醒 chart.wuxing 的口径缺口')
  assert.ok(a.notes.some((n) => n.includes('无统一标准')), '量化口径是锁定的一家之言，要说明')
  assert.ok(a.notes.some((n) => n.includes('合会刑冲')), '未计合会刑冲要如实说')
  assert.ok(a.disputed.length >= 4, '门派分歧清单不能省')
})

test('极端偏枯盘留从格提醒（KB §8.2：从格判定争议大，本层不判只提醒）', () => {
  // 真盘：1996-07-02 12:00 → 丙子 甲午 庚子 壬午，日主庚。
  // 手工核算：得令 0（午火克金=死）+ 得地 10（仅两午中气己各5，两子藏癸=伤官不算根）
  //         + 得势 0（丙杀 甲财 壬食，无一帮身）= 10 ≤ 15 → 触发极端偏枯提醒
  const a = analyzeBazi(computeBazi({ year: 1996, month: 7, day: 2, hour: 12 }))
  assert.equal(a.strength.score <= 15, true, '这一盘就是选来踩极端下限的')
  assert.equal(a.strength.verdict, '偏弱')
  assert.ok(a.notes.some((n) => n.includes('从格')), '极端偏枯要提醒或成从格，扶抑候选可能整体不适用')
})

test('缺盘直接报错，不带病硬算', () => {
  assert.throws(() => analyzeBazi(null))
  assert.throws(() => analyzeBazi({ pillars: [] }))
  assert.throws(() => dayMasterStrength({ dayMaster: '不是干', pillars: [{}] }))
})
