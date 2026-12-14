/** 二十四时制切成十二时辰；value 取各段代表时刻，供换算接口带上。 */
export const BAZI_SHICHEN = [
  { name: '子时', range: '23:00–00:59', value: '00:00' },
  { name: '丑时', range: '01:00–02:59', value: '02:00' },
  { name: '寅时', range: '03:00–04:59', value: '04:00' },
  { name: '卯时', range: '05:00–06:59', value: '06:00' },
  { name: '辰时', range: '07:00–08:59', value: '08:00' },
  { name: '巳时', range: '09:00–10:59', value: '10:00' },
  { name: '午时', range: '11:00–12:59', value: '12:00' },
  { name: '未时', range: '13:00–14:59', value: '14:00' },
  { name: '申时', range: '15:00–16:59', value: '16:00' },
  { name: '酉时', range: '17:00–18:59', value: '18:00' },
  { name: '戌时', range: '19:00–20:59', value: '20:00' },
  { name: '亥时', range: '21:00–22:59', value: '22:00' },
]

export function shichenOfTime(time = '') {
  if (!time) return null
  const exact = BAZI_SHICHEN.find((item) => item.value === time)
  if (exact) return exact
  const h = Number(String(time).slice(0, 2))
  if (!Number.isFinite(h)) return null
  return BAZI_SHICHEN[Math.floor(((h + 1) % 24) / 2)] || null
}

export function ageFromBirthDate(isoDate, at = new Date()) {
  const [year, month, day] = String(isoDate || '').split('-').map(Number)
  if (!year || !month || !day) return null
  let age = at.getFullYear() - year
  const md = (at.getMonth() + 1) * 100 + at.getDate()
  if (md < month * 100 + day) age -= 1
  return age >= 0 ? age : null
}
