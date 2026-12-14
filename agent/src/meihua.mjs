// 梅花易数引擎——确定性、无历法依赖（时间法所需农历分量由调用方/历法层提供）。
// 起卦 → 本卦/体用/互卦/变卦 + 体用生克断吉凶。数据源自已校验 bagua.json / liuyao.json。
// 先天八卦数：乾1 兑2 离3 震4 巽5 坎6 艮7 坤8（取自 bagua.json xiantianNum）。

import { derived, loadBagua, loadLiuyao } from './data.mjs'

const BAGUA = loadBagua().bagua
// 派生快照走 derived()：它是一次**复制**，mergeInPlace 的就地改写够不着，
// 事实源换版后必须重建，否则会排出「名按新表、象按旧表」的盘（见 data.mjs）。
// HEX 尤其要注意：它存的是 `{name, id}` **新对象**，改源数据它纹丝不动——
// 这正是「卦名按新表、卦象按旧表」那张自相矛盾的盘的来处。
const byXiantian = derived(() => new Map(BAGUA.map((t) => [t.xiantianNum, t])))
const byBin3 = derived(() => new Map(BAGUA.map((t) => [t.binary, t])))
const hexIndex = derived(() =>
  new Map(loadLiuyao().hexagrams.map((h) => [h.binary, { name: h.name, id: h.id }])))

export const ENGINE_VERSION = 'meihua@0.1.0'

const SHENG = { 木: '火', 火: '土', 土: '金', 金: '水', 水: '木' } // A生B
const KE = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' } // A克B

const m8 = (n) => { const r = ((n % 8) + 8) % 8; return r === 0 ? 8 : r } // 余0取8
const m6 = (n) => { const r = ((n % 6) + 6) % 6; return r === 0 ? 6 : r } // 余0取6

/** 体用生克：以体为我，判「用」对「体」的关系与吉凶。 */
export function tiYongRelation(tiWX, yongWX) {
  if (tiWX === yongWX) return { type: '比和', luck: '吉', note: '同气相助' }
  if (SHENG[yongWX] === tiWX) return { type: '用生体', luck: '吉', note: '外来生助，得益' }
  if (SHENG[tiWX] === yongWX) return { type: '体生用', luck: '小凶', note: '我生者，泄气耗损' }
  if (KE[yongWX] === tiWX) return { type: '用克体', luck: '凶', note: '受制于外，不利' }
  if (KE[tiWX] === yongWX) return { type: '体克用', luck: '小吉', note: '可制服，费力而成' }
  return { type: '未知', luck: '平', note: '' }
}

const hexName = (b) => hexIndex().get(b) || { name: '?', id: null }
const trig = (t) => ({ name: t.name, wuxing: t.wuxing, nature: t.nature, family: t.family, xiantianNum: t.xiantianNum })

/** 时间起卦：yearZhi/hourZhi = 地支序(子1..亥12)；month/day = 农历月/日（由历法层换算后传入）。 */
export function qiguaByTime({ yearZhi, month, day, hourZhi }) {
  const s1 = yearZhi + month + day
  const s2 = s1 + hourZhi
  return { source: 'time', upperNum: m8(s1), lowerNum: m8(s2), movingLine: m6(s2), inputs: { yearZhi, month, day, hourZhi } }
}

/** 数字起卦（两数法）：上卦=a mod8、下卦=b mod8、动爻=(a+b) mod6。 */
export function qiguaByNumbers(a, b) {
  return { source: 'numbers', upperNum: m8(a), lowerNum: m8(b), movingLine: m6(a + b), inputs: { a, b } }
}

/** 由起卦结果装出完整梅花盘。 */
export function buildPan(qigua) {
  const { upperNum, lowerNum, movingLine } = qigua
  const upperT = byXiantian().get(upperNum)
  const lowerT = byXiantian().get(lowerNum)
  if (!upperT || !lowerT) throw new Error('卦数须 1..8')
  if (movingLine < 1 || movingLine > 6) throw new Error('动爻须 1..6')

  const benBin = lowerT.binary + upperT.binary // 下卦(内)前3 + 上卦(外)后3，下→上
  const yongIsLower = movingLine <= 3 // 动爻所在经卦为「用」
  const yongT = yongIsLower ? lowerT : upperT
  const tiT = yongIsLower ? upperT : lowerT
  const relation = tiYongRelation(tiT.wuxing, yongT.wuxing)

  // 变卦：动爻阴阳翻转
  const bianArr = [...benBin]
  bianArr[movingLine - 1] = bianArr[movingLine - 1] === '1' ? '0' : '1'
  const bianBin = bianArr.join('')
  const yongChangedT = byBin3().get(yongIsLower ? bianBin.slice(0, 3) : bianBin.slice(3, 6))

  // 互卦：下互=爻2·3·4，上互=爻3·4·5
  const huLowerT = byBin3().get(benBin.slice(1, 4))
  const huUpperT = byBin3().get(benBin.slice(2, 5))
  const huBin = huLowerT.binary + huUpperT.binary

  return {
    engineVersion: ENGINE_VERSION,
    method: '梅花易数',
    qigua,
    ben: { ...hexName(benBin), binary: benBin, lower: trig(lowerT), upper: trig(upperT) },
    movingLine,
    tiYong: {
      ti: yongIsLower ? '上卦' : '下卦', tiTrigram: trig(tiT),
      yong: yongIsLower ? '下卦' : '上卦', yongTrigram: trig(yongT),
      relation, // 体用主断
    },
    hu: {
      ...hexName(huBin), binary: huBin, lower: trig(huLowerT), upper: trig(huUpperT),
      lowerVsTi: tiYongRelation(tiT.wuxing, huLowerT.wuxing),
      upperVsTi: tiYongRelation(tiT.wuxing, huUpperT.wuxing), // 互卦=事之过程
    },
    bian: {
      ...hexName(bianBin), binary: bianBin, yongChangedTo: trig(yongChangedT),
      vsTi: tiYongRelation(tiT.wuxing, yongChangedT.wuxing), // 变卦=事之结果
    },
    verdicts: { movingLine, tiWuxing: tiT.wuxing, yongWuxing: yongT.wuxing, mainRelation: relation.type, mainLuck: relation.luck },
  }
}

export function castByTime(args) { return buildPan(qiguaByTime(args)) }
export function castByNumbers(a, b) { return buildPan(qiguaByNumbers(a, b)) }
