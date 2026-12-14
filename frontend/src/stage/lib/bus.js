// 舞台事件总线（window 事件封装）：
// ① 「问卦」跨组件唤起：HUD 右下主按钮 → 大殿问卦抽屉。
//    大殿尚未挂载（正从别殿切回来）时先记账，待大殿挂载订阅后立即兑现。
// ② 「道行即时刷新」：道行结算 / 语录收藏 / 研习成功后派发，HUD 订阅重拉修行档案。
const EVT = 'st-hall-ask'
let pending = false

export function requestAsk() {
  pending = true
  window.dispatchEvent(new Event(EVT))
}

export function onAsk(handler) {
  const fn = () => {
    pending = false
    handler()
  }
  if (pending) fn() // 跨场景切入时挂载即兑现
  window.addEventListener(EVT, fn)
  return () => window.removeEventListener(EVT, fn)
}

// —— 道行即时刷新：cultivation:refresh ——
const CULT_EVT = 'st-cultivation-refresh'

export function emitCultivationRefresh() {
  window.dispatchEvent(new Event(CULT_EVT))
}

export function onCultivationRefresh(handler) {
  const fn = () => handler()
  window.addEventListener(CULT_EVT, fn)
  return () => window.removeEventListener(CULT_EVT, fn)
}

// —— 新对话：全局顶栏 → 大殿重置会话 ——
const NEW_CHAT_EVT = 'st-new-chat'
let pendingNewChat = false

export function requestNewChat() {
  pendingNewChat = true
  window.dispatchEvent(new Event(NEW_CHAT_EVT))
}

export function onNewChat(handler) {
  const fn = () => {
    pendingNewChat = false
    handler()
  }
  if (pendingNewChat) fn()
  window.addEventListener(NEW_CHAT_EVT, fn)
  return () => window.removeEventListener(NEW_CHAT_EVT, fn)
}
