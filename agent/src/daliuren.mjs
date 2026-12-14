// 大六壬（通行口径）：月将加时起天地盘 → 四课 → 九宗门发用 → 三传。纯计算。
import { derived, loadAsset } from './data.mjs'
import { GAN, ZHI, dayGanzhiIndex } from './ganzhi.mjs'
import { jdAtDayEndCST, sunLongitude } from './solar.mjs'

// 月将（太阳过宫）：按太阳视黄经定当前中气段。雨水后亥、春分后戌…冬至后丑、大寒后子。
const YUEJIANG_SEG = ['亥', '戌', '酉', '申', '未', '午', '巳', '辰', '卯', '寅', '丑', '子']

const T = loadAsset('liuren-tables.json')

export const ENGINE_VERSION = 'daliuren@0.1.0'

const idxZ = (z) => ZHI.indexOf(z)
const idxG = (g) => GAN.indexOf(g)
const m12 = (n) => ((n % 12) + 12) % 12
const YANG_ZHI = new Set(['子', '寅', '辰', '午', '申', '戌'])
// 五行克：木克土 土克水 水克火 火克金 金克木
// **条件性冻结**：T.zhiWuxing 在时是活引用（mergeInPlace 够得着），
// 缺席时就冻在下面这份硬编码兜底上直到进程结束——同一行代码两种生命周期，
// 扫派生快照时最容易被当成活引用放过。走 derived() 就没有这个二义性：
// 每次换版都重新决定「这一版有没有 zhiWuxing」。
const wuxingOf = derived(() => T.zhiWuxing || {
  子: '水', 亥: '水', 寅: '木', 卯: '木', 巳: '火', 午: '火',
  申: '金', 酉: '金', 辰: '土', 戌: '土', 丑: '土', 未: '土',
})
const KE = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' }
const kes = (a, b) => { const wx = wuxingOf(); return KE[wx[a]] === wx[b] } // a 克 b

export function castLiuRen(input = {}) {
  let { dayGanzhi, hourZhi, yueJiang } = input
  if (!dayGanzhi && input.y) {
    const di = dayGanzhiIndex(input.y, input.m, input.d)
    dayGanzhi = GAN[di % 10] + ZHI[di % 12]
  }
  if (!hourZhi && input.hour24 !== undefined) hourZhi = ZHI[Math.floor((((input.hour24 + 1) % 24)) / 2)]
  if (!yueJiang && input.y) {
    // 取**本日终点**（北京时间次日 0 时），不是 toJD(y,m,d,12)。
    //
    // 后者是 UT 12:00 ＝ 北京时间 20:00：少减 8 小时时区，谁的口径都不是
    // （solar.mjs 已把这个写法点名为 liuyao 从前的错）。月将按中气换段，
    // 换段当天 20:00 之后交的中气取不到，那一天的月将就是错的——
    // 而月将加时是天地盘的起点，错一位整盘四课三传全错。
    // 与 liuyao.mjs、fengshui.mjs、qimen.mjs 统一到历书口径。
    const lon = sunLongitude(jdAtDayEndCST(input.y, input.m, input.d))
    yueJiang = YUEJIANG_SEG[Math.floor((((lon - 330) % 360) + 360) % 360 / 30)]
  }
  if (!dayGanzhi || !hourZhi || !yueJiang) throw Object.assign(new Error('六壬需 dayGanzhi/hourZhi/yueJiang'), { statusCode: 400 })
  const dayGan = dayGanzhi[0], dayZhi = dayGanzhi.slice(1)
  const J = idxZ(yueJiang), H = idxZ(hourZhi)
  const offset = m12(J - H)
  const upperOf = (e) => ZHI[m12(e + offset)]        // 地盘位 e 之上的天盘支
  const earthUnder = (h) => ZHI[m12(idxZ(h) - offset)] // 天盘支 h 落的地盘位支
  const ji = (T.jigong || {})[dayGan] || dayZhi       // 日干寄宫

  // 四课
  const k1u = upperOf(idxZ(ji)), k2u = upperOf(idxZ(k1u))
  const k3u = upperOf(idxZ(dayZhi)), k4u = upperOf(idxZ(k3u))
  const wx = wuxingOf()
  const rel = (up, down) => (kes(down, up) ? '贼' : kes(up, down) ? '克' : (wx[up] === wx[down] ? '比' : '生'))
  const siKe = [
    { index: 1, upper: k1u, lower: ji, relation: rel(k1u, ji) },
    { index: 2, upper: k2u, lower: k1u, relation: rel(k2u, k1u) },
    { index: 3, upper: k3u, lower: dayZhi, relation: rel(k3u, dayZhi) },
    { index: 4, upper: k4u, lower: k3u, relation: rel(k4u, k3u) },
  ]

  // 旬空
  const dayIdxN = idxG(dayGan) + (m12(idxZ(dayZhi) - idxG(dayGan)) % 2 === 0 ? 0 : 0)
  const dIdx = ((idxG(dayGan)) + 10 * 0)
  // 由干支反推六十甲子序：i%10==gan, i%12==zhi
  let sixtyIdx = 0
  for (let i = 0; i < 60; i += 1) if (i % 10 === idxG(dayGan) && i % 12 === idxZ(dayZhi)) { sixtyIdx = i; break }
  const xunStart = sixtyIdx - (sixtyIdx % 10)
  const kongStart = m12(xunStart % 12 + 10) // 旬空两支
  const kongwang = [ZHI[m12(xunStart % 12 + 10)], ZHI[m12(xunStart % 12 + 11)]]
  const xunHead = GAN[xunStart % 10] + ZHI[xunStart % 12]

  // ---- 发用（九宗门）----
  const zeis = siKe.filter((k) => k.relation === '贼')
  const kesL = siKe.filter((k) => k.relation === '克')
  const dayYang = (T.ganYinYang || {})[dayGan] === '阳' || ['甲', '丙', '戊', '庚', '壬'].includes(dayGan)
  const sameYinYang = (zhi) => YANG_ZHI.has(zhi) === dayYang

  let chu = null, gate = '', name = ''
  const uniqUppers = [...new Set(siKe.map((k) => k.upper))]

  // 四课「课」的重数。干寄宫与日支同宫时三四课与一二课重合，四课坍缩成两课（八专）；
  // 只重一课则得三课（别责）。这两门都是**结构决定的**，不能排在贼克之后判：
  //   · 八专按结构定门，有克时发用仍依贼克（底本给的中末规则写着「无克时」，
  //     正说明有克是另一条）；排在后面的话，五个八专日里有克的那几日会掉进涉害。
  //   · 别责的前提就是四课不全，而底本给遥克写的前提是「四课齐全」——
  //     排在遥克之后，不全的课会被当齐全的算。
  const distinctKe = new Set(siKe.map((k) => `${k.upper}/${k.lower}`)).size
  // 六十日里占五日：丁未、癸丑、甲寅、己未、庚申
  const isBaZhuan = ji === dayZhi
  const keZhu = zeis[0] || kesL[0] // 有克时的发用课（贼优先）

  if (offset === 0) { // 伏吟
    gate = '伏吟'; name = dayYang ? '自任' : '自信'
    chu = dayYang ? k1u : k3u
  } else if (offset === 6) { // 返吟
    gate = '返吟'
    if (keZhu) { name = '无亲'; chu = keZhu.upper } else {
      // 无克走井栏射：初取日支驿马（底本 order 9）。从前这里退回 k1u，不合口径。
      name = '井栏射'
      chu = (T.yima || {})[dayZhi] || k1u
    }
  } else if (isBaZhuan) {
    // 八专（底本 order 7）：干寄宫与日支同宫，四课坍缩成两课。
    // 从前没有这个分支，这五日一律掉进涉害或遥克——发用与三传全错，
    // 而输出仍标 certainty:fixed，看不出错在哪。
    gate = '八专'; name = dayYang ? '帷薄不修' : '独足'
    // 有克依贼克取用；无克才用「阳日干上神顺行第三神／阴日四课上神逆行第三神」
    // （第三神含自身，故 ±2）
    chu = keZhu ? keZhu.upper
      : (dayYang ? ZHI[m12(idxZ(k1u) + 2)] : ZHI[m12(idxZ(k4u) - 2)])
  } else if (!keZhu && distinctKe === 3) {
    // 别责（底本 order 6）：四课不全（仅三课）且无贼克
    gate = '别责'; name = '无淫'
    if (dayYang) {
      // 阳日取日干五合之干的寄宫上神
      const heGan = (T.ganWuhe || {})[dayGan]
      const heJi = (T.jigong || {})[heGan] || ji
      chu = upperOf(idxZ(heJi))
    } else {
      // 阴日取日支三合前一辰（三合间隔四位，「前一辰」即逆行四位）
      chu = ZHI[m12(idxZ(dayZhi) - 4)]
    }
  } else if (zeis.length === 1) {
    gate = '贼克'; name = '重审'; chu = zeis[0].upper
  } else if (zeis.length === 0 && kesL.length === 1) {
    gate = '贼克'; name = '元首'; chu = kesL[0].upper
  } else if (zeis.length > 1 || kesL.length > 1) {
    const pool = zeis.length ? zeis : kesL
    const bi = pool.filter((k) => sameYinYang(k.upper))
    if (bi.length === 1) { gate = '比用'; name = '知一'; chu = bi[0].upper } else {
      // 涉害：受克深者
      let best = pool[0], bestDeep = -1
      for (const k of pool) {
        let deep = 0
        for (let step = 1; step <= 12; step += 1) {
          const passZhi = ZHI[m12(idxZ(earthUnder(k.upper)) + step)]
          if (kes(passZhi, k.upper)) deep += 1
          if (passZhi === k.upper) break
        }
        if (deep > bestDeep) { bestDeep = deep; best = k }
      }
      gate = '涉害'; name = '涉害'; chu = best.upper
    }
  } else {
    // 无贼克且四课齐全 → 遥克 / 昴星
    const dayWx = (T.ganWuxing || {})[dayGan]
    const nerKeRi = uniqUppers.filter((u) => KE[wuxingOf()[u]] === dayWx) // 上神克日
    const riKeShen = uniqUppers.filter((u) => KE[dayWx] === wuxingOf()[u]) // 日克上神
    if (nerKeRi.length) {
      gate = '遥克'; name = '蒿矢'
      const bi = nerKeRi.filter(sameYinYang); chu = (bi[0] || nerKeRi[0])
    } else if (riKeShen.length) {
      gate = '遥克'; name = '弹射'
      const bi = riKeShen.filter(sameYinYang); chu = (bi[0] || riKeShen[0])
    } else {
      // 昴星
      gate = '昴星'
      if (dayYang) { name = '虎视转蓬'; chu = upperOf(idxZ('酉')) } else { name = '冬蛇掩目'; chu = earthUnder('酉') }
    }
  }

  // 三传：常规 中=初之上神、末=中之上神；伏吟用刑传（寅巳申/丑戌未/子卯/自刑取支上神或冲）
  const XING = { 子: '卯', 卯: '子', 寅: '巳', 巳: '申', 申: '寅', 丑: '戌', 戌: '未', 未: '丑', 辰: '辰', 午: '午', 酉: '酉', 亥: '亥' }
  let zhong, mo
  if (offset === 0) {
    const s = XING[chu]
    zhong = (s === chu) ? (dayYang ? k3u : k1u) : s
    const t = XING[zhong]
    mo = (t === zhong) ? ZHI[m12(idxZ(zhong) + 6)] : t
  } else if (gate === '八专') {
    // 底本：中末皆干上神。不能走通则——八专的四课已坍缩，
    // 顺着上神递推等于在两个课之间来回打转，传不出东西。
    zhong = k1u; mo = k1u
  } else if (gate === '别责') {
    // 底本：中末皆干上（阳）/支上（阴）
    zhong = mo = dayYang ? k1u : k3u
  } else if (gate === '昴星') {
    // 底本 order 5：阳日中支上末干上；阴日中干上末支上
    zhong = dayYang ? k3u : k1u
    mo = dayYang ? k1u : k3u
  } else if (gate === '返吟' && name === '井栏射') {
    // 底本 order 9：中支上、末干上
    zhong = k3u; mo = k1u
  } else {
    zhong = upperOf(idxZ(chu))
    mo = upperOf(idxZ(zhong))
  }
  const sanChuan = { chu, zhong, mo }

  return {
    engineVersion: ENGINE_VERSION,
    method: '大六壬·月将加时·九宗门',
    input: { dayGanzhi, hourZhi, yueJiang },
    offset,
    heaven: ZHI.map((_, e) => ({ earth: ZHI[e], sky: upperOf(e) })), // 天地盘：地盘位→天盘支
    ji, siKe, keTi: { gate, name },
    sanChuan,
    meta: { xunHead, kongwang },
    note: '大六壬·月将加时起课，贼克为主九宗门发用；月将须按中气核定。作占事参详。',
  }
}
