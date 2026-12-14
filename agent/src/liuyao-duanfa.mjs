// 六爻断法层 —— 确定性，禁 LLM 硬算。
//
// liuyao.mjs 只做「装卦」（纳甲六亲世应六神旬空动变）。断卦真正吃力的一段是断法：
// 取用神 → 定元忌神 → 判旺衰 → 看动变 → 定应期。这些**全是规则不是判断**：
// 用神取用是查表、旺衰是查表、合冲是查表、应期是候选枚举。
//
// 以前这一段没人做，等于把半张盘丢给模型，让它凭记忆现推——推错了也没人拦得住。
// 写成代码之后：永远正确、可写 golden case、模型只需「表达」不必「推算」。
//
// 口径依据：docs/knowledge-base/11-六爻纳甲（金钱卦）.md §9。
// 门派分歧处（土的进退、旬空真假、反伏吟卦级判法）一律标 disputed，不替用户拍板。

import { derived, loadGanzhi, loadLiuyao } from './data.mjs'

const GZ = loadGanzhi()
const LY = loadLiuyao()
// 下面四处都是**派生快照**（复制），mergeInPlace 的就地改写够不着，
// 换版后必须重建——与 liuyao.mjs / meihua.mjs / ziwei-duanfa.mjs 同一口径，见 data.mjs。
//
// 这四处在首轮改造里被漏掉了，原因值得记一笔：本文件第 170 行曾有一个**裸 NUL 字节**，
// `file` 判它为 data，于是 grep/rg 全部**静默跳过整份文件**——不是报错，是当它不存在。
// 13 术里唯一一个 grep 看不见的引擎，恰好就是唯一一个还留着未改快照的。
// 审计工具的盲区和 bug 的位置完全重合。NUL 已改成转义写法，普通 grep 现在扫得到。
const zhiInfo = derived(() => Object.fromEntries(GZ.dizhi.map((z) => [z.name, z])))

const SHENG = { 木: '火', 火: '土', 土: '金', 金: '水', 水: '木' } // 我生者
const KE = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' } // 我克者
const SHENG_ME = Object.fromEntries(Object.entries(SHENG).map(([a, b]) => [b, a])) // 生我者
const KE_ME = Object.fromEntries(Object.entries(KE).map(([a, b]) => [b, a])) // 克我者

// 各宫首卦 = 八纯卦（上下同一卦）。伏神就从这里取。
const palaceHead = derived(() => Object.fromEntries(
  LY.hexagrams.filter((h) => h.binary.slice(0, 3) === h.binary.slice(3)).map((h) => [h.palace, h]),
))

// §9.8 三合局。取自 ganzhi.json 的 sanhe 表，不在这里再抄一份地支组合——
// 抄一份就等于给自己留一处会和数据漂移的硬编码。
const sanheTable = derived(() => GZ.sanhe.map((g) => ({ members: g.members, hua: g.hua })))

// 五行之墓库 = 该五行三合局里 role 为「墓库」的那一支（水墓辰、木墓未、火墓戌、金墓丑）。
// 同样从数据推，不硬编。
const muTable = derived(() => Object.fromEntries(
  GZ.sanhe
    .map((g) => [g.hua, g.members[g.roles.indexOf('墓库')]])
    .filter(([, branch]) => branch),
))
// 土无自己的三合局，四土（辰戌丑未）本身就是四库。土爻入不入墓门派说法不一
// （有主张土墓在辰者，有主张土不入墓者），所以这里不给土定墓——见 disputed。

/**
 * §9.2 伏神：用神不上卦时，取**本宫首卦**同位爻为伏神，本卦该位之爻即飞神。
 *
 * 用神不上卦是六爻里的常见局面（六亲只有五种、爻只有六个），不取伏神这一卦就断不下去。
 * 首卦表一直就在 liuyao.json 里（八纯卦），从前只是没接。
 *
 * 伏神旺衰、飞神生克伏神与否（飞来克伏、伏去克飞…）门派细则不一，
 * 这里只给「伏在哪一爻之下、是什么」这层确定的事实，不下吉凶断语。
 */
export function findFushen(chart, wanted) {
  const head = palaceHead()[chart?.primary?.palace]
  if (!head || !wanted) return null
  const hit = head.lines.find((l) => l.relative === wanted)
  if (!hit) return null
  const fei = (chart.lines || []).find((l) => l.position === hit.position) || null
  return {
    relative: wanted,
    position: hit.position,
    najia: hit.ganzhi,
    element: hit.element,
    fromHexagram: head.name,
    fromPalace: head.palace,
    // 飞神：本卦压在伏神上面的那一爻
    fei: fei && { position: fei.position, najia: fei.najia, element: fei.element, relative: fei.relative },
  }
}

// ── 取用神：唯一需要「理解」的一步 ──────────────────────────────
// 其余全是规则（旺衰查表、合冲查表、应期枚举），唯独「这句话在问什么」要读懂人话。
// 关键词表覆盖不了「问买房」「想换个工作行不行」这类说法——试过，很脆。
//
// 所以分工是：**用神由调用方（模型）判定**，引擎只做两件事——
//   ① 校验它给的是合法六亲，不是编的
//   ② 拿这个用神把后面的规则算完
// 关键词表降级为**兜底提示**，模型没给时用，并在 notes 里标明来源。

const RELATIVES = ['妻财', '官鬼', '父母', '子孙', '兄弟']

/** §9.1 用神取用参考表：所问之事 → 六亲。仅作兜底与提示，不是权威判定。 */
export const YONGSHEN_TABLE = [
  { relative: '妻财', topics: ['求财', '财运', '赚钱', '经商', '生意', '买卖', '薪', '工资', '投资', '妻', '老婆', '女友', '价格'] },
  { relative: '官鬼', topics: ['功名', '官职', '升迁', '事业', '工作', '职', '考试', '面试', '官非', '讼', '病', '疾', '丈夫', '老公', '男友'] },
  { relative: '父母', topics: ['父母', '爸', '妈', '长辈', '文书', '合同', '房', '车', '学业', '学习', '文凭', '消息', '雨'] },
  { relative: '子孙', topics: ['子女', '孩子', '儿', '女儿', '晚辈', '平安', '消灾', '医药', '六畜', '避祸', '宠物'] },
  { relative: '兄弟', topics: ['兄弟', '姐妹', '朋友', '同事', '合伙', '竞争', '破财', '劫夺'] },
]

/** 从所问之事推用神六亲。命不中则返回 null，交由调用方按世应断。 */
export function pickYongshen(question = '') {
  const q = String(question)
  for (const row of YONGSHEN_TABLE) {
    if (row.topics.some((t) => q.includes(t))) return row.relative
  }
  return null
}

/** 校验调用方给的用神是不是合法六亲——防它编一个「财神」出来。 */
export function isValidRelative(relative) {
  return RELATIVES.includes(relative)
}

/** §9.3 旺相休囚死：以月建五行为令。 */
export function wangShuai(element, monthElement) {
  if (!element || !monthElement) return null
  // 口径全部以**月令**为主语（KB §9.3）：
  //   当令者旺 / 月令生者相 / 生月令者休 / 克月令者囚 / 月令克者死
  // 春（寅卯月，木）：旺木 相火 休水 囚金 死土 —— 拿这一行对答案最快。
  if (element === monthElement) return '旺'
  if (SHENG[monthElement] === element) return '相' // 月生我
  if (SHENG[element] === monthElement) return '休' // 我生月
  if (KE[element] === monthElement) return '囚' // 我克月 → 克月令者囚
  if (KE[monthElement] === element) return '死' // 月克我 → 月令克者死
  return null
}

/** 两支关系：冲 / 合 / 无。数据来自 ganzhi.json（liuchong / liuhe）。 */
export function branchRelation(a, b) {
  if (!a || !b) return null
  const za = zhiInfo()[a]
  if (!za) return null
  if (za.liuchong === b) return '冲'
  if (za.liuhe?.with === b) return '合'
  return null
}

/** §9.2 以用神五行为轴定四种角色。 */
export function shenRoles(yongElement) {
  if (!yongElement) return null
  return {
    用神: yongElement,
    原神: SHENG_ME[yongElement], // 生用神者
    忌神: KE_ME[yongElement], // 克用神者
    仇神: KE_ME[SHENG_ME[yongElement]], // 克原神者
  }
}

/**
 * 断法主入口。
 * @param chart liuyao.buildChart 的产物
 * @param opts  {question, yongshen, monthZhi}
 *   yongshen —— 调用方（模型）判定的用神六亲。它最懂「这句话在问什么」，
 *     引擎只校验合法性。不给则退回关键词表兜底，并在 notes 里标明。
 *   monthZhi —— 月建地支。**通常不必给**：buildChart 已按节气把月建算进盘里
 *   （chart.month.zhi），engine.ts 的 /liuyao/analyze 会优先用它。
 *   只在回放没带月建的旧盘时才需要显式传。缺月建时旺衰与月破一律不推。
 */
export function analyze(chart, opts = {}) {
  const { question = '', monthZhi = null, yongshen = null } = opts
  const monthElement = monthZhi ? zhiInfo()[monthZhi]?.wuxing ?? null : null
  const dayZhi = chart?.day?.zhi ?? null
  const kong = chart?.day?.kong ?? []
  const lines = chart?.lines ?? []

  // 用神优先取调用方判定的；非法值当没给，退兜底并留痕（不静默吞掉）
  const given = yongshen && isValidRelative(yongshen) ? yongshen : null
  const guessed = given ? null : pickYongshen(question)
  const wanted = given ?? guessed
  const candidates = lines.filter((l) => l.relative === wanted)

  // §9.1 用神两现：持世 > 临日辰 > 发动，择一为准并说明理由
  let yong = null
  let pickReason = null
  if (candidates.length === 1) {
    yong = candidates[0]
    pickReason = '用神独现'
  } else if (candidates.length > 1) {
    const byWorld = candidates.find((l) => l.isWorld)
    const byDay = candidates.find((l) => l.najia?.endsWith(dayZhi ?? '\u0000'))
    const byMoving = candidates.find((l) => l.moving)
    yong = byWorld ?? byDay ?? byMoving ?? candidates[0]
    pickReason = byWorld ? '用神两现，取持世者' : byDay ? '用神两现，取临日辰者'
      : byMoving ? '用神两现，取发动者' : '用神两现，取初见者'
  }

  const notes = []
  if (yongshen && !given) {
    notes.push(`「${yongshen}」不是六亲（只能是妻财/官鬼/父母/子孙/兄弟），已忽略`)
  }
  if (guessed) notes.push(`用神由关键词表兜底推得（${guessed}）；宜由解读者按所问确认`)
  if (!wanted) notes.push('未能确定用神；宜以世爻与整体卦气参详，不要硬凑')
  // §9.2 用神不上卦 → 取伏神。
  // 从前这里只留一句「本引擎不取伏神（需八宫首卦表）」——而那张表就在已加载的
  // liuyao.json 里（八纯卦即各宫首卦）。用神不上卦是常见局面，不取伏神这一卦就断不下去，
  // 模型只好绕开引擎自己找，找错也没人拦。
  let fushen = null
  if (wanted && candidates.length === 0) {
    fushen = findFushen(chart, wanted)
    if (fushen) {
      notes.push(`用神${wanted}不上卦，伏于${fushen.position}爻之下（本宫首卦「${fushen.fromHexagram}」）`)
    } else {
      notes.push(`用神${wanted}不上卦，本宫首卦里也没有，无伏神可取；请如实说明而非臆断`)
    }
  }

  // 元神/忌神/仇神以**用神五行**为轴。用神伏着时五行照样知道（伏神取自本宫首卦），
  // 所以这几位仍算得出来——从前 roles 只看上卦的那一爻，用神不上卦就整段为 null，
  // 而那恰恰是最需要看元忌神来判事情有没有救的局面。
  const roles = shenRoles(yong?.element ?? fushen?.element)
  if (!monthZhi) notes.push('未提供月建，旺衰与月破一律不推')

  const decorate = (line) => {
    if (!line) return null
    const state = wangShuai(line.element, monthElement)
    const rel = branchRelation(line.zhi ?? line.najia?.slice(-1), dayZhi)
    const monthRel = monthZhi ? branchRelation(line.zhi ?? line.najia?.slice(-1), monthZhi) : null
    return {
      position: line.position,
      najia: line.najia,
      element: line.element,
      relative: line.relative,
      moving: !!line.moving,
      kong: !!line.kong,
      isWorld: !!line.isWorld,
      isResponse: !!line.isResponse,
      changedTo: line.changedTo ?? null,
      wangShuai: state,
      // 月破：月建冲之。缺月建不推。
      yuePo: monthRel === '冲' ? true : monthZhi ? false : null,
      dayRelation: rel, // 与日辰的冲/合
      // §9.4 进退神：变爻与本爻同五行时，地支顺进为进、逆退为退
      jinTui: jinTuiShen(line),
      // §9.4 回头生克：变爻反作用于动爻本身（同五行的情形归进退神）
      huitou: line.changedTo ? huitou(line) : null,
      // §9.6 入墓：日墓/动墓/化墓
      ruMu: ruMu(line, { dayZhi, movingLines: lines.filter((l) => l.moving) }),
      // §9.7 爻级伏吟/反吟（卦级判法门派不一，只给爻级）
      fuYin: line.changedTo ? sameBranch(line) : null,
      fanYin: line.changedTo ? branchRelation(zhiOf(line), zhiOf({ najia: line.changedTo.najia })) === '冲' : null,
    }
  }

  const yongInfo = decorate(yong)
  const movingLines = lines.filter((l) => l.moving).map(decorate)

  return {
    engineVersion: 'liuyao-duanfa@0.1.0',
    question,
    month: monthZhi ? { zhi: monthZhi, element: monthElement } : null,
    day: chart?.day ?? null,
    emptyBranches: kong,
    yongshen: wanted
      ? { wanted, source: given ? 'caller' : 'keyword-fallback',
          picked: yongInfo, pickReason, candidates: candidates.length,
          // 用神不上卦时取自本宫首卦（见 findFushen）；上卦时为 null
          fushen,
          // §9.6 伏神能不能出——伏而不出则事难成，这是取了伏神之后最要紧的一步
          chufu: chufuState(fushen, {
            dayZhi, monthElement,
            feiLine: fushen ? lines.find((l) => l.position === fushen.position) : null,
          }) }
      : { wanted: null, source: null, picked: null, pickReason: null, candidates: 0, fushen: null },
    roles, // 用神/原神/忌神/仇神 各自五行
    // 元神与忌神在盘上的实际落点，供「原神旺动来生」这类判断
    roleLines: roles
      ? {
          原神: lines.filter((l) => l.element === roles.原神).map(decorate),
          忌神: lines.filter((l) => l.element === roles.忌神).map(decorate),
        }
      : null,
    // §9.2 那条生克链上真正决定成败的两件事，从前只给了落点、没给结论：
    // 「原神旺动来生」与「忌神发动来克」。落点谁都看得见，难的是把旺衰与动静合起来判——
    // 而那恰恰是规则不是判断，正该由引擎给死。
    roleDynamics: roles ? roleDynamics(lines, roles, monthElement, decorate) : null,
    // §9.8 三合局（只报盘面事实，成局与否由门派定）
    sanhe: sanheGroups(lines),
    movingLines,
    // §9.9 应期候选：只给条件式，不报具体日期
    yingqi: yongInfo ? yingqiCandidates(yongInfo) : [],
    notes,
    disputed: [
      '土的进退（辰未戌丑之序）门派处理不一，本引擎不下断言',
      '旬空真假（旺不为空、动不为空、日冲实）细则各家不同，只标是否临空',
      '反吟伏吟的卦级判法未实现，只给爻级（同支=伏吟，相冲=反吟）',
      '三合局是否须有动爻带起、半合（两支）算不算成局，各家不一；只报盘面三支俱全之事实',
      '土爻入墓无定说（有主张土墓在辰者，有主张土不入墓者），故土不判入墓',
      '化绝需完整十二长生表，现有数据只到三合三位（长生/帝旺/墓库），故不判化绝',
    ],
  }
}

function zhiOf(line) {
  return line?.zhi ?? line?.najia?.slice(-1) ?? null
}

/**
 * §9.4 回头生克：变爻反过来作用于**动爻本身**。
 *
 * 这是动爻吉凶的直接判据，从前引擎只判了同五行的进退神与同支/相冲的伏吟反吟，
 * 五行生克这条主线反而没有——而「用神发动化回头克」几乎是断败最常用的一条。
 *
 * 只报生克方向这个事实，不下吉凶断语：回头克在问病是凶、在问「这事能不能了结」
 * 未必是凶，那是解读者的活。
 */
export function huitou(line) {
  const from = line?.element
  const to = line?.changedTo?.element
  if (!from || !to || from === to) return null // 同五行走进退神，不在这里论
  if (SHENG_ME[from] === to) return '回头生'
  if (KE_ME[from] === to) return '回头克'
  if (SHENG[from] === to) return '化泄'   // 本爻生变爻，泄自身之气
  if (KE[from] === to) return '化耗'      // 本爻克变爻，耗自身之力
  return null
}

/** 某五行之墓支。土不给（门派分歧，见 muTable 旁注）。 */
export function muOf(element) {
  return element === '土' ? null : (muTable()[element] ?? null)
}

/**
 * §9.6 入墓：爻的五行入到墓库支里，主「收藏、困住、事暂不行」。
 *
 * 三种来路，都要报：
 *   · 日墓 —— 占日之支正是它的墓；
 *   · 动墓 —— 卦中有动爻是它的墓（动墓能收）；
 *   · 化墓 —— 它自己动而化出的变爻是它的墓（自入墓，最重）。
 * 只给「入了哪一种墓」，不下吉凶：入墓能否冲开要看应期，那是下一步的事。
 */
export function ruMu(line, { dayZhi = null, movingLines = [] } = {}) {
  const mu = muOf(line?.element)
  if (!mu) return null
  const kinds = []
  if (dayZhi && dayZhi === mu) kinds.push('日墓')
  if (movingLines.some((m) => m !== line && zhiOf(m) === mu)) kinds.push('动墓')
  if (line.moving && line.changedTo && line.changedTo.najia?.slice(-1) === mu) kinds.push('化墓')
  return kinds.length ? { branch: mu, kinds } : null
}

/**
 * §9.8 三合局：卦中三支俱全即成局。
 *
 * 只报**盘面事实**——哪三爻、合成什么五行、其中有没有动爻——不判「成局与否」：
 * 三合要不要有动爻带起、半合（两支）算不算，门派各有说法（见 disputed）。
 * 引擎把地支摆出来，成不成局由解读者按其门派定。
 */
export function sanheGroups(lines = []) {
  const out = []
  for (const group of sanheTable()) {
    const hit = group.members.map((b) => lines.find((l) => zhiOf(l) === b)).filter(Boolean)
    if (hit.length < group.members.length) continue
    out.push({
      hua: group.hua,
      members: group.members,
      positions: hit.map((l) => l.position),
      hasMoving: hit.some((l) => l.moving),
    })
  }
  return out
}

function sameBranch(line) {
  return zhiOf(line) === line.changedTo?.najia?.slice(-1)
}

/**
 * §9.2 原神与忌神的动态：不只是「在哪一爻」，而是「有没有在起作用」。
 *
 * 原神宜旺动生扶、忌神宜静宜衰（知识库 §9.2 原话）。判据全是规则：
 * 旺相 = wangShuai 属旺/相，发动 = moving。合起来才是断成败的那一句。
 *
 * 旺衰缺月建时为 null，此时「旺动」判不了——照实报 null，不拿「不旺」顶替。
 */
function roleDynamics(lines, roles, monthElement, decorate) {
  const pick = (element) => lines.filter((l) => l.element === element)
  const strong = (l) => {
    if (!monthElement) return null
    const s = wangShuai(l.element, monthElement)
    return s === '旺' || s === '相'
  }
  const yuanLines = pick(roles.原神)
  const jiLines = pick(roles.忌神)
  const yuanMoving = yuanLines.filter((l) => l.moving)
  const jiMoving = jiLines.filter((l) => l.moving)
  return {
    // 原神旺动来生：发动且旺相者。缺月建时 strong 为 null，整条判 null。
    原神旺动: monthElement ? yuanMoving.some(strong) : null,
    原神发动: yuanMoving.length > 0,
    原神落点: yuanMoving.map(decorate),
    // 忌神发动来克：只要发动就是来克，旺相与否决定力度
    忌神发动: jiMoving.length > 0,
    忌神旺动: monthElement ? jiMoving.some(strong) : null,
    忌神落点: jiMoving.map(decorate),
  }
}

/**
 * §9.6 出伏：伏神能不能为我所用。
 *
 * 知识库给的是四条并列判据——飞神生伏、日月生扶、伏神旺相者可出；
 * 飞神克伏、伏神休囚入墓者伏而不出。这里逐条查表并把**理由**一并给出，
 * 不合成一个 true/false：几条判据互相矛盾时（飞神生伏但伏神休囚入墓），
 * 该由解读者按所问权衡，引擎替他拍板就是越界。
 */
function chufuState(fushen, { dayZhi, monthElement, feiLine }) {
  if (!fushen) return null
  const can = []
  const cannot = []
  const fuEl = fushen.element
  const feiEl = feiLine?.element ?? null
  if (feiEl && SHENG_ME[fuEl] === feiEl) can.push('飞神生伏')
  if (feiEl && KE_ME[fuEl] === feiEl) cannot.push('飞神克伏')
  const state = monthElement ? wangShuai(fuEl, monthElement) : null
  if (state === '旺' || state === '相') can.push(`伏神${state}`)
  if (state === '休' || state === '囚' || state === '死') cannot.push(`伏神${state}`)
  const mu = muOf(fuEl)
  if (mu && dayZhi === mu) cannot.push('伏神入日墓')
  if (dayZhi && SHENG_ME[fuEl] === zhiInfo()[dayZhi]?.wuxing) can.push('日辰生扶伏神')
  if (dayZhi && KE_ME[fuEl] === zhiInfo()[dayZhi]?.wuxing) cannot.push('日辰克伏神')
  return {
    wangShuai: state,
    feiElement: feiEl,
    可出: can,
    难出: cannot,
    // 两边都有条目时不替解读者拍板（见上面的注释）
    verdict: can.length && !cannot.length ? '可出伏'
      : cannot.length && !can.length ? '伏而不出' : null,
  }
}

/** §9.4 进退神：同五行时按地支序判进退。土不判（门派分歧）。 */
function jinTuiShen(line) {
  if (!line.changedTo || line.element !== line.changedTo.element) return null
  if (line.element === '土') return null // disputed
  const order = { 寅: 1, 卯: 2, 巳: 1, 午: 2, 申: 1, 酉: 2, 亥: 1, 子: 2 }
  const a = order[zhiOf(line)]
  const b = order[line.changedTo.najia?.slice(-1)]
  if (!a || !b) return null
  return b > a ? '进神' : b < a ? '退神' : null
}

/** §9.9 应期：以用神值日、逢冲、逢合、出空推之。只给条件，不报日期。 */
function yingqiCandidates(yong) {
  const out = []
  const zhi = zhiOf(yong)
  if (!zhi) return out
  if (yong.kong) out.push({ type: '出空', branch: zhi, note: `${zhi}日值实或逢冲之日出空` })
  out.push({ type: '值日', branch: zhi, note: `${zhi}日为用神值日` })
  const chong = zhiInfo()[zhi]?.liuchong
  if (chong) out.push({ type: '逢冲', branch: chong, note: `${chong}日冲用神，事有动` })
  const he = zhiInfo()[zhi]?.liuhe?.with
  if (he) out.push({ type: '逢合', branch: he, note: `${he}日合用神，合住待冲方应` })
  return out
}
