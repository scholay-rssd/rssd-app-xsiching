// 紫微大限 —— 确定性，禁 LLM 硬算。
//
// ziwei.mjs 只排本命盘（十二宫 + 星曜 + 生年四化）。缺了大限，紫微就只能说
// 「你是什么样的人」，说不了「哪十年走什么运」——而缘主问的多半是后者。
//
// 三步：
//   ① 起限岁数 = 命局数。水二局 2 岁起、木三局 3、金四局 4、土五局 5、火六局 6。
//   ② 顺逆：阳男阴女顺行，阴男阳女逆行（与八字大运同一条口径）。
//   ③ 自命宫起，每宫十年，顺逆走满十二宫。
//
// 门派分歧（一律标 disputed）：
//   · 起限岁数用虚岁还是周岁，各家不同——两个都给
//   · 小限、流年宫的起法门派差异更大，本引擎不做

import { ZHI } from './ganzhi.mjs'

export const ENGINE_VERSION = 'ziwei-daxian@0.1.0'

const GAN_YANG = new Set(['甲', '丙', '戊', '庚', '壬'])

/**
 * 十二步大限。
 * @param chart ziwei.computeZiwei 的产物（要 palaces / soulBranch / ju / yearGanzhi）
 * @param opts  {gender: '男'|'女'}
 */
export function computeDaxian(chart, opts = {}) {
  const { gender = null } = opts
  // **缺性别不排大限**（与 bazi-dayun.computeDayun 同一条纪律，理由见那里）：
  // 顺逆由「阳男阴女顺、阴男阳女逆」定，默认按男会让女命十二步大限整个反向，
  // 而星曜、四化、三方四正全都对——盘面自洽，看不出来。
  if (gender !== '男' && gender !== '女') {
    return {
      engineVersion: ENGINE_VERSION,
      direction: null,
      directionReason: null,
      ju: chart?.ju ?? null,
      startAge: chart?.ju?.num ?? null,
      startNote: null,
      daxian: [],
      unavailable: '大限顺逆依「阳男阴女顺、阴男阳女逆」而定，未知男女则方向无从判起。请缘主补一句男女，再排大限。',
      disputed: [],
    }
  }
  const palaces = chart?.palaces ?? []
  const soulBranch = chart?.soulBranch
  const juNum = chart?.ju?.num
  const yearGan = String(chart?.yearGanzhi ?? '').charAt(0)

  if (!soulBranch || !juNum || !yearGan) {
    throw new Error('computeDaxian 需 chart 带 soulBranch / ju.num / yearGanzhi')
  }

  const yangYear = GAN_YANG.has(yearGan)
  const male = gender !== '女'
  // ② 与八字大运同一条口径：阳男阴女顺，阴男阳女逆
  const forward = (yangYear && male) || (!yangYear && !male)

  const soulIdx = ZHI.indexOf(soulBranch)
  if (soulIdx < 0) throw new Error(`命宫地支非法：${soulBranch}`)

  const byBranch = Object.fromEntries(palaces.map((p) => [p.branch, p]))
  const list = []
  for (let i = 0; i < 12; i++) {
    const idx = (soulIdx + (forward ? i : -i) + 120) % 12
    const branch = ZHI[idx]
    const pal = byBranch[branch] ?? null
    // ① 起限岁数 = 命局数，每宫十年
    const start = juNum + i * 10
    list.push({
      step: i + 1,
      branch,
      palace: pal?.palace ?? null,
      stars: (pal?.stars ?? []).map((s) => s.name),
      startAge: start,
      endAge: start + 9,
      // 虚岁：紫微传统多用虚岁论限，两个都给免得张冠李戴
      startAgeNominal: start + 1,
      endAgeNominal: start + 10,
    })
  }

  return {
    engineVersion: ENGINE_VERSION,
    direction: forward ? '顺行' : '逆行',
    directionReason:
      `${yangYear ? '阳' : '阴'}年干「${yearGan}」配${male ? '男' : '女'}命 → ${forward ? '顺' : '逆'}行`,
    ju: chart.ju,
    startAge: juNum,
    startNote: `${chart.ju?.name ?? ''}，${juNum} 岁起限，每宫十年`,
    daxian: list,
    disputed: [
      '起限岁数用虚岁还是周岁各家不同，本引擎两个都给（startAge 周岁 / startAgeNominal 虚岁）',
      '小限与流年宫的起法门派差异较大，本引擎不做，缘主问就如实说没排',
    ],
  }
}

/** 按年龄找当前所在的大限。找不到（超出十二限）返回 null。 */
export function daxianAt(daxian, age) {
  return daxian?.daxian?.find((d) => age >= d.startAge && age <= d.endAge) ?? null
}
