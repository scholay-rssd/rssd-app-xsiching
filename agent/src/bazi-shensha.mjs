// 八字神煞 —— 确定性查表，禁 LLM 硬算。
//
// bazi.mjs 从前排四柱、算十神与五行，但**不输出神煞**——而 docs/knowledge-base/data/
// bazi-rules.json 里这张 shenSha 规则表一直是齐的。缺的就是这一段：图鉴的「神煞册」
// 八个条目因此只能走研习途径点亮，遇见途径（排到自己盘上有这个神煞）永远不亮，
// 而三途径里遇见才是最自然的那条。本模块补的就是这个缺口——bazi.mjs 现已 import
// 它并挂上 chart.shenSha，下游在 backend/app/cultivation.py 的图鉴收录，
// 现按盘面 shenSha 走遇见途径点亮。
//
// 神煞全是**查表不是判断**：以日干查地支、以年支/日支查三合、空亡按旬——
// 每一条都能对着 KB 手工核。写成代码之后模型只须表达，不必凭记忆现推。
//
// 口径依据：docs/knowledge-base/data/bazi-rules.json §shenSha（每条自带 _desc）。
// **门派分歧一律照实标 disputed，不替用户拍板**：天乙贵人的庚辛取位、
// 阴干有无羊刃，规则表里已经用 _dispute 标出来了，这里原样带出去，
// 与 liuyao-duanfa / ziwei-duanfa 两层的做法一致。

import { loadBaziRules } from './data.mjs'

const R = loadBaziRules()
const SS = R.shenSha

export const ENGINE_VERSION = 'bazi-shensha@0.1.0'

// 图鉴键名口径：与 backend/sql/once/0002_seed_codex_entries.sql 里 shensha 册的
// entry_key 和
// backend/app/cultivation.py 的 SHENSHA_KEYS 严格一致。三处对不上，
// 遇见途径就会静默不点亮——错得毫无征兆，所以在这里写死。
//
// **注意这里现在没有门禁盯着。** 从前那两条交叉测试
// （test/crosslayer-keys.test.mjs、test/bazi-shensha.test.mjs）读的是
// frontend/public/codex-data/shensha.json，而那批 JSON 已随「数据只留库里一份」
// 整体删除；两条测试都写着「文件不在就直接 return」，于是现在一条断言都不跑。
// 改这张表之前请手工与 SQL 种子里的 entry_key 对一遍。
export const SHENSHA_KEYS = [
  '天乙贵人', '桃花', '驿马', '华盖', '羊刃', '禄神', '文昌', '空亡',
]

/** 以日干查地支的四个：查中即是。 */
const BY_DAY_GAN = [
  { key: '天乙贵人', rule: 'tianYiGuiRen' },
  { key: '羊刃', rule: 'yangRen' },
  { key: '禄神', rule: 'luShen' },
  { key: '文昌', rule: 'wenChang' },
]

/** 以年支**或**日支查的三个：两个起点各查一次，命中都算。 */
const BY_BRANCH = [
  { key: '桃花', rule: 'taoHua' },
  { key: '驿马', rule: 'yiMa' },
  { key: '华盖', rule: 'huaGai' },
]

function disputeOf(rule) {
  const d = SS[rule]?._dispute
  return d?.disputed ? { disputed: true, disputeNote: d.note } : {}
}

/** 目标支落在哪几柱上。没落上就是没有这个神煞——不硬凑。 */
function hits(pillars, targets) {
  const want = new Set([].concat(targets).filter(Boolean))
  return pillars
    .filter((p) => want.has(p.zhi))
    .map((p) => ({ pillar: p.name, zhi: p.zhi, ganzhi: p.ganzhi }))
}

/** 日柱所在旬 → 空亡两支。查不到旬（数据缺）时返回 null 而不是猜。 */
export function kongWangOf(dayGanzhi) {
  const xun = (SS.kongWang?.byXun || []).find((x) => x.members.includes(dayGanzhi))
  return xun ? { kongWang: xun.kongWang, xun: xun.xun } : null
}

/**
 * 神煞主入口。
 * @param chart bazi.computeBazi 的产物（要 pillars 四柱与 dayMaster）
 * @returns 命中的神煞数组；每条 {key, positions[], basis, disputed?, disputeNote?}
 *          **只返回命中的**——图鉴的遇见途径按「这张盘上真有」点亮，
 *          返回全部八条再各自标 false，会让「排到了」失去意义。
 */
export function computeShenSha(chart) {
  const pillars = chart?.pillars
  if (!Array.isArray(pillars) || pillars.length !== 4) return []
  const dayMaster = chart.dayMaster
  const dayPillar = pillars.find((p) => p.name === '日柱') || pillars[2]
  const yearPillar = pillars.find((p) => p.name === '年柱') || pillars[0]

  const out = []

  for (const { key, rule } of BY_DAY_GAN) {
    const target = SS[rule]?.byGan?.[dayMaster]
    if (!target) continue      // 羊刃只有五阳干有；阴干无（分歧，见 _dispute）
    const positions = hits(pillars, target)
    if (positions.length) {
      out.push({
        key,
        positions,
        basis: `日干${dayMaster} → ${[].concat(target).join('、')}`,
        ...disputeOf(rule),
      })
    }
  }

  for (const { key, rule } of BY_BRANCH) {
    // 年支与日支各查一次。两个起点得出同一支时只报一条，basis 里两个来路都写上——
    // 「年支查得 / 日支查得」在断语里是不同的话，合并成一条但不能丢掉来路。
    const froms = [
      { label: '年支', zhi: yearPillar?.zhi },
      { label: '日支', zhi: dayPillar?.zhi },
    ].filter((f) => f.zhi)
    const targets = new Map()
    for (const f of froms) {
      const t = SS[rule]?.byZhi?.[f.zhi]
      if (!t) continue
      targets.set(t, [...(targets.get(t) || []), `${f.label}${f.zhi}`])
    }
    for (const [target, sources] of targets) {
      const positions = hits(pillars, target)
      if (positions.length) {
        out.push({
          key,
          positions,
          basis: `${sources.join(' / ')} → ${target}`,
          ...disputeOf(rule),
        })
      }
    }
  }

  const kw = kongWangOf(dayPillar?.ganzhi)
  if (kw) {
    const positions = hits(pillars, kw.kongWang)
    if (positions.length) {
      out.push({
        key: '空亡',
        positions,
        basis: `日柱${dayPillar.ganzhi}属${kw.xun}，空${kw.kongWang.join('')}`,
      })
    }
  }

  return out
}
