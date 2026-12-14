// 六爻断法层测试。
//
// 断法是**规则**不是判断，所以每条都能对着知识库 §9 的表核答案。
// 这一层写成代码而不是留给模型现推，理由就在这些用例里：
// 旺相休囚死的方向写反一次都查不出来（我写的时候就反了一次），
// 而模型每次凭记忆推，错了没人拦。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildChart } from '../src/liuyao.mjs'
import {
  analyze, pickYongshen, wangShuai, shenRoles, branchRelation,
  huitou, muOf, ruMu, sanheGroups,
} from '../src/liuyao-duanfa.mjs'
import { loadLiuyao } from '../src/data.mjs'

// 由 binary 造「无动爻」的六爻（初→上）
const linesOf = (bin) => [...bin].map((c, i) => ({
  index: i + 1, value: +c, moving: false, tag: +c ? '少阳' : '少阴',
}))

const 姤 = () => buildChart(
  [{ value: 0, moving: true, tag: '老阴' }, ...Array(5).fill({ value: 1, moving: false, tag: '少阳' })],
  { dayGanzhi: '甲子' },
)

test('§9.3 旺相休囚死：逐月对知识库的表', () => {
  // 春（寅卯月，木）：旺木 相火 休水 囚金 死土
  assert.deepEqual(
    Object.fromEntries(['木', '火', '水', '金', '土'].map((e) => [e, wangShuai(e, '木')])),
    { 木: '旺', 火: '相', 水: '休', 金: '囚', 土: '死' },
  )
  // 夏（巳午月，火）：旺火 相土 休木 囚水 死金
  assert.deepEqual(
    Object.fromEntries(['火', '土', '木', '水', '金'].map((e) => [e, wangShuai(e, '火')])),
    { 火: '旺', 土: '相', 木: '休', 水: '囚', 金: '死' },
  )
  // 秋（申酉月，金）：旺金 相水 休土 囚火 死木
  assert.deepEqual(
    Object.fromEntries(['金', '水', '土', '火', '木'].map((e) => [e, wangShuai(e, '金')])),
    { 金: '旺', 水: '相', 土: '休', 火: '囚', 木: '死' },
  )
  // 冬（亥子月，水）：旺水 相木 休金 囚土 死火
  assert.deepEqual(
    Object.fromEntries(['水', '木', '金', '土', '火'].map((e) => [e, wangShuai(e, '水')])),
    { 水: '旺', 木: '相', 金: '休', 土: '囚', 火: '死' },
  )
  // 四季末（辰戌丑未月，土）：旺土 相金 休火 囚木 死水
  assert.deepEqual(
    Object.fromEntries(['土', '金', '火', '木', '水'].map((e) => [e, wangShuai(e, '土')])),
    { 土: '旺', 金: '相', 火: '休', 木: '囚', 水: '死' },
  )
})

test('§9.1 用神取用兜底表：常见说法能命中', () => {
  // 这是**兜底**不是权威：真正的判定由模型给（它读得懂「换个工作行不行」这种）。
  // 关键词表只覆盖直白说法，覆盖不到就返回 null 并在 notes 里说清楚——不硬凑。
  assert.equal(pickYongshen('想问求财'), '妻财')
  assert.equal(pickYongshen('今年事业如何'), '官鬼')
  assert.equal(pickYongshen('问考试能不能过'), '官鬼')
  assert.equal(pickYongshen('买房的事'), '父母')
  assert.equal(pickYongshen('孩子平安吗'), '子孙')
  assert.equal(pickYongshen('和朋友合伙'), '兄弟')
  assert.equal(pickYongshen('今天天气怎么样'), null, '取不出就明说，不硬凑')
})

test('§9.2 元神忌神仇神：以用神五行为轴', () => {
  // 用神妻财属木 → 生木者水=原神，克木者金=忌神，克原神(水)者土=仇神
  assert.deepEqual(shenRoles('木'), { 用神: '木', 原神: '水', 忌神: '金', 仇神: '土' })
  assert.deepEqual(shenRoles('火'), { 用神: '火', 原神: '木', 忌神: '水', 仇神: '金' })
  assert.equal(shenRoles(null), null)
})

test('§9.8 六合六冲取自 ganzhi 数据，不硬编', () => {
  assert.equal(branchRelation('子', '午'), '冲')
  assert.equal(branchRelation('子', '丑'), '合')
  assert.equal(branchRelation('子', '寅'), null)
})

test('用神独现时给出理由，两现时说明取谁', () => {
  const a = analyze(姤(), { question: '今年事业', yongshen: '官鬼', monthZhi: '寅' })
  assert.equal(a.yongshen.wanted, '官鬼')
  assert.equal(a.yongshen.candidates, 1)
  assert.equal(a.yongshen.pickReason, '用神独现')
  assert.equal(a.yongshen.picked.relative, '官鬼')
})

test('缺月建时旺衰与月破一律不推 —— 宁可不说也不猜', () => {
  const a = analyze(姤(), { question: '事业' })
  assert.equal(a.yongshen.picked.wangShuai, null)
  assert.equal(a.yongshen.picked.yuePo, null)
  assert.ok(a.notes.some((n) => n.includes('未提供月建')))
  assert.equal(a.month, null)
})

test('用神由调用方判定，引擎只校验合法性', () => {
  const a = analyze(姤(), { question: '换工作行不行', yongshen: '官鬼', monthZhi: '寅' })
  assert.equal(a.yongshen.wanted, '官鬼')
  assert.equal(a.yongshen.source, 'caller', '模型给的用神应被采纳')
  assert.ok(!a.notes.some((n) => n.includes('兜底')))
})

test('调用方编了个不存在的六亲 → 忽略并留痕，不静默吞掉', () => {
  const a = analyze(姤(), { question: '求财', yongshen: '财神', monthZhi: '寅' })
  assert.notEqual(a.yongshen.wanted, '财神')
  assert.ok(a.notes.some((n) => n.includes('不是六亲')), '非法用神必须留痕')
})

test('调用方没给用神 → 关键词兜底，且标明来源', () => {
  const a = analyze(姤(), { question: '今年事业', monthZhi: '寅' })
  assert.equal(a.yongshen.wanted, '官鬼')
  assert.equal(a.yongshen.source, 'keyword-fallback')
  assert.ok(a.notes.some((n) => n.includes('兜底')), '兜底推得的用神要说明来源')
})

test('用神不上卦：说清不上卦，并给出伏神', () => {
  // 姤卦六亲：父母 子孙 兄弟 官鬼 兄弟 父母 —— 无妻财
  //
  // 这条从前断言的是「不取伏神这件事要说出来」——那时引擎确实不取，
  // 只留一句「需八宫首卦表」。可那张表一直就在已加载的 liuyao.json 里，
  // 而用神不上卦是常见局面，不取伏神这一卦就断不下去。现在取了。
  const a = analyze(姤(), { question: '求财', yongshen: '妻财', monthZhi: '寅' })
  assert.equal(a.yongshen.candidates, 0)
  assert.equal(a.yongshen.picked, null, '不上卦就没有「本卦上的那一爻」')
  assert.ok(a.notes.some((n) => n.includes('不上卦')))

  const f = a.yongshen.fushen
  assert.ok(f, '不上卦要给伏神')
  assert.equal(f.relative, '妻财')
  assert.equal(f.fromPalace, '乾宫', '姤属乾宫，伏神取自乾')
  assert.ok(a.notes.some((n) => n.includes('伏于')), '伏在哪一爻之下要说出来')
})

test('§9.9 应期只给条件，不报具体日期', () => {
  const a = analyze(姤(), { question: '事业', monthZhi: '寅' })
  const types = a.yingqi.map((y) => y.type)
  assert.ok(types.includes('值日'))
  assert.ok(types.includes('逢冲'))
  assert.ok(types.includes('逢合'))
  // 绝不出现年月日
  for (const y of a.yingqi) {
    assert.ok(!/\d{4}|\d+月\d+日/.test(y.note), `应期不该报具体日期：${y.note}`)
  }
})

test('门派分歧一律标 disputed，不替用户拍板', () => {
  const a = analyze(姤(), { question: '事业', monthZhi: '寅' })
  assert.ok(a.disputed.length >= 3)
  assert.ok(a.disputed.some((d) => d.includes('土的进退')))
  assert.ok(a.disputed.some((d) => d.includes('旬空')))
})

test('土的进退不下断言（门派分歧）', () => {
  const a = analyze(姤(), { question: '事业', monthZhi: '寅' })
  for (const line of a.movingLines) {
    if (line.element === '土') assert.equal(line.jinTui, null, '土不该判进退')
  }
})

// ── 伏神 ──────────────────────────────────────────────
// 用神不上卦是六爻里的常见局面（六亲五种、爻只有六个），不取伏神这一卦就断不下去。
// 从前引擎在这里只留一句「本引擎不取伏神（需八宫首卦表）」——
// 而那张表一直就在已加载的 liuyao.json 里（八纯卦即各宫首卦），只是没接。
test('用神不上卦时取到伏神，且来自本宫首卦', () => {
  const REL = ['妻财', '官鬼', '父母', '子孙', '兄弟']
  let cases = 0, got = 0
  for (const h of loadLiuyao().hexagrams) {
    const chart = buildChart(linesOf(h.binary), { dayGanzhi: '甲子' })
    const have = new Set(chart.lines.map((l) => l.relative))
    for (const y of REL.filter((r) => !have.has(r))) {
      cases += 1
      const f = analyze(chart, { yongshen: y }).yongshen.fushen
      if (!f) continue
      got += 1
      assert.equal(f.relative, y, `${h.name} 的伏神六亲该是 ${y}`)
      assert.equal(f.fromPalace, h.palace, '伏神必须取自本宫首卦')
      assert.ok(f.position >= 1 && f.position <= 6)
      assert.ok(f.najia && f.element)
      // 飞神是本卦压在伏神上面的那一爻
      assert.equal(f.fei.position, f.position)
      assert.equal(f.fei.najia, chart.lines[f.position - 1].najia)
    }
  }
  assert.ok(cases > 0, '六十四卦里总有用神不上卦的局面')
  assert.equal(got, cases, `${cases} 组里有 ${cases - got} 组没取到伏神`)
})

test('用神上卦时不给伏神——没有的东西不编', () => {
  const chart = buildChart(linesOf('111111'), { dayGanzhi: '甲子' }) // 乾，六亲齐全
  for (const y of ['妻财', '官鬼', '父母', '子孙', '兄弟']) {
    const r = analyze(chart, { yongshen: y })
    assert.ok(r.yongshen.candidates > 0, `${y} 该在卦上`)
    assert.equal(r.yongshen.fushen, null)
  }
})

// ── 断法缺口补全（回头生克 / 三合局 / 入墓 / 原忌神动态 / 出伏）────────────
// 这六条从前全缺：引擎给了落点和旺衰，但「这一局到底成不成」要靠的判据一条都没有，
// 于是模型只能凭记忆现推——推错了照样没人拦。它们全是查表规则，正该由引擎给死。

test('§9.4 回头生克：变爻反作用于动爻本身，四个方向都要分得清', () => {
  // 以用神五行为轴查生克：木得水生、被金克、生火而泄、克土而耗
  assert.equal(huitou({ element: '木', changedTo: { element: '水' } }), '回头生')
  assert.equal(huitou({ element: '木', changedTo: { element: '金' } }), '回头克')
  assert.equal(huitou({ element: '木', changedTo: { element: '火' } }), '化泄')
  assert.equal(huitou({ element: '木', changedTo: { element: '土' } }), '化耗')
  // 同五行归进退神管，不在这里论
  assert.equal(huitou({ element: '木', changedTo: { element: '木' } }), null)
  assert.equal(huitou({ element: '木' }), null)

  // 五行一圈都要对，不能只有木那一行是对的
  for (const [from, sheng] of Object.entries({ 木: '水', 火: '木', 土: '火', 金: '土', 水: '金' })) {
    assert.equal(huitou({ element: from, changedTo: { element: sheng } }), '回头生',
      `${from}爻化${sheng}该是回头生`)
  }
})

test('§9.6 墓库取自三合局第三位，不硬编；土不判（门派分歧）', () => {
  assert.deepEqual(
    Object.fromEntries(['水', '木', '火', '金'].map((e) => [e, muOf(e)])),
    { 水: '辰', 木: '未', 火: '戌', 金: '丑' },
  )
  assert.equal(muOf('土'), null, '土墓无定说，不能替用户拍板')
})

test('§9.6 入墓：日墓 / 动墓 / 化墓三种来路各自认得出', () => {
  const water = { position: 1, zhi: '子', element: '水', moving: false }
  // 日墓：占日之支正是它的墓
  assert.deepEqual(ruMu(water, { dayZhi: '辰' }).kinds, ['日墓'])
  assert.equal(ruMu(water, { dayZhi: '午' }), null)
  // 动墓：卦中另有动爻是它的墓
  const mu = { position: 3, zhi: '辰', element: '土', moving: true }
  assert.deepEqual(ruMu(water, { dayZhi: null, movingLines: [mu] }).kinds, ['动墓'])
  // 化墓：自己动而化出的变爻是它的墓（自入墓）
  const selfMu = { position: 1, zhi: '子', element: '水', moving: true,
                   changedTo: { najia: '戊辰', element: '土' } }
  assert.deepEqual(ruMu(selfMu, { dayZhi: null, movingLines: [selfMu] }).kinds, ['化墓'])
  // 三种可以同时成立
  assert.deepEqual(ruMu(selfMu, { dayZhi: '辰', movingLines: [selfMu, mu] }).kinds,
    ['日墓', '动墓', '化墓'])
})

test('§9.8 三合局只报盘面事实，不判成局与否', () => {
  const lines = [
    { position: 1, zhi: '申', element: '金', moving: true },
    { position: 2, zhi: '子', element: '水', moving: false },
    { position: 3, zhi: '辰', element: '土', moving: false },
    { position: 4, zhi: '午', element: '火', moving: false },
  ]
  const [g] = sanheGroups(lines)
  assert.equal(g.hua, '水')
  assert.deepEqual(g.members, ['申', '子', '辰'])
  assert.deepEqual(g.positions.sort(), [1, 2, 3])
  assert.equal(g.hasMoving, true)
  // 三支不全不成局（半合算不算是门派分歧，引擎不擅自补）
  assert.deepEqual(sanheGroups(lines.filter((l) => l.zhi !== '辰')), [])
})

test('§9.2 原神旺动 / 忌神发动：缺月建时判 null，不拿「不旺」顶替', () => {
  const chart = 姤()
  const withMonth = analyze(chart, { yongshen: '妻财', monthZhi: '寅' })
  assert.ok(withMonth.roleDynamics, '有用神就该有原忌神动态')
  assert.equal(typeof withMonth.roleDynamics.忌神发动, 'boolean')
  // 旺衰要月建才推得出；没有月建时「旺动」只能是 null（不知道），不是 false（不旺）
  const noMonth = analyze(chart, { yongshen: '妻财' })
  assert.equal(noMonth.roleDynamics.原神旺动, null)
  assert.equal(noMonth.roleDynamics.忌神旺动, null)
  // 「发不发动」不依赖月建，照样判得出
  assert.equal(typeof noMonth.roleDynamics.忌神发动, 'boolean')
})

test('§9.6 出伏：逐条给理由，判据打架时不替解读者拍板', () => {
  const REL = ['妻财', '官鬼', '父母', '子孙', '兄弟']
  let checked = 0
  for (const h of loadLiuyao().hexagrams.slice(0, 16)) {
    const chart = buildChart(linesOf(h.binary), { dayGanzhi: '甲子' })
    const have = new Set(chart.lines.map((l) => l.relative))
    for (const y of REL.filter((r) => !have.has(r))) {
      const r = analyze(chart, { yongshen: y, monthZhi: '寅' })
      const { fushen, chufu } = r.yongshen
      if (!fushen) continue
      checked += 1
      assert.ok(chufu, '取到伏神就该给出伏判断')
      assert.ok(Array.isArray(chufu.可出) && Array.isArray(chufu.难出))
      // verdict 只在一边倒时才给；两边都有条目时留 null 交给解读者
      if (chufu.可出.length && chufu.难出.length) {
        assert.equal(chufu.verdict, null, '判据打架时不该拍板')
      }
      if (chufu.verdict === '可出伏') assert.equal(chufu.难出.length, 0)
      if (chufu.verdict === '伏而不出') assert.equal(chufu.可出.length, 0)
    }
  }
  assert.ok(checked > 0, '前十六卦里总有用神不上卦的局面')
})

test('用神上卦时不给出伏判断——没有伏神就没有出伏这回事', () => {
  const chart = buildChart(linesOf('111111'), { dayGanzhi: '甲子' })
  const r = analyze(chart, { yongshen: '妻财', monthZhi: '寅' })
  assert.equal(r.yongshen.fushen, null)
  assert.equal(r.yongshen.chufu, null)
})
