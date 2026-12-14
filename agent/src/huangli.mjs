// 黄历引擎（核心：建除十二神 + 宜忌）——确定性。
// 建除星由「日支 vs 月建支」定：日支==月建支为「建」，其后依次 除满平定执破危成收开闭。
// 月建由**太阳视黄经**精确判定（见 monthZhiOf）：交节当日整日归新月——这是历书口径，
// 与 bazi.mjs 的「交节时刻分界」**故意不同**，两边各自符合各自那一门的理论，理由见 monthZhiOf。
// ⚠️ 宜忌为《协纪辨方书》系通书口径（各家小异，须锁单一底本）；本引擎暂不含值神/二十八宿/神煞综合宜忌（后续）。

import { derived, loadHuangli } from './data.mjs'
import { ZHI, dayGanZhi, ganzhiFromString } from './ganzhi.mjs'
import { detailOf } from './huangli-detail.mjs'
import { SOLAR_TERMS_BY_LONGITUDE, jdAtDayEndCST, monthZhiAtJD, sunLongitude, toJD } from './solar.mjs'

export const ENGINE_VERSION = 'huangli@0.1.0'

export const JIANCHU = ['建', '除', '满', '平', '定', '执', '破', '危', '成', '收', '开', '闭']

// 建除十二神 · 吉凶与宜忌。
//
// 建除十二神的宜忌**只有一份**，在 huangli.json 的 jianchu.stars（库里 kb_assets 那行）。
//
// 这里从前另有一张写死的 YIJI 兜底表，两份各自漂着：数据文件里每条的 yi/ji 更全
// （「建」日有「竖柱/上梁/订盟」，兜底表只有前四条），而兜底表的「开」日有个
// 数据文件没有的「开光」。缘主看到的宜忌于是既比底本短、又混着一条别处没有的——
// 「同一份数据抄三处」的典型下场。现在删干净了：取不到就抛，别再悄悄换一套口径。
// 节气名的唯一事实源在 solar.mjs（从前本文件与 wannianli.mjs 各写了一份一样的）
const TERMS = SOLAR_TERMS_BY_LONGITUDE

/** 某建除星的吉凶与宜忌：**只认 huangli.json 的 jianchu.stars**，取不到就抛。
 *
 * 懒读 + 缓存，不在模块顶层读盘——让「表未就位」这一抛发生在调用点上，
 * 而不是 import 期。
 *
 * 降级契约由 test/huangli.test.mjs 的「取不到黄历表就抛，不许拿另一套宜忌顶上」钉住。
 */
// derived()：懒建**且**换版即失效。从前是个只建一次的模块级 let——
// 首次取值发生在哪一刻，那份索引就冻在哪一版数据上，之后再水合也纹丝不动。
// 正常启动序下它恰好落在 init 之后所以看不出问题，但那是运气，不是保证。
const stars = derived(() => {
  const rows = loadHuangli().jianchu?.stars
  if (!Array.isArray(rows) || !rows.length) {
    throw Object.assign(new Error('建除十二神表未就位'), { statusCode: 500 })
  }
  return Object.fromEntries(rows.map((s) => [s.name, s]))
})

function yijiOf(star) {
  const row = stars()[star]
  if (!row) throw Object.assign(new Error(`建除表里没有「${star}」`), { statusCode: 500 })
  return { luck: row.luck, yi: row.yi, ji: row.ji }
}

/** 本地零点（UTC+8）的太阳黄经。日级别的判定一律以此为基准。 */
const lonAtLocalMidnight = (y, m, d) => sunLongitude(toJD(y, m, d, -8))

/** 本日**结束时**的黄经——即次日零点。
 *
 * 月建与节气都从这一个值推，两者才不会打架：
 * 用不同参考时刻算的话，交节那天会出现「大寒 · 寅月」这种自相矛盾的黄历。
 * 「黄经在本日内跨过 15° 倍数则本日交节」也是 wannianli 的口径，
 * 月视图与日视图因此对得上。
 */
const lonAtDayEnd = (y, m, d) => sunLongitude(jdAtDayEndCST(y, m, d))

/** 月建：立春起寅、每 30° 一支，取**本日终点**的黄经 ——「交节当日整日归新月」。
 *
 * 这一条不是我们挑的，是历书定的。交节是一个精确时刻（2026 立春 = 02-04 04:02），
 * 而建除十二神是印在历书上一日一格的东西，一天只能有一个月建，必须把时刻塌缩成日。
 * 塌缩的**机制**由《协纪辨方书》卷四引《历书》给死：
 *   「历家以建、除、满、平、定、执、破、危、成、收、开、闭凡十二日，周而复始，
 *     观所值以定吉凶。**每月交节则叠两值日**。其法从月建上起建，与斗杓所指相应，
 *     如正月建寅，则寅日起建，顺行十二辰是也。」
 * 「叠两值日」是一道能反推出边界的算术题：建除 = 日支 − 月建，日支天天 +1，
 * 换月时月建也 +1，两个 +1 抵消，于是新月的**头一日**必然与前一日同值。
 * 反过来说，那个重复的日子落在哪天，就说明新月从哪天起：
 *   · 重复落在交节日  ⇔ 交节当日已归新月
 *   · 重复落在交节次日 ⇔ 次日才换月
 * 注意这一句本身只说「必有一叠」，没说叠在哪天——两支都满足它，
 * 单凭此条**判不出**边界。把边界定在交节当日的是下面两条，别把话说过头：
 *   ① 四绝日为「四立前一辰」（《玉门经》，《协纪辨方书》收入四离四绝体系）：
 *      立春**前一日**才是旧气之末，则立春当日已属新气——与整日归新月是同一句话。
 *      这一条能单独排除「次日换月」，而「叠两值日」不能。
 *   ② 通行印本/网络老黄历实查。2026 芒种交在 06-05 23:48（差 12 分钟就到次日），
 *      按「正午分界」或「次日换月」06-05 都该留在巳月；而 06-04 己酉日「定」· 癸巳月、
 *      06-05 庚戌日「定」· 甲午月——月柱在交节当日就翻了，且「定」正好叠了两日。
 * 分歧照录，不装作没有：这一天 huangli123 / hao86 / 查黄历 / 星座百科等作甲午月「定」，
 * 易安居（zhouyi.cc）作癸巳月「执」＝次日换月，水墨先生作癸巳月＝正午分界。
 * 三家各自内部自洽（都能叠出两值日，只是叠在不同天），所以取整日归新月是**有依据的取舍**，
 * 不是「唯一正统」——依据即上面的 ①（典籍能排除次日换月）与 ②（多数通行黄历如此印）。
 * 旁证：GB/T 33661—2017 把「时刻」折成「日」的句式就是「包含 X 在内的农历日」
 * （3.18 朔日、附录 B 清明节/冬至节），农历日的起讫见 3.17「北京时间 0 时到 24 时」。
 * 该国标本身不管月建与建除，只能佐证塌缩方式，不能当作这一条的直接依据。
 * 出处：
 *   《协纪辨方书》卷四引《历书》 https://ctext.org/wiki.pl?if=gb&chapter=868143
 *     （上引依四库本原文；zh.wikipedia.org/wiki/建除十二神 条目所载为轻度改写的今译，勿据以校字）
 *   实印黄历对照           https://www.huangli123.net/huangli/2026-6-5.html （及 2026-6-4）
 *   反面样本（次日换月）    https://m.zhouyi.cc/huangli/2026/2026n6y5r.html
 *   GB/T 33661—2017        https://www.spc.org.cn/online/71aa9d7bc4d034ec76543fa75d285f51.html
 *
 * 与 bazi.mjs 的月支**故意不同**，不是哪边错了：
 *   · 八字论命的月令附着在一个时刻（生辰那一瞬）上，节前生属旧月、节后生属新月，
 *     精确到分——起大运要「顺行数至未来节」并按三日一岁折算，一时辰折十日
 *     （《三命通会·卷二·论大运》），节气不带时辰这套折算根本落不了地。
 *   · 黄历建除是一日一格，读的是同一条节气轴上**日终点**那个值。
 * 同一条轴，两种取样精度：命理按秒读，历书按日读。市面三家做法（整日归新月 /
 * 正午分界 / 次日换月）的差别，说穿了就是在这一天里取 24:00 / 12:00 / 00:00 的黄经。
 *
 * 另：这里从前是一张写死公历日期的近似表（小寒 1/6、立春 2/4…），自称「仅占位，
 * 历法层将以真实节气替换」——而历法层（solar.mjs）早就就位并被 bazi.mjs、
 * wannianli.mjs 用着了，只有这里没换。近似表按固定日期切，忽略年内漂移：
 * 拿仓库自己的 solar.mjs 对过表，2028 年 24 个节气里错 16 个。
 * 建除十二神由月建推得，月建错一天，那一天的宜忌整版跟着错。
 */
export function monthZhiOf(y, m, d) {
  return monthZhiAtJD(jdAtDayEndCST(y, m, d))
}

/**
 * 这一天所处的节气，以及它是不是交节当日。
 *
 * 从前 huangliDay 一个节气字段都不给，于是前端老黄历只好自己抄一张
 * 「交节公历近似表」来推「时下节气」——那张表按固定日期切，逐年漂移
 * （小暑写死 7/7，而 2025–2027 实际都在 7/8），
 * 而精确的定气算法就在同一个仓库里（solar.mjs），wannianli 早就在用。
 * 同一件事在三处各算一遍、口径还不同，是最容易悄悄对不上的形态。
 */
export function jieqiOf(y, m, d) {
  const end = Math.floor(lonAtDayEnd(y, m, d) / 15)
  const start = Math.floor(lonAtLocalMidnight(y, m, d) / 15)
  return {
    term: TERMS[((end % 24) + 24) % 24],
    isTermDay: end !== start, // 黄经在本日内跨过 15° 倍数
  }
}

/** 建除星（纯函数）：日支、月建支 → 建除十二神之一。 */
export function jianChuOf(dayZhi, monthZhi) {
  const di = ZHI.indexOf(dayZhi)
  const mi = ZHI.indexOf(monthZhi)
  if (di < 0 || mi < 0) throw new Error('bad zhi: ' + dayZhi + '/' + monthZhi)
  return JIANCHU[((di - mi) % 12 + 12) % 12]
}

/**
 * 一日黄历（建除核心）。
 * @param opts {date|{year,month,day}, monthZhi?, dayGanzhi?, detail?}
 *   monthZhi 若不传则由节气精确算出（monthZhiSource:'exact'）；
 *   只给 dayGanzhi 而无日期时推不出月建，那种情况才落 'unknown'。
 *
 *   detail=true 才加载丰富层（干支三柱、生肖纳音、农历、节气详情、节日、
 *   值神、二十八宿、彭祖百忌、冲煞）。**默认关**是有原因的：
 *   wannianli 的月视图逐日调用本函数三十次，而丰富层每次要算农历与交节时刻，
 *   月历根本用不上那些。单日视图才开。
 */
export function huangliDay(opts = {}) {
  let y, m, d, day
  if (opts.date instanceof Date) { y = opts.date.getFullYear(); m = opts.date.getMonth() + 1; d = opts.date.getDate() }
  else if (opts.year && opts.month && opts.day) { y = opts.year; m = opts.month; d = opts.day }
  else if (!opts.dayGanzhi) throw new Error('huangliDay 需 date | {year,month,day} | dayGanzhi')

  day = opts.dayGanzhi ? ganzhiFromString(opts.dayGanzhi) : dayGanZhi(y, m, d)
  // 月建：调用方给了就用它；没给但知道日期，就按节气精确算（不再用近似表）。
  // 只给 dayGanzhi 回放旧盘时推不出日期，此时无月建可定——如实标 unknown 而不是猜一个。
  const derived = (!opts.monthZhi && y) ? monthZhiOf(y, m, d) : null
  const monthZhi = opts.monthZhi || derived
  const monthZhiSource = opts.monthZhi ? 'caller' : (derived ? 'exact' : 'unknown')
  if (!monthZhi) throw new Error('huangliDay 需日期才能定月建（只给 dayGanzhi 时请显式传 monthZhi）')
  const star = jianChuOf(day.zhi, monthZhi)
  const t = yijiOf(star)
  const j = y ? jieqiOf(y, m, d) : null

  // 丰富层。取不到资料文件时**不炸整张黄历**——建除核心是这个引擎的本分，
  // 少几张参考表顶多是卡片薄一点，不该让今日宜忌整个取不到。
  let detail = null
  if (opts.detail && y) {
    try {
      detail = detailOf({ y, m, d, monthZhi, term: j?.term, isTermDay: j?.isTermDay })
    } catch (err) {
      detail = { unavailable: String(err?.message || err) }
    }
  }

  return {
    engineVersion: ENGINE_VERSION,
    method: '黄历·建除十二神',
    date: (y ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null),
    dayGanzhi: day.ganzhi,
    monthZhi, monthZhiSource, // exact=按太阳黄经算 / caller=调用方指定
    // 时下节气（定气）。前端与后端都读它，不必各自再抄一张近似表
    ...(j ? { jieqi: j.term, isTermDay: j.isTermDay } : {}),
    jianChu: star,
    luck: t.luck,
    yi: t.yi,
    ji: t.ji,
    // 丰富层原样摊在顶层之外的一格里。**顶层字段一个都没动**：
    // 前端老黄历页、后台图鉴的建除点亮、backend 的签到都在读上面那几个键，
    // 改名或挪位就是一次静默的全站回归。新的只做加法。
    ...(detail ? { detail } : {}),
    note: '月建按太阳视黄经精确判定；交节这一天整天都算新月（历书成例，故交节日与前一日的建除同值），'
      + '所以同一天的八字月柱可能与此不同——八字按交节的时辰分，历书按天分。'
      + '宜忌为通书口径，detail 层另附值神/二十八宿/彭祖百忌供参详。',
  }
}
