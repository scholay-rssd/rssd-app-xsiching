// 时家奇门遁甲（转盘法 + 拆补法定局，中五寄坤二）。纯计算，依《奇门》通行口径。
import { loadAsset } from './data.mjs'
import { GAN, ZHI, dayGanzhiIndex } from './ganzhi.mjs'
import { jdAtDayEndCST, sunLongitude } from './solar.mjs'

const T = loadAsset('qimen-tables.json')

export const ENGINE_VERSION = 'qimen@0.1.0'

const RING = T.ring // [1,8,3,4,9,2,7,6]
const STAR_RING = T.starRing
const GATE_RING = T.gateRing
const SPIRIT = T.eightSpirits
const ringPos = (pal) => RING.indexOf(pal === 5 ? 2 : pal)
const mod = (n, m) => ((n % m) + m) % m

function currentTerm(y, m, d) {
  // 取**本日终点**（北京时间次日 0 时）而不是 toJD(y,m,d,12)。
  //
  // 原来那个写法是 UT 12:00 ＝ 北京时间 20:00：少减了 8 小时时区，本意大概是「本地正午」，
  // 但结果谁的口径都不是（solar.mjs 已把这个写法点名为 liuyao 从前的错）。
  // 具体后果：在交节当天，20:00 之前交的节能取到、之后交的取不到——
  // 于是每年有若干天定的是**上一个节气**，而定局全靠节气定，整张盘跟着错。
  //
  // 奇门这里要的是「这一天属于哪个节气」（日粒度），所以用历书口径：
  // 交节时刻落在本日之内，本日就整日归新节。与 liuyao.mjs、fengshui.mjs 一致。
  const lon = sunLongitude(jdAtDayEndCST(y, m, d))
  let best = T.solarTerms[0], bestDiff = 360
  for (const t of T.solarTerms) {
    const diff = mod(lon - t.deg, 360)
    if (diff < bestDiff) { bestDiff = diff; best = t }
  }
  return best.name
}

export function computeQimen(opts = {}) {
  const { y, m, d, hour24 = 0, minute = 0, dayChangeRule = 'civil' } = opts
  if (!y || !m || !d) throw Object.assign(new Error('奇门需 y/m/d'), { statusCode: 400 })

  // STEP0 时支、日柱
  const hourZhiIndex = Math.floor((((hour24 + 1) % 24)) / 2)
  let dd = d
  if (dayChangeRule === 'nightZi' && hour24 >= 23) dd = d + 1 // 夜子时归次日（可选）
  const dayIdx = dayGanzhiIndex(y, m, dd)
  const dayStem = dayIdx % 10
  const dayGanzhi = GAN[dayStem] + ZHI[dayIdx % 12]

  // STEP1 节气 + 阴阳遁 + 元 + 局数（拆补法）
  const term = currentTerm(y, m, d)
  const yang = T.yangTerms.includes(term)
  const s = dayIdx % 10
  const daysInYuan = s % 5
  const fuTouIdx = mod(dayIdx - daysInYuan, 60)
  const fuTouZhi = fuTouIdx % 12
  let yuanIdx = 0
  for (const [name, arr] of Object.entries(T.yuanByBranch)) {
    if (arr.includes(fuTouZhi)) yuanIdx = name.includes('上') ? 0 : name.includes('中') ? 1 : 2
  }
  const ju = T.juTable[term][yuanIdx]
  const juName = (yang ? '阳遁' : '阴遁') + ju + '局'

  // STEP2 地盘三奇六仪
  const earthPlate = {}
  T.sanqiLiuyi.forEach((stem, k) => {
    const pal = yang ? (mod(ju - 1 + k, 9) + 1) : (mod(ju - 1 - k, 9) + 1)
    earthPlate[pal] = stem
  })
  const palOfStem = (stem) => Number(Object.keys(earthPlate).find((p) => earthPlate[p] === stem))

  // STEP3 时干 + 旬首 + 遁仪 + 值符/值使
  const start = T.wuShuDunStart[dayStem % 5]
  const hourStemIdx = mod(start + hourZhiIndex, 10)
  let hourIdx = 0
  for (let i = 0; i < 60; i += 1) if (i % 10 === hourStemIdx && i % 12 === hourZhiIndex) { hourIdx = i; break }
  const hourStem = GAN[hourStemIdx]
  const hourGanzhi = GAN[hourStemIdx] + ZHI[hourZhiIndex]
  const xunStart = hourIdx - (hourIdx % 10)
  const xunShou = GAN[xunStart % 10] + ZHI[xunStart % 12]
  const dunYi = T.xunShouDun[String(xunStart)]
  const ordinal = hourIdx % 10
  const fuPal = palOfStem(dunYi)
  const zhiFuStar = STAR_RING[ringPos(fuPal)]
  const zhiShiGate = GATE_RING[ringPos(fuPal)]

  // STEP4 转天盘（九星）
  const hPal = hourStem === '甲' ? fuPal : palOfStem(hourStem)
  const offStar = mod(ringPos(hPal) - ringPos(fuPal), 8)
  const skyStar = {}
  RING.forEach((pal, i) => { skyStar[pal] = STAR_RING[mod(i - offStar, 8)] })
  skyStar[5] = '天禽'

  // STEP5 转八门
  const dir = yang ? 1 : -1
  const offGate = mod(dir * ordinal, 8)
  const skyGate = {}
  RING.forEach((pal, i) => { skyGate[pal] = GATE_RING[mod(i - offGate, 8)] })
  const zhiShiGatePalace = RING[mod(ringPos(fuPal) + dir * ordinal, 8)]

  // STEP6 八神
  const skySpirit = {}
  for (let i = 0; i < 8; i += 1) { skySpirit[RING[mod(ringPos(hPal) + dir * i, 8)]] = SPIRIT[i] }

  // STEP7 吉凶 + 组装九宫
  const gj = T.gateAuspice, sj = T.starAuspice, pj = T.spiritAuspice
  const luck = (v, tbl) => (tbl.ji || []).includes(v) ? '吉' : (tbl.xiong || []).includes(v) ? '凶' : '平'
  const palaces = []
  for (let pal = 1; pal <= 9; pal += 1) {
    const star = skyStar[pal], gate = pal === 5 ? null : skyGate[pal], spirit = pal === 5 ? null : skySpirit[pal]
    palaces.push({
      palace: pal, earthStem: earthPlate[pal] || null,
      skyStar: star, starLuck: luck(star, sj),
      gate, gateLuck: gate ? luck(gate, gj) : null,
      spirit, spiritLuck: spirit ? luck(spirit, pj) : null,
      isZhiFu: pal === hPal, isZhiShi: pal === zhiShiGatePalace,
    })
  }

  const fullFuYin = offStar === 0 && offGate === 0
  return {
    engineVersion: ENGINE_VERSION,
    method: '时家奇门遁甲·转盘法',
    meta: {
      input: { y, m, d, hour24, minute, dayChangeRule },
      term, escaping: yang ? '阳遁' : '阴遁',
      yuan: ['上元', '中元', '下元'][yuanIdx], ju, juName,
      dayGanzhi, hourGanzhi, fuTou: GAN[fuTouIdx % 10] + ZHI[fuTouZhi],
      xunShou, dunYi, zhiFuPalace: fuPal, zhiFuStar, zhiShiGate,
      zhiShiGatePalace, hourStemPalace: hPal, fullFuYin,
      fanYin: offStar === 4,
    },
    palaces,
    note: '时家奇门·转盘法拆补定局；节气由太阳视黄经近似判定，临界或有±1日。作方位趋避参详。',
  }
}
