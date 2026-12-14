// 公共修行状态：道行 / 境界 / 图鉴。简仪版与仙宫版共享同一 Provider，
// 消除两端各自 useEffect 拉取的重复，并统一「道行 +N 飘字 / 境界跃迁庆祝」。
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { useAuth } from './auth.jsx'

const Ctx = createContext(null)

export function CultivationProvider({ children }) {
  const { user, ready } = useAuth()
  const [summary, setSummary] = useState(null)
  const [gain, setGain] = useState(null) // 最近一次道行飘字 { id, amount }
  const [levelUp, setLevelUp] = useState(null) // 境界跃迁庆祝 { realm_name }
  const seq = useRef(0)

  const refresh = useCallback(async () => {
    try {
      const next = await api.cultivation()
      setSummary(next)
      return next
    } catch {
      return null // 未登录 / 网络问题：静默，HUD 走占位
    }
  }, [])

  useEffect(() => {
    if (ready && user) refresh()
    else setSummary(null)
  }, [ready, user, refresh])

  // 一次结算结果（settle_divine / run.completed 的 result.merit）→ 刷新 + 飘字 + 可能的跃迁庆祝。
  const notifyMerit = useCallback((merit) => {
    if (!merit) return
    if (typeof merit.gained === 'number' && merit.gained > 0) {
      seq.current += 1
      setGain({ id: seq.current, amount: merit.gained })
    }
    if (merit.leveled_up) setLevelUp({ realm_name: merit.realm_name })
    refresh()
  }, [refresh])

  const clearGain = useCallback(() => setGain(null), [])
  const clearLevelUp = useCallback(() => setLevelUp(null), [])

  return (
    <Ctx.Provider value={{ summary, refresh, notifyMerit, gain, clearGain, levelUp, clearLevelUp }}>
      {children}
    </Ctx.Provider>
  )
}

// 未包裹 Provider 时返回空对象，调用方以可选链取值，避免崩溃。
export const useCultivation = () => useContext(Ctx) || {}
