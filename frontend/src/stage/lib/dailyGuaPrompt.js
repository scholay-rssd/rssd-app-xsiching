import { todayKey } from './dailyGua.js'

const presentedKey = (iso) => `st:daily-gua:presented:${iso}`
const seenKey = (iso) => `st:daily-gua:seen:${iso}`

export function hasPresentedDailyGua(iso = todayKey()) {
  try {
    return localStorage.getItem(presentedKey(iso)) === '1'
  } catch {
    return false
  }
}

export function markDailyGuaPresented(iso = todayKey()) {
  try {
    localStorage.setItem(presentedKey(iso), '1')
  } catch {
    // 隐私模式无法落盘时，本次页面生命周期仍由调用方的 ref 防止重复弹出。
  }
}

export function clearDailyGuaPresented(iso = todayKey()) {
  try {
    localStorage.removeItem(presentedKey(iso))
  } catch {
    // 隐私模式无法落盘时忽略；调用方仍可依赖刷新重置本次生命周期的 ref。
  }
}

/** 今日这一卦是否已在弹窗里揭开（首页据此换掉通用底图）。 */
export function hasSeenDailyGua(iso = todayKey()) {
  return Boolean(readDailyGuaSeen(iso))
}

export function readDailyGuaSeen(iso = todayKey()) {
  try {
    const raw = localStorage.getItem(seenKey(iso))
    if (!raw) return null
    const value = JSON.parse(raw)
    if (!value || typeof value !== 'object' || !value.name || !Array.isArray(value.lines)) return null
    return {
      name: String(value.name),
      lines: value.lines.map(Boolean),
      clause: typeof value.clause === 'string' ? value.clause : '',
      img: typeof value.img === 'string' ? value.img : '',
    }
  } catch {
    return null
  }
}

export function markDailyGuaSeen(card, iso = todayKey()) {
  if (!card?.gua?.name || !Array.isArray(card.lines)) return
  try {
    localStorage.setItem(seenKey(iso), JSON.stringify({
      name: card.gua.name,
      lines: card.lines.map(Boolean),
      clause: card.clause || '',
      img: card.gua.img || '',
    }))
  } catch {
    /* 隐私模式下记不住，首页本次会话仍可由调用方 state 更新 */
  }
}

export function clearDailyGuaSeen(iso = todayKey()) {
  try {
    localStorage.removeItem(seenKey(iso))
  } catch {
    /* ignore */
  }
}

/** Dev 面板重演：提示与已揭卦一并清掉。 */
export function clearDailyGuaVisit(iso = todayKey()) {
  clearDailyGuaPresented(iso)
  clearDailyGuaSeen(iso)
}
