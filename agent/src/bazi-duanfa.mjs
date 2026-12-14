// 八字断法层 —— 确定性，禁 LLM 硬算（红线③）。
//
// bazi.mjs 只做「排盘」（四柱干支、藏干十神、五行个数、大运）。断命真正吃力的一段是断法：
// 判日主强弱 → 取用神 → 定格局 → 看大运流年。其中「强弱评分」与「用神候选」**全是规则不是判断**：
// 得令是查表（旺相休囚死）、得地是藏干枚举、得势是天干计数、扶抑候选是生克推演。
//
// 以前这一段没人做，等于把半张盘丢给模型，让它凭记忆现推——推错了也没人拦得住。
// 写成代码之后：永远一致、可写 golden case、模型只需「表达」不必「推算」。
//
// 口径依据：docs/knowledge-base/13-八字四柱.md
//   §4.4 地支藏干（本气/中气/余气及其力量递减）
//   §5   十神（比劫/印帮扶日主，官杀/食伤/财克泄耗日主）
//   §6.1 日主强弱：得令 / 得地 / 得势 三维框架（月令权重最大）
//   §6.2 用神四法：扶抑为主 + 调候（冬喜丙丁暖局、夏喜壬癸润局）
//   §8   格局（从格/化气格争议大，本层不判，只在极端盘留提醒）
//
// 门派分歧处一律标 disputed，不替用户拍板：
//   - 藏干力量占比「无统一标准」（KB §4.4 明言），本层锁定一套并写明；
//   - 强弱临界带（接近中和）各派权重取舍不同，verdict 只说倾向；
//   - 调候与扶抑的取舍是大分歧点（KB §6.2 明言「各派结论常不一致」）。

export const ENGINE_VERSION = 'bazi-duanfa@0.1.0'

// §0.2 五行生克（与 liuyao-duanfa 同一套方向，写错一次都查不出来，所以查表不现推）
const SHENG = { 木: '火', 火: '土', 土: '金', 金: '水', 水: '木' } // 我生者
const KE = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' } // 我克者
const SHENG_ME = Object.fromEntries(Object.entries(SHENG).map(([a, b]) => [b, a])) // 生我者
const KE_ME = Object.fromEntries(Object.entries(KE).map(([a, b]) => [b, a])) // 克我者

const GAN_WX = { 甲: '木', 乙: '木', 丙: '火', 丁: '火', 戊: '土', 己: '土', 庚: '金', 辛: '金', 壬: '水', 癸: '水' }

// §5 十神归组：帮扶日主的两组（同我=比劫、生我=印），克泄耗的三组（克我=官杀、我生=食伤、我克=财）
const HELPER_SHISHEN = new Set(['比肩', '劫财', '正印', '偏印'])

// ── 量化口径（锁定声明）────────────────────────────────────────
// KB §4.4 明言力量占比「无统一标准」、§6.1 只给「月令约占 40–50%」的定性权重。
// 产品要做打分就必须先锁定一套并注明——这里锁定为：
//   得令满分 40（月令为提纲，取 §6.1 权重区间下限）
//   得地满分 30：藏干按 本气10 / 中气5 / 余气2 递减（§4.4「本气>中气>余气」的序，比值从简）
//   得势满分 30：天干每一枚帮扶（比劫/印）计 10 分（除日主外最多三枚，恰好封顶）
//   总分 0–100，50 为中和轴。
const W = {
  deLingMax: 40,
  // 旺相休囚死 → 得令分。旺/相（同我/生我当令）= 得令；休囚死递减。
  deLingByState: { 旺: 40, 相: 30, 休: 15, 囚: 10, 死: 0 },
  deDiMax: 30,
  deDiByRole: { 本气: 10, 中气: 5, 余气: 2 },
  deShiMax: 30,
  deShiPerGan: 10,
  // 临界带：总分落在 [40,60] 一律标 disputed（各派对权重与藏干占比取舍不同，
  // 这个区间里换一套口径结论就可能翻转，所以只说倾向不下定论）
  neutralLo: 45,
  neutralHi: 55,
  disputedLo: 40,
  disputedHi: 60,
}

/**
 * §6.1 得令：日主五行在月令（月支本气五行）下的旺相休囚死。
 * 口径与六爻层同一张表（以月令为主语）：
 *   当令者旺 / 月令生者相 / 生月令者休 / 克月令者囚 / 月令克者死
 * 「同我/生我当令」= 得令（比劫月、印月），对应 旺/相。
 */
export function wangShuai(element, monthElement) {
  if (!element || !monthElement) return null
  if (element === monthElement) return '旺'
  if (SHENG[monthElement] === element) return '相' // 月生我
  if (SHENG[element] === monthElement) return '休' // 我生月
  if (KE[element] === monthElement) return '囚' // 我克月
  if (KE[monthElement] === element) return '死' // 月克我
  return null
}

function pillarOf(chart, name, fallbackIdx) {
  const ps = chart?.pillars ?? []
  return ps.find((p) => p.name === name) ?? ps[fallbackIdx] ?? null
}

/**
 * §6.1 日主强弱三维评分。输入是 computeBazi 的产物（pillars 含 cangGan 十神）。
 *
 * verdict 只说**倾向**：偏强 / 偏弱 / 中和(disputed)。
 * 接近临界（总分落在 [40,60]）一律 disputed:true——因为得令 40 还是 50、
 * 藏干 60/30/10 还是按司令日数分，各派取舍不同，临界带里换一套口径结论就可能翻转。
 */
export function dayMasterStrength(chart) {
  const dayMaster = chart?.dayMaster
  const dayWX = GAN_WX[dayMaster]
  if (!dayMaster || !dayWX) throw new Error('chart.dayMaster 缺失或不是天干，无法判强弱')
  const monthP = pillarOf(chart, '月柱', 1)
  if (!monthP?.cangGan?.length) throw new Error('月柱藏干缺失，无法判得令（月令是提纲，缺它整套评分不成立）')

  // ── 得令（§6.1：月令权重最大，满分 40）──────────────────
  // 月支**本气**五行为令（§5.3：本气代表该支的主气）。
  const benQiStem = monthP.cangGan.find((s) => s.role === '本气') ?? monthP.cangGan[0]
  const state = wangShuai(dayWX, benQiStem.wuxing)
  const deLingScore = W.deLingByState[state] ?? 0
  const deLing = {
    monthZhi: monthP.zhi,
    benQi: benQiStem.gan,
    benQiWuxing: benQiStem.wuxing,
    benQiShiShen: benQiStem.shiShen ?? null,
    state, // 旺相休囚死
    deLing: state === '旺' || state === '相', // 同我/生我当令 = 得令（比劫月、印月）
    score: deLingScore,
    basis: `月支${monthP.zhi}本气${benQiStem.gan}(${benQiStem.wuxing})，日主${dayWX}于此为「${state}」→ ${deLingScore}分`,
  }

  // ── 得地（§6.1 通根，满分 30）────────────────────────────
  // 四柱地支藏干中帮扶日主（比劫/印）者皆算根，按 本气10/中气5/余气2 递减（§4.4 的序）。
  // 月支藏干也计入——得令看的是「当令状态」，得地看的是「有根可通」，是两回事；
  // 月支因此被看了两眼，这正是「月令权重最大」的传统体现。
  const roots = []
  let deDiRaw = 0
  for (const p of chart.pillars) {
    for (const s of p.cangGan ?? []) {
      if (!HELPER_SHISHEN.has(s.shiShen)) continue
      const weight = W.deDiByRole[s.role] ?? 0
      deDiRaw += weight
      roots.push({ pillar: p.name, zhi: p.zhi, gan: s.gan, role: s.role, shiShen: s.shiShen, weight })
    }
  }
  const deDiScore = Math.min(deDiRaw, W.deDiMax)
  const deDi = {
    score: deDiScore,
    raw: deDiRaw, // 封顶前的原始和，供核对
    roots,
    basis: roots.length
      ? `通根：${roots.map((r) => `${r.zhi}藏${r.gan}(${r.role}${r.shiShen})`).join('、')} → ${deDiRaw}分${deDiRaw > W.deDiMax ? `，封顶${W.deDiMax}` : ''}`
      : '四支藏干无比劫无印，日主无根',
  }

  // ── 得势（§6.1 党众，满分 30）────────────────────────────
  // 天干中比劫/印绶的数量（日主自己不算自己的党）。每枚 10 分，三枚封顶。
  // 注意输入结构的一个坑：bazi.mjs 把**所有**与日干同字的天干都标 ganShiShen='日主'
  // （含年干月干时干），而年干甲对甲日主分明是一枚比肩党羽。所以这里按柱位排除日柱，
  // 其余柱同字者按比肩计——漏掉它，甲寅年甲日这类盘的得势会凭空少一截。
  const helpers = chart.pillars
    .filter((p) => p.name !== '日柱')
    .filter((p) => p.gan === dayMaster || HELPER_SHISHEN.has(p.ganShiShen))
    .map((p) => ({ pillar: p.name, gan: p.gan, shiShen: p.gan === dayMaster ? '比肩' : p.ganShiShen }))
  const deShiScore = Math.min(helpers.length * W.deShiPerGan, W.deShiMax)
  const deShi = {
    score: deShiScore,
    helpers,
    basis: helpers.length
      ? `天干帮扶：${helpers.map((h) => `${h.pillar}${h.gan}(${h.shiShen})`).join('、')} → ${deShiScore}分`
      : '天干无比劫无印，日主无党',
  }

  // ── 合计与倾向 ────────────────────────────────────────────
  const score = deLingScore + deDiScore + deShiScore
  const inBand = score >= W.disputedLo && score <= W.disputedHi
  let verdict
  if (score > W.neutralHi) verdict = '偏强'
  else if (score < W.neutralLo) verdict = '偏弱'
  else verdict = '中和(disputed)' // 中和本身就是各派最吵的结论，一律 disputed
  const disputed = inBand
  const disputedReason = disputed
    ? `总分${score}落在临界带[${W.disputedLo},${W.disputedHi}]：得令权重取40还是50、藏干占比按60/30/10还是司令日数分，各派取舍不同，临界带里换一套口径结论就可能翻转（KB §4.4/§6.1 均明言量化无统一标准），故只说倾向`
    : null

  return {
    score,
    deLing,
    deDi,
    deShi,
    verdict,
    disputed,
    disputedReason,
    basis: [deLing.basis, deDi.basis, deShi.basis, `合计${score}/100（50为中和轴）→ ${verdict}`],
  }
}

/**
 * §6.2 用神候选——扶抑法为主，只给候选与理由，不下最终定论。
 * 身强 → 克泄耗（官杀/食伤/财）为候选；身弱 → 生扶（印/比劫）为候选。
 * 中和(disputed) → 两组都列出，明说引擎不替用户拍板。
 *
 * @param strength dayMasterStrength 的产物
 * @param dayMaster 日干
 */
export function yongshenCandidates(strength, dayMaster) {
  const dayWX = GAN_WX[dayMaster]
  if (!dayWX) throw new Error('dayMaster 不是天干，无法取用神候选')

  // 五组候选全部由日主五行推演（§5 十神即五种生克关系）
  const yi = [ // 抑：克泄耗
    { shiShen: '官杀', wuxing: KE_ME[dayWX], reason: `身强宜克：${KE_ME[dayWX]}克${dayWX}，官杀制身` },
    { shiShen: '食伤', wuxing: SHENG[dayWX], reason: `身强宜泄：${dayWX}生${SHENG[dayWX]}，食伤泄秀` },
    { shiShen: '财', wuxing: KE[dayWX], reason: `身强宜耗：${dayWX}克${KE[dayWX]}，财星耗身` },
  ]
  const fu = [ // 扶：生扶
    { shiShen: '印', wuxing: SHENG_ME[dayWX], reason: `身弱宜生：${SHENG_ME[dayWX]}生${dayWX}，印绶生身` },
    { shiShen: '比劫', wuxing: dayWX, reason: `身弱宜扶：${dayWX}同气，比劫帮身` },
  ]

  if (strength.verdict === '偏强') return { direction: '抑', candidates: yi }
  if (strength.verdict === '偏弱') return { direction: '扶', candidates: fu }
  // 中和：两组都给。这不是和稀泥——临界带里扶抑方向本身就是各派分歧点，
  // 引擎给全候选，由解读者（或更高层）按具体盘面取舍。
  return {
    direction: '中和两可(disputed)',
    candidates: [
      ...yi.map((c) => ({ ...c, reason: `若按偏强论——${c.reason}` })),
      ...fu.map((c) => ({ ...c, reason: `若按偏弱论——${c.reason}` })),
    ],
  }
}

/**
 * §6.2 调候提示（《穷通宝鉴》口径）：
 *   冬月（亥子丑）生者喜见丙丁火暖局；夏月（巳午未）生者喜见壬癸水润局。
 * 只作**提示候选**并整体标 disputed——调候与扶抑的取舍是大分歧点
 * （KB §6.2 明言「各派结论常不一致」，建议「扶抑+调候为主框架、仅供参考」）。
 * 其余月份不给（春秋气候中平，寒暖不是主要矛盾）。
 */
export function tiaohouHint(monthZhi) {
  if (['亥', '子', '丑'].includes(monthZhi)) {
    return {
      season: '冬（亥子丑）',
      wuxing: '火',
      gan: ['丙', '丁'],
      reason: '冬月金水寒，喜丙丁火暖局（《穷通宝鉴》调候，KB §6.2）',
      disputed: true,
      disputedReason: '调候与扶抑孰先，各派取舍不一；若扶抑用神与调候之神相悖，引擎不替用户拍板',
    }
  }
  if (['巳', '午', '未'].includes(monthZhi)) {
    return {
      season: '夏（巳午未）',
      wuxing: '水',
      gan: ['壬', '癸'],
      reason: '夏月木火燥，喜壬癸水润局（《穷通宝鉴》调候，KB §6.2）',
      disputed: true,
      disputedReason: '调候与扶抑孰先，各派取舍不一；若扶抑用神与调候之神相悖，引擎不替用户拍板',
    }
  }
  return null
}

/**
 * 断法主入口。
 * @param chart computeBazi 的产物（pillars[]（含 gan/zhi/ganWuxing/ganShiShen/cangGan）、dayMaster、wuxing 计数）
 * @returns {engineVersion, strength, yongshen, notes, disputed}
 */
export function analyzeBazi(chart) {
  if (!chart?.pillars?.length) throw new Error('chart.pillars 缺失，不是合法八字盘')
  const strength = dayMasterStrength(chart)
  const monthP = pillarOf(chart, '月柱', 1)
  const fuyi = yongshenCandidates(strength, chart.dayMaster)
  const tiaohou = tiaohouHint(monthP?.zhi)

  const notes = [
    // bazi.mjs 的 wuxing 计数只加天干与地支本气（见 computeBazi 注释「地支本气计入」）
    '五行个数(chart.wuxing)只计天干与地支本气，藏干中气余气未计入五行个数；本层得地评分已按藏干全量另算',
    `强弱量化口径系本引擎锁定：得令${W.deLingMax}/得地${W.deDiMax}/得势${W.deShiMax}，藏干按本气${W.deDiByRole.本气}中气${W.deDiByRole.中气}余气${W.deDiByRole.余气}递减——KB §4.4 明言占比无统一标准，换口径分值会变但方向框架不变`,
    '未计合会刑冲对旺衰的改变（三合会局/六合化气/冲根等），亦未判从格与化气格（KB §8.2：其成格破格判定争议大，是自动排盘最易误判处）',
  ]
  // §8.2 极端偏枯盘：扶抑框架可能整个不适用（当从不从反成大忌），如实提醒
  if (strength.score <= 15 || strength.score >= 85) {
    notes.push(`总分${strength.score}属极端偏枯，或成从格/专旺格（KB §8.2），扶抑候选在此类盘上可能整体不适用，宜人工复核`)
  }

  return {
    engineVersion: ENGINE_VERSION,
    dayMaster: { gan: chart.dayMaster, wuxing: GAN_WX[chart.dayMaster] },
    strength,
    yongshen: {
      method: '扶抑为主', // §6.2 四法取扶抑为主框架（KB 落地建议），通关/病药不做——需通盘理解，不是查表能穷尽
      direction: fuyi.direction,
      candidates: fuyi.candidates,
      tiaohou, // 冬夏月才有；调候与扶抑取舍 disputed
    },
    notes,
    disputed: [
      '藏干力量占比（本气/中气/余气之比）无统一标准，本层锁定 10/5/2 仅为一家口径',
      '强弱临界带（总分40–60）内结论各派可能翻转，verdict 只说倾向不下定论',
      '调候与扶抑的取舍是大分歧点，tiaohou 只是提示候选，不参与扶抑评分',
      '从格/化气格未判：极端偏枯盘的扶抑候选可能整体不适用',
    ],
  }
}
