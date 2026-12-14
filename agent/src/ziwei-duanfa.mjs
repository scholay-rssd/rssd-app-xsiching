// 紫微断法层 —— 确定性，禁 LLM 硬算。
//
// ziwei.mjs 只做「排盘」（安命身宫、十四主星、生年四化、辅煞归宫）。断盘真正吃力的
// 一段是判读的前两步：看一颗星旺不旺（庙旺利陷）、看一个宫强不强（三方四正组合参断）。
// 这两件事**全是查表不是判断**：亮度是 14 主星 × 12 地支的格子，三方四正是
// 六冲 + 三合的几何。写成代码之后：永远一致、可写金标测试、模型只需「表达」不必「推算」。
//
// 口径依据：docs/knowledge-base/14-紫微斗数.md §8.1（三方四正）、§8.2（星曜庙旺利陷）。
// 本层只给要素与候选（亮度、宫组、组合成员），不下最终吉凶定论——断语由解读层表达。
//
// ★ 亮度表的诚实声明（比实现本身重要）：
//   KB §8.2 只给了两条可手核的锚点——
//     「太阳庙于巳午（中天当阳），陷于戌亥子（日落）；
//       太阴旺于酉戌亥子（夜生月明），陷于卯辰巳午。」
//   并把完整的 14×12 评级表（~168 格）明确标注为「⚠️ 需补权威来源」
//   （§8.2 警示、§10.2 数据表清单、§11 存疑 #5）。中间级（得地/利/平）各派出入大，
//   16-来源治理篇也要求「找到明确版本完整扫描本后再裁决庙旺」。
//   所以本引擎**只收 KB 给到的格子**，其余一律 {level:'未收', source:'kb-gap'}——
//   宁可如实说没收录，绝不从模型记忆里编一张表出来替 KB 拍板。

import { derived, loadGanzhi } from './data.mjs'

const GZ = loadGanzhi()
// 地支名 → ganzhi.json 条目（liuchong / sanhe 都在里面，不硬编几何）
// 派生快照走 derived()：它是一次**复制**，mergeInPlace 的就地改写够不着，
// 事实源换版后必须重建，否则会排出「名按新表、象按旧表」的盘（见 data.mjs）。
const zhiInfo = derived(() => Object.fromEntries(GZ.dizhi.map((z) => [z.name, z])))

export const ENGINE_VERSION = 'ziwei-duanfa@0.1.0'

// 十四主星（与 ziwei.mjs 的 MAJOR14 同一份名单；type==='主' 的星）
export const MAJOR14 = [
  '紫微', '天机', '太阳', '武曲', '天同', '廉贞', '天府',
  '太阴', '贪狼', '巨门', '天相', '天梁', '七杀', '破军',
]

// §8.2 的分级词汇（KB 原文：庙、旺、得地、利、平、不（陷））。
// 「未收」不是等级，是本引擎对 KB 缺口的如实标注。
export const BRIGHTNESS_LEVELS = ['庙', '旺', '得地', '利', '平', '陷']

/**
 * §8.2 庙旺落陷表 —— **只含 KB 明文给出的格子**。
 * 太阳：庙于巳午、陷于戌亥子；太阴：旺于酉戌亥子、陷于卯辰巳午。
 * 其余 12 主星以及太阳/太阴的未列地支，KB 均未给（存疑 #5），一律按 kb-gap 处理。
 *
 * ⚠️ **连这 13 格本身也待复核（2026-08 联网核底本时发现）。**
 * 已定位到合格底本：明刊《新鋟希夷陳先生紫微斗數全書》卷五「論諸星同位垣各司所宜
 * 分別富貴貧賤夭壽」，日本国立公文書館内閣文庫藏（sources.json 的 SCAN-ZIWEI-NANYANGTANG）。
 * 拿它抽读比对，下面这两颗星的分级对不上：
 *   · 太阳巳位：本表作「庙」，明刊本作「旺」（明刊本廟的是卯、午）
 *   · 太阴亥子：本表作「旺」，明刊本作「廟」（明刊本旺的是酉、戌）
 * 看着像是把「廟」与「旺」合并之后的现代口径，而非底本原样。
 *
 * **仍然没有据底本补表**，理由不是懒：那次判读是单遍影像识读，只有紫微、天府两颗
 * 做过独立复核，其余存在自相矛盾（天梁同一地支同时落在廟与旺）、未读到（文曲）、
 * 被裁切遮住而靠推断补齐（七殺）的条目。拿这种读数填 168 格，
 * 与本引擎明令拒绝的「从模型记忆里补格子」是同一类错，只是换了个来源。
 * 补表的正路是逐星二次校读，且要先把冊二的定位 URL 找出来（现登记的是冊一）。
 */
const BRIGHTNESS_TABLE = {
  太阳: { 巳: '庙', 午: '庙', 戌: '陷', 亥: '陷', 子: '陷' },
  太阴: { 酉: '旺', 戌: '旺', 亥: '旺', 子: '旺', 卯: '陷', 辰: '陷', 巳: '陷', 午: '陷' },
}

/**
 * 查某主星在某地支的亮度。
 * @returns {level, source}；KB 给到的格子 source='kb'，缺格 {level:'未收', source:'kb-gap'}。
 *          非十四主星返回 null（KB §8.2 只讲主星庙陷，辅煞不在此表）。
 */
export function starBrightness(star, branch) {
  if (!MAJOR14.includes(star)) return null
  const level = BRIGHTNESS_TABLE[star]?.[branch]
  return level ? { level, source: 'kb' } : { level: '未收', source: 'kb-gap' }
}

/**
 * §8.1 三方四正宫组：本宫 + 对宫 + 三合两宫。
 * KB 规则：对宫恒为地支六冲位（子午、丑未…）；三合方恒为三合局另两位
 * （申子辰、寅午戌、巳酉丑、亥卯未）。冲/合关系取自 ganzhi.json，不在这里重抄。
 */
export function sanfangSizheng(branch) {
  const z = zhiInfo()[branch]
  if (!z) return null
  const opposite = z.liuchong
  // sanhe.group 是固定序（长生-帝旺-墓库），剔掉本支即三合两宫，顺序确定可测
  const trine = z.sanhe.group.filter((b) => b !== branch)
  return { self: branch, opposite, trine, all: [branch, opposite, ...trine] }
}

/**
 * 断法主入口。
 * @param chart ziwei.computeZiwei 的产物（要 palaces 十二宫，每宫 branch/palace/isSoul/stars）
 * @returns {engineVersion, brightness, sanfangsizheng, notes, disputed}
 *   brightness      —— 逐宫逐主星的 {star, branch, palace, level, source}（恰 14 条）
 *   sanfangsizheng  —— { byPalace: 十二宫各自的宫组, soulGroup: 命宫的单独摘出 }
 *     soulGroup 即 KB §8.1 的「命—财—官」主轴：命宫(本) + 迁移(对) + 财帛 + 官禄，
 *     各成员带主星与亮度，供解读层「组合参断」。
 */
export function analyzeZiwei(chart) {
  const palaces = chart?.palaces
  if (!Array.isArray(palaces) || palaces.length !== 12) {
    throw new Error('analyzeZiwei 需 ziwei.computeZiwei 产物（palaces 十二宫齐全）')
  }
  const byBranch = Object.fromEntries(palaces.map((p) => [p.branch, p]))

  // ① 逐宫逐主星亮度（§8.2）。十四主星恰各落一宫，所以恰 14 条。
  const brightness = []
  for (const p of palaces) {
    for (const s of p.stars ?? []) {
      if (s.type !== '主') continue
      const b = starBrightness(s.name, p.branch)
      brightness.push({ star: s.name, branch: p.branch, palace: p.palace, level: b.level, source: b.source })
    }
  }

  // 宫组成员的星曜标注：主星带亮度，辅/煞不带（KB §8.2 只讲主星庙陷，没有的不编）
  const annotate = (p, role) => ({
    role,
    branch: p.branch,
    palace: p.palace,
    stars: (p.stars ?? []).map((s) => ({
      name: s.name,
      type: s.type,
      sihua: s.sihua ?? null,
      brightness: s.type === '主' ? starBrightness(s.name, p.branch) : null,
    })),
  })

  // ② 每宫的三方四正（§8.1）：成员序固定为 本宫、对宫、三合×2，方便快照测试
  const byPalace = palaces.map((p) => {
    const g = sanfangSizheng(p.branch)
    return {
      branch: p.branch,
      palace: p.palace,
      isSoul: !!p.isSoul,
      group: { 本宫: g.self, 对宫: g.opposite, 三合: g.trine },
      members: [
        annotate(p, '本宫'),
        annotate(byBranch[g.opposite], '对宫'),
        ...g.trine.map((b) => annotate(byBranch[b], '三合')),
      ],
    }
  })

  // ③ 命宫的三方四正单独摘出（KB §8.1：命+迁+财+官 = 一生格局主轴「命—财—官」）
  const soulEntry = byPalace.find((e) => e.isSoul) ?? null
  const soulGroup = soulEntry
    ? { ...soulEntry, axis: soulEntry.members.map((m) => m.palace) }
    : null

  return {
    engineVersion: ENGINE_VERSION,
    brightness,
    sanfangsizheng: { byPalace, soulGroup },
    notes: [
      '亮度分级按 KB 14 §8.2：KB 只给了太阳（庙巳午/陷戌亥子）与太阴（旺酉戌亥子/陷卯辰巳午）两条锚点；' +
        '完整 14×12 表 KB 明确标注「需补权威来源」（§10.2、存疑#5），未收之格一律 {level:未收, source:kb-gap}，不编造',
      '三方四正按 KB 14 §8.1：对宫=六冲位、三合=三合局另两位，冲合关系取自 ganzhi.json',
      '本层只给要素与候选（亮度、宫组、成员星曜），不下最终吉凶定论',
      '格局识别（紫府同宫/杀破狼等 §8.3）、小限、流年未实现；大限另见 ziwei-daxian.mjs',
    ],
    disputed: [
      '庙旺利陷的中间级（得地/利/平）古籍与各派表格出入大（KB 14 存疑#5）；' +
        '本引擎在 KB 补全权威表之前不采任何单派表，缺格如实标 未收/kb-gap',
      '生年四化流派分歧（庚干科忌为最，KB 14 存疑#1）在排盘层（ziwei.mjs/ziwei.json）已锁全书版；' +
        '本层照录 chart 上的四化标记，不替用户换流派',
    ],
  }
}
