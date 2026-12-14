// 八宅风水（传统说法·简化，不含玄空细节）：生年定命卦 → 游年八星方位吉凶。
// 命年按立春换（见 resolveMingYear）——不按立春的话，1 月 1 日到立春之间出生的人
// 命卦整个翻反，而盘照样排得整整齐齐，看不出错。
import { loadAsset } from './data.mjs'
import { jdAtDayEndCST, solarTermJD } from './solar.mjs'

// 取不到就抛，**不要 `|| { youNian: {} }`**：游年表空着时盘照样排得整整齐齐，
// 只是除本命卦位以外八星全是空串——一张看不出错的错盘，比报错难查得多。
const bazhai = () => loadAsset('fengshui-bazhai.json')

export const ENGINE_VERSION = 'fengshui@0.1.0'

const NUM_TO_GUA = { 1: '坎', 2: '坤', 3: '震', 4: '巽', 6: '乾', 7: '兑', 8: '艮', 9: '离' }
const EAST4 = new Set(['坎', '离', '震', '巽'])
const DIRS = { 坎: '正北', 坤: '西南', 震: '正东', 巽: '东南', 乾: '西北', 兑: '正西', 艮: '东北', 离: '正南' }
const JI_STARS = new Set(['生气', '天医', '延年', '伏位'])

function reduceDigits(n) {
  let s = String(Math.abs(n)).split('').reduce((a, d) => a + Number(d), 0)
  while (s > 9) s = String(s).split('').reduce((a, d) => a + Number(d), 0)
  return s
}

// 生年命卦（数字和归一法，元运无关的通行简化口径）
export function mingGua(year, gender) {
  const r = reduceDigits(year)
  const male = gender === '男' || gender === 'male' || gender === 'M'
  let num = male ? 11 - r : r + 4
  if (num > 9) num -= 9
  if (num === 5) num = male ? 2 : 8
  const gua = NUM_TO_GUA[num] || '坤'
  return { num, gua, group: EAST4.has(gua) ? '东四命' : '西四命', direction: DIRS[gua] }
}

/** 命卦按**立春**换年，不按元旦。
 *
 * 生在 1 月 1 日到立春（约 2 月 3–5 日）之间的人，命年算上一年——
 * 不调整的话，男女命卦各差一位、东西四命整个翻反，吉凶方位全错。
 * 这一段人占全年约 9%，而错得看不出来：盘照样排得整整齐齐。
 *
 * 拿不到月日时不硬猜（表单只收年份的那条路就是如此），
 * 改为在盘上标出来（yearBoundary.resolved=false），由口径包如实转述。
 *
 * 交节当日归哪一年：这里只拿得到年月日、拿不到时刻，必须把「立春是一个精确时刻」
 * 塌缩成「日」。塌缩取**本日终点**（jdAtDayEndCST），即交节当日整日归新年——
 * 与 huangli-detail.mjs yearPillar 的年柱、huangli.mjs monthZhiOf 的月建同一口径，
 * 依据见 monthZhiOf（《协纪辨方书》卷四引《历书》「每月交节则叠两值日」一路推下来）。
 *
 * 此前这里喂的是 `toJD(y, m, d, 12)`——toJD 第四参是 **UT** 小时，12 即北京时间 20:00
 * （本意大概是本地正午，忘了减 8 小时时区），三家口径里哪一家都不是；
 * 与 liuyao.mjs 从前那处是同一个错。实测 1950–2060 的 111 个立春里，
 * 有 **19 个**（1984/1992/1996/2000/2021/2025…）交节落在北京时间 20:00–24:00，
 * 此前这些年的立春当日生人拿到的命年比本仓年柱少一年，东西四命整个翻反。
 */
function resolveMingYear(year, month, day) {
  const y = Number(year)
  if (!month || !day) {
    return { year: y, resolved: false,
             note: '未提供出生月日：生日若在立春前（约 1 月 1 日–2 月 3 日），命卦须按上一年算，本盘未作此调整' }
  }
  const lichun = solarTermJD(315, y, 2, 4)   // 该年立春的儒略日
  const before = jdAtDayEndCST(y, Number(month), Number(day)) < lichun
  return {
    year: before ? y - 1 : y,
    resolved: true,
    note: before ? `生于立春前，命年按 ${y - 1} 算` : `生于立春后，命年即 ${y}`,
  }
}

export function computeFengshui({ year, month, day, gender = '男', facing = '' } = {}) {
  if (!year) throw Object.assign(new Error('风水需 year'), { statusCode: 400 })
  const boundary = resolveMingYear(year, month, day)
  const mg = mingGua(boundary.year, gender)
  const youNian = (bazhai().youNian || {})[mg.gua] || {}
  const directions = Object.keys(DIRS).map((g) => {
    const star = youNian[g] || (g === mg.gua ? '伏位' : '')
    return { gua: g, direction: DIRS[g], star, luck: JI_STARS.has(star) ? '吉' : (star ? '凶' : ''), isSelf: g === mg.gua }
  })
  return {
    engineVersion: ENGINE_VERSION,
    method: '八宅风水·游年八星',
    input: { year: Number(year), month: month ? Number(month) : null, day: day ? Number(day) : null, gender, facing },
    mingGua: mg,
    yearBoundary: boundary,
    directions,
    note: '命卦与游年八星为传统八宅说法（简化口径，未含玄空飞星），作居家方位参详。',
  }
}
