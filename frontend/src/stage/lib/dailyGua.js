// 日期键 + 今日展示签辅助。
//
// 取签仅供「今日首次」弹窗的揭示动效——同一天恒同卦，展示卦画与简短卦辞。
// 这是首页展示签，不是本卷正盘。真正的问事排盘仍由对话 Agent 工具生成，
// 不得把这里的结果写进 prompt 或对话账本。

const BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE) || ''

export function todayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

let codexCache = null

export async function loadGuaCodex() {
  if (codexCache) return codexCache
  // 事实源是 codex_entries 表，无静态兜底（理由见 Codex.jsx 的 fetchCodexData）。
  // 条目的结构化字段在 data 里，这里摊平成扁平对象，
  // 取签那段（按 name/guaci/lower 取）不必跟着改。
  const res = await fetch('/api/codex/gua')
  if (!res.ok) throw new Error('卦签数据取不出')
  const body = await res.json()
  const entries = Array.isArray(body?.entries) ? body.entries : []
  if (!entries.length) throw new Error('卦签数据为空')
  codexCache = entries.map((e) => ({ ...e.data, name: e.key, img: e.img }))
  return codexCache
}

/** 今日黄历；取不到返回 null（取签会退化成只按日期，仍然同日恒同卦）。 */
export async function fetchHuangliToday() {
  try {
    const res = await fetch(`${BASE}/api/huangli/today`)
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

function hashStr(s) {
  let h = 0
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h
}

// hashStr 的低位几乎只由末尾几个字符决定，直接对 64 取模时一年里有二十来卦从不出现。
// 取模前再搅一遍（murmur3 的收尾），让每一位都受整串影响。
function mix(h) {
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/** 日期 + 日干支做确定性 hash：同日恒同卦。 */
export function pickDailyGua(list, iso, dayGanzhi = '') {
  if (!Array.isArray(list) || !list.length) return null
  return list[mix(hashStr(`${iso}#${dayGanzhi || ''}`)) % list.length]
}

// 三画卦 → 自下而上爻列（1=阳 0=阴）
// 与 Codex TRIGRAM_LINES 同口径：库里上下卦可能是 兌/離。
const TRIGRAM = {
  乾: [1, 1, 1], 兑: [1, 1, 0], 兌: [1, 1, 0], 离: [1, 0, 1], 離: [1, 0, 1],
  震: [1, 0, 0], 巽: [0, 1, 1], 坎: [0, 1, 0], 艮: [0, 0, 1], 坤: [0, 0, 0],
}

/** 六爻自下而上：下卦三爻 + 上卦三爻。 */
export function guaLines(gua) {
  if (!gua) return []
  return [...(TRIGRAM[gua.lower] || []), ...(TRIGRAM[gua.upper] || [])]
}

/** 卦辞只取第一句：卡片上放不下整段。 */
export function firstClause(s = '') {
  const i = s.indexOf('。')
  return i >= 0 ? s.slice(0, i + 1) : s
}

/** 为今日首次弹窗取一卦：失败时抛错，由 UI 兜底。 */
export async function resolveDailyGuaReveal(iso = todayKey()) {
  const [list, huangli] = await Promise.all([loadGuaCodex(), fetchHuangliToday()])
  const gua = pickDailyGua(list, iso, huangli?.dayGanzhi || '')
  if (!gua) throw new Error('今日卦象未能生成')
  return {
    gua,
    lines: guaLines(gua),
    clause: firstClause(gua.guaci || ''),
    dayGanzhi: huangli?.dayGanzhi || '',
  }
}
