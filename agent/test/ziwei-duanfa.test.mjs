// 紫微断法层测试。node --test。
//
// 断法是**规则**不是判断，每条都能对着 KB 14 §8.1/§8.2 手工核答案。
// 特别地：KB 没给的亮度格子，正确行为是如实报「未收/kb-gap」——
// 这一层最大的价值就是把「模型凭记忆编一张庙旺表」这条路堵死。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeZiwei } from '../src/ziwei.mjs'
import {
  analyzeZiwei, starBrightness, sanfangSizheng, MAJOR14, ENGINE_VERSION,
} from '../src/ziwei-duanfa.mjs'
import { ZHI } from '../src/ganzhi.mjs'

// 真实盘一：2000-06-10 12:00（农历五月初九，午时）
// KB §2.2 表可手核：五月/午时 → 命宫在子；且此盘紫微亦落子、太阳落酉、太阴落巳。
const 盘命宫子 = () => computeZiwei({ year: 2000, month: 6, day: 10, hour: 12 })
// 真实盘二：2000-05-16 20:00（农历四月十三，戌时）→ 紫微申、太阳巳、太阴酉。
const 盘日巳月酉 = () => computeZiwei({ year: 2000, month: 5, day: 16, hour: 20 })

test('§8.2 亮度锚点：太阳/太阴逐格对 KB 原文', () => {
  // 「太阳庙于巳午，陷于戌亥子」
  assert.deepEqual(starBrightness('太阳', '巳'), { level: '庙', source: 'kb' })
  assert.deepEqual(starBrightness('太阳', '午'), { level: '庙', source: 'kb' })
  for (const b of ['戌', '亥', '子']) {
    assert.deepEqual(starBrightness('太阳', b), { level: '陷', source: 'kb' }, `太阳陷于${b}`)
  }
  // 「太阴旺于酉戌亥子，陷于卯辰巳午」
  for (const b of ['酉', '戌', '亥', '子']) {
    assert.deepEqual(starBrightness('太阴', b), { level: '旺', source: 'kb' }, `太阴旺于${b}`)
  }
  for (const b of ['卯', '辰', '巳', '午']) {
    assert.deepEqual(starBrightness('太阴', b), { level: '陷', source: 'kb' }, `太阴陷于${b}`)
  }
  // KB 没给太阳在卯的评级 → 未收，不猜
  assert.deepEqual(starBrightness('太阳', '卯'), { level: '未收', source: 'kb-gap' })
  // 辅煞不在 §8.2 主星庙陷表里 → null（没有的表不装作有）
  assert.equal(starBrightness('左辅', '子'), null)
  assert.equal(starBrightness('擎羊', '午'), null)
})

test('§8.2 KB 未收之格如实标 kb-gap，绝不编造 —— 含紫微在子/午', () => {
  // KB 14 把完整 14×12 庙旺表明确标为「需补权威来源」（§10.2、存疑#5），
  // 紫微的评级 KB 一格都没给：引擎的「查表可验」行为就是如实报未收。
  assert.deepEqual(starBrightness('紫微', '子'), { level: '未收', source: 'kb-gap' })
  assert.deepEqual(starBrightness('紫微', '午'), { level: '未收', source: 'kb-gap' })
  // 全扫：除太阳/太阴的 KB 锚点格外，其余主星 × 十二支全部 kb-gap
  for (const star of MAJOR14) {
    if (star === '太阳' || star === '太阴') continue
    for (const b of ZHI) {
      assert.deepEqual(starBrightness(star, b), { level: '未收', source: 'kb-gap' }, `${star}在${b}`)
    }
  }
})

test('§8.2 有表的格子**恰好 13 个**——补表必须先补来源', () => {
  // 上一条扫的是「除太阳/太阴外全是 kb-gap」，管不到太阳/太阴自己的未收格，
  // 也管不到「有人给别的星补了一整行」之后这张表长成什么样。
  //
  // 这条是覆盖率闸：13/168 = 7.7%。KB §8.2 明文只给了两条锚点
  //（太阳庙巳午·陷戌亥子 = 5 格，太阴旺酉戌亥子·陷卯辰巳午 = 8 格），
  // 余下 155 格标「⚠️ 需补权威来源」，16-来源治理篇要求「找到明确版本
  // 完整扫描本后再裁决庙旺」。
  //
  // **这条测试的用途是拦住善意的补表。** 网上流传的庙旺表到处都是，
  // 各派中间级（得地/利/平）出入很大；照抄一张进来，盘面会立刻变得完整好看，
  // 而缘主无从分辨那是典籍还是某个网页。谁要动这张表，先把来源写进 KB，
  // 再连同这个数字一起改——让「加了几格、依据是什么」在 diff 里躲不掉。
  const covered = []
  for (const star of MAJOR14) {
    for (const b of ZHI) {
      if (starBrightness(star, b).source === 'kb') covered.push(`${star}${b}`)
    }
  }
  assert.equal(covered.length, 13,
    `有表格子应为 13（KB §8.2 两条锚点），实际 ${covered.length}：${covered.join('、')}`)
})

test('§8.1 三合宫组：对宫=六冲、三合=三合局另两位（取自 ganzhi 数据，不硬编）', () => {
  // 申子辰：子的对宫午（子午冲）、三合申辰
  assert.deepEqual(sanfangSizheng('子'), { self: '子', opposite: '午', trine: ['申', '辰'], all: ['子', '午', '申', '辰'] })
  // 寅午戌：寅的对宫申（寅申冲）、三合午戌
  assert.deepEqual(sanfangSizheng('寅'), { self: '寅', opposite: '申', trine: ['午', '戌'], all: ['寅', '申', '午', '戌'] })
  // 巳酉丑：酉的对宫卯（卯酉冲）、三合巳丑
  assert.deepEqual(sanfangSizheng('酉'), { self: '酉', opposite: '卯', trine: ['巳', '丑'], all: ['酉', '卯', '巳', '丑'] })
  // 亥卯未：未的对宫丑（丑未冲）、三合亥卯
  assert.deepEqual(sanfangSizheng('未'), { self: '未', opposite: '丑', trine: ['亥', '卯'], all: ['未', '丑', '亥', '卯'] })
  // 全扫十二支：四宫互异、冲是对合（对宫的对宫回到本宫）
  for (const b of ZHI) {
    const g = sanfangSizheng(b)
    assert.equal(new Set(g.all).size, 4, `${b} 的三方四正应为四个不同宫`)
    assert.equal(sanfangSizheng(g.opposite).opposite, b, `${b} 与 ${g.opposite} 应互冲`)
    for (const t of g.trine) {
      assert.ok(sanfangSizheng(t).trine.includes(b), `${b} 与 ${t} 应同在一个三合局`)
    }
  }
  assert.equal(sanfangSizheng('猫'), null, '非法地支返回 null')
})

test('命宫在子 → 对宫午、三合申辰，宫名恰为 命—迁—财—官（真实盘）', () => {
  const p = 盘命宫子()
  assert.equal(p.soulBranch, '子', '前提：五月午时命宫在子（KB §2.2 表）')
  const a = analyzeZiwei(p)
  const sg = a.sanfangsizheng.soulGroup
  assert.equal(sg.branch, '子')
  assert.equal(sg.isSoul, true)
  assert.deepEqual(sg.group, { 本宫: '子', 对宫: '午', 三合: ['申', '辰'] })
  // KB §8.1：命宫（本）＋迁移（对）＋财帛＋官禄 = 一生格局主轴
  assert.deepEqual(sg.members.map((m) => m.role), ['本宫', '对宫', '三合', '三合'])
  assert.deepEqual(sg.axis, ['命宫', '迁移', '财帛', '官禄'])
  assert.deepEqual(sg.members.map((m) => m.branch), ['子', '午', '申', '辰'])
})

test('亮度逐宫逐主星：恰 14 条、与落宫一致；太阴在巳=陷、紫微在子=未收（真实盘）', () => {
  const p = 盘命宫子() // 此盘紫微在子、太阳在酉、太阴在巳
  assert.equal(p.ziweiBranch, '子', '前提：木三局初九紫微在子')
  const a = analyzeZiwei(p)
  assert.equal(a.engineVersion, ENGINE_VERSION)
  assert.equal(a.brightness.length, 14, '十四主星恰各一条')
  // 每条的 branch 必须是该星实际落的宫
  for (const row of a.brightness) {
    const pal = p.palaces.find((x) => x.branch === row.branch)
    assert.ok(pal.stars.some((s) => s.name === row.star && s.type === '主'), `${row.star} 应落在 ${row.branch}`)
    assert.equal(row.palace, pal.palace)
  }
  const of = (star) => a.brightness.find((r) => r.star === star)
  // 太阴落巳 → KB 明文「陷于卯辰巳午」，可手核
  assert.deepEqual(of('太阴'), { star: '太阴', branch: '巳', palace: of('太阴').palace, level: '陷', source: 'kb' })
  // 紫微落子、太阳落酉 → KB 未给 → 未收/kb-gap，不编造
  assert.equal(of('紫微').branch, '子')
  assert.equal(of('紫微').level, '未收')
  assert.equal(of('紫微').source, 'kb-gap')
  assert.equal(of('太阳').branch, '酉')
  assert.equal(of('太阳').level, '未收')
})

test('太阳在巳=庙、太阴在酉=旺（真实盘二，KB 锚点格）', () => {
  const p = 盘日巳月酉()
  assert.equal(p.ziweiBranch, '申', '前提：此盘紫微在申（太阳=紫微逆三=巳，太阴=天府顺一=酉）')
  const a = analyzeZiwei(p)
  const of = (star) => a.brightness.find((r) => r.star === star)
  assert.equal(of('太阳').branch, '巳')
  assert.deepEqual({ level: of('太阳').level, source: of('太阳').source }, { level: '庙', source: 'kb' })
  assert.equal(of('太阴').branch, '酉')
  assert.deepEqual({ level: of('太阴').level, source: of('太阴').source }, { level: '旺', source: 'kb' })
})

test('三方四正十二宫全覆盖：每宫四员、序为本-对-合-合、主星带亮度辅煞不带', () => {
  const a = analyzeZiwei(盘命宫子())
  const byPalace = a.sanfangsizheng.byPalace
  assert.equal(byPalace.length, 12)
  assert.equal(byPalace.filter((e) => e.isSoul).length, 1, '恰一个命宫')
  for (const e of byPalace) {
    assert.deepEqual(e.members.map((m) => m.role), ['本宫', '对宫', '三合', '三合'])
    assert.equal(new Set(e.members.map((m) => m.branch)).size, 4)
    // 成员宫组与纯函数 sanfangSizheng 一致（同一几何，不是两套口径）
    const g = sanfangSizheng(e.branch)
    assert.deepEqual(e.members.map((m) => m.branch), g.all)
    for (const m of e.members) {
      for (const s of m.stars) {
        if (s.type === '主') {
          assert.ok(s.brightness && s.brightness.level, `主星 ${s.name} 应带亮度`)
        } else {
          assert.equal(s.brightness, null, `辅煞 ${s.name} 不该有亮度（KB 只讲主星庙陷）`)
        }
      }
    }
  }
})

test('notes 说清口径与缺口；门派分歧标 disputed，不替用户拍板', () => {
  const a = analyzeZiwei(盘命宫子())
  assert.ok(a.notes.some((n) => n.includes('kb-gap') || n.includes('未收')), '亮度缺口必须声明')
  assert.ok(a.notes.some((n) => n.includes('§8.1')), '三方四正口径要注明出处')
  assert.ok(a.notes.some((n) => n.includes('小限') && n.includes('流年')), '没做的要明说')
  assert.ok(a.disputed.length >= 1)
  assert.ok(a.disputed.some((d) => d.includes('得地') || d.includes('中间级')), '庙旺中间级分歧要标 disputed')
})

test('输入不是排盘产物就报错，不硬算', () => {
  assert.throws(() => analyzeZiwei({}), /palaces/)
  assert.throws(() => analyzeZiwei({ palaces: [] }), /十二宫/)
  assert.throws(() => analyzeZiwei(null), /palaces/)
})
