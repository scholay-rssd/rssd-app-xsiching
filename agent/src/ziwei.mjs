// 紫微斗数排盘——确定性，依赖农历(lunar.mjs)。数据源自已校验 ziwei.json + 五虎遁(bazi-rules)。
// 流程：农历+生时 → 安命身宫 → 命宫干支(五虎遁)→ 纳音定五行局 → 起紫微星 → 安十四主星 →
//       生年四化 → 安辅佐/煞星 → 归入十二宫。
import { GAN, ZHI } from './ganzhi.mjs'
import { loadBaziRules, loadZiwei } from './data.mjs'
import { solarToLunar } from './lunar.mjs'
import { resolveLongitude, trueSolarDay } from './bazi.mjs'

const Z = loadZiwei()
const WUHU = loadBaziRules().wuhuDun.byYearGan

export const ENGINE_VERSION = 'ziwei@0.1.0'
const PALACES = ['命宫', '兄弟', '夫妻', '子女', '财帛', '疾厄', '迁移', '交友', '官禄', '田宅', '福德', '父母']
const MAJOR14 = ['紫微', '天机', '太阳', '武曲', '天同', '廉贞', '天府', '太阴', '贪狼', '巨门', '天相', '天梁', '七杀', '破军']
const FU = ['左辅', '右弼', '文昌', '文曲', '天魁', '天钺', '禄存', '天马']
const SHA = ['擎羊', '陀罗', '火星', '铃星', '地空', '地劫']
const zi = (b) => ZHI.indexOf(b)

function assistBranch(star, ctx) {
  const s = Z.assistStars[star]
  const basis = s.basis
  if (basis.includes('三合')) return s.table[ctx.yearZhi][ctx.hourZhi] // 火/铃：年支×生时
  if (basis.includes('生月')) return s.table[String(ctx.month)]
  if (basis.includes('生时')) return s.table[ctx.hourZhi]
  if (basis.includes('生年干')) return s.table[ctx.yearGan]
  if (basis.includes('生年支')) return s.table[ctx.yearZhi]
  return null
}

/**
 * @param opts {year,month,day,hour=12,minute=0,longitude?,lateZiNextDay=true}
 *   公历 + 中国标准时。**时基与八字同一条**：一律按真太阳时定时辰，缺经度按 120°E。
 *
 * 时辰一移，农历日可能跟着移（晚子时归次日），而紫微的命宫是按农历月 + 时辰安的，
 * 所以这一步必须在算农历**之前**做，不能事后补。晚子时口径与 bazi 一致取「进一日」
 * （KB 14 §118 要求明确选一种并标注）。换算式不在这里抄第二遍，直接调 bazi.mjs 的
 * trueSolarDay——从前抄了一遍还多一个 `hLocal < 23` 守卫，于是 120°E 钟点 23:30 的
 * 晚子时八字进了日、紫微没进，同一份生辰在两张盘上落在不同的农历日。
 */
export function computeZiwei(opts = {}) {
  const { year, month, day, hour = 12, minute = 0, lateZiNextDay = true } = opts

  // ── 真太阳时 ───────────────────────────────────────────────
  // 缺经度时**照样换算**，按标准经线 120°E（只剩均时差）——与八字同一口径，理由见
  // bazi.mjs trueSolarDay 的注释。这里只记为什么两术必须同一条：
  // 斗数的「生时」和子平的「时柱」是同一个十二时辰。查下来各家分歧只在「要不要费这个事去校」：
  // 主流说要校（惟馨堂陈教授原话「中国紫微斗数与子平八字学都是依据人出生时，
  // 出生地的『真太阳时』来排盘」；紫微心光同，见 sources.json ZIWEIHEALING-PAIPAN）；台湾有一派（LifeDNA 林士钦、
  // 紫微分析研究室）以「斗数星曜是虚星、盘近于卦象」为由说这项校正本身没必要。
  // 但**没有任何一家**说过斗数的时辰与八字的时辰是两个不同的量、量的是两条轴。
  // 所以一校一不校是唯一没有依据的取法，而这恰是本仓库从前的状态：
  // 2026 全年逐分钟 525600 个时刻实测——缺经度时两盘时支对不上 31656 个(6.02%)、
  // 农历日对不上 2641 个(0.50%)。时支一格差，命宫、身宫、五行局、整张星盘全跟着挪。
  const { longitude, longitudeProvided } = resolveLongitude(opts.longitude)
  const ts = trueSolarDay({ year, month, day, hour, minute, longitude, lateZiNextDay })
  const tsClock = ts.clock
  const { y: dY, m: dM, d: dD } = ts.pillarDate
  // 用了什么时基、差了多少、有没有跨日，一律摊在盘上：KB 05 要求「把差异显示出来」，
  // 两术口径统一后要显示的差异换成了「这张盘的经度是缘主报的还是按标准经线估的」。
  const trueSolar = {
    applied: true,
    clockHours: Math.round(tsClock * 100) / 100,
    eotMin: Math.round(ts.eot * 10) / 10,
    longitude,
    longitudeProvided,
    defaultMeridian: longitude === 120,
    shiftedDay: ts.shiftedDay,
    note: longitudeProvided
      ? '已按出生经度与均时差换算为真太阳时'
      : '未报出生地，按标准经线 120°E 估：只计均时差、经度差按 0；补上出生地时辰可能改变',
  }

  const lunar = solarToLunar(dY, dM, dD)
  const hourZhi = ZHI[Math.floor((tsClock + 1) / 2) % 12] // 子时=23–1

  // 生年干支（农历年，春节为界）
  const yIdx = ((lunar.year - 1984) % 60 + 60) % 60
  const yearGan = GAN[yIdx % 10]
  const yearZhi = ZHI[yIdx % 12]
  const ctx = { month: lunar.month, hourZhi, yearGan, yearZhi }

  // 安命宫 / 身宫
  const soul = Z.mingGong.soulByMonthHour[String(lunar.month)][hourZhi]
  const body = Z.mingGong.bodyByMonthHour[String(lunar.month)][hourZhi]

  // 命宫干支 → 五行局
  const soulGan = WUHU[yearGan].find((e) => e.zhi === soul).gan
  const soulGZ = soulGan + soul
  const juInfo = Z.wuxingJu.byGanzhi[soulGZ]
  const ju = juInfo.ju

  // 起紫微 → 十四主星
  const ziweiBranch = Z.ziweiPos.byJuDay[String(ju)][String(lunar.day)]
  const majorPos = Z.majorStars.byZiweiBranch[ziweiBranch] // {星:宫支}

  // 生年四化：星名 → 化
  const sh = Z.sihua.byStem.find((s) => s.stem === yearGan)
  const starSihua = { [sh['禄']]: '禄', [sh['权']]: '权', [sh['科']]: '科', [sh['忌']]: '忌' }

  // 汇总各宫星曜
  const byBranch = {}
  ZHI.forEach((b) => { byBranch[b] = [] })
  for (const name of MAJOR14) {
    byBranch[majorPos[name]].push({ name, type: '主', sihua: starSihua[name] || null })
  }
  for (const star of [...FU, ...SHA]) {
    const b = assistBranch(star, ctx)
    if (b) byBranch[b].push({ name: star, type: FU.includes(star) ? '辅' : '煞', sihua: starSihua[star] || null })
  }

  // 十二宫（按地支 子..亥 排；宫名自命宫逆行）
  const palaces = ZHI.map((b) => {
    const pi = ((zi(soul) - zi(b)) % 12 + 12) % 12
    return {
      branch: b,
      gan: WUHU[yearGan].find((e) => e.zhi === b).gan,
      palace: PALACES[pi],
      isSoul: b === soul,
      isBody: b === body,
      stars: byBranch[b],
    }
  })

  return {
    engineVersion: ENGINE_VERSION,
    method: '紫微斗数',
    lunar,
    yearGanzhi: yearGan + yearZhi,
    hourZhi,
    soulBranch: soul,
    bodyBranch: body,
    ju: { num: ju, name: juInfo.juName },
    ziweiBranch,
    sihua: { stem: yearGan, ...{ 禄: sh['禄'], 权: sh['权'], 科: sh['科'], 忌: sh['忌'] } },
    palaces, // 12，按地支序
    trueSolar,
    notes: '生时按真太阳时定（与八字同一条时间轴，晚子时进一日）：钟点 + 经度差 + 均时差；'
      + '未报出生地时按标准经线 120°E 估，只剩均时差，见 trueSolar.longitudeProvided。'
      + '农历闰月按月数安命(流派简化)；数据源 ziwei.json 已校验。',
  }
}
