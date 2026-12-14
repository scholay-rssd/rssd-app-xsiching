// v2：Mock 默认关。改键名而不是只改默认值——readDevConfig 是「存的盖默认的」，
// 光改 DEFAULT_CONFIG 对任何一台开过 Mock 的机子都不生效（localStorage 里那个
// enabled:true 会一直盖着）。换个键等于让所有人重新按新默认来一次。
const CONFIG_KEY = '8tri:dev-tools:v2'
const CONFIG_EVENT = '8tri:dev-tools:config'
const LOG_EVENT = '8tri:dev-tools:log'
// v3：记忆库 fixtures 扩容后作废旧的空/脏 session 缓存，避免「正式用户」仍读到清空后的库。
const MOCK_DB_PREFIX = '8tri:dev-mock-db:v3'

export const DEV_SCENARIOS = [
  { value: 'member', label: '正式用户 · 丰富数据' },
  { value: 'guest', label: '访客 · 临时空间' },
  { value: 'admin', label: '管理员 · 全后台' },
  { value: 'empty', label: '正式用户 · 空状态' },
]

export const DEV_RESPONSES = [
  { value: 'normal', label: '正常响应' },
  { value: 'http500', label: '全局 500' },
  { value: 'offline', label: '模拟断网' },
]

export const DEV_STREAMS = [
  { value: 'answer', label: '完整回答' },
  { value: 'ask', label: '结构化追问（默认六爻铜钱）' },
  { value: 'quota', label: '额度用尽' },
  { value: 'conflict', label: '回合冲突' },
  { value: 'error', label: '流式失败' },
]

const DEFAULT_CONFIG = {
  // 默认直连真后端。Mock 整套仍在（fixtures、场景、故障注入都没删），
  // 开发面板上一勾就回来——它现在的用处是「造后端造不出的局」：
  // 全局 500、断网、额度用尽、回合冲突这几种，真后端不好复现。
  enabled: false,
  scenario: 'member',
  responseMode: 'normal',
  streamMode: 'answer',
  latency: 180,
  visible: true,
  expanded: false,
}

function storage() {
  try { return window.localStorage } catch { return null }
}

function sessionStorageSafe() {
  try { return window.sessionStorage } catch { return null }
}

export function devMockDatabaseKey(scenario) {
  return `${MOCK_DB_PREFIX}:${scenario || 'member'}`
}

export function resetDevMockData(scenario) {
  const target = scenario ? devMockDatabaseKey(scenario) : `${MOCK_DB_PREFIX}:`
  const store = sessionStorageSafe()
  if (!store) return
  if (scenario) {
    store.removeItem(target)
    store.removeItem('st_hall_conv')
    return
  }
  for (let index = store.length - 1; index >= 0; index -= 1) {
    const key = store.key(index)
    if (key?.startsWith(target)) store.removeItem(key)
  }
  store.removeItem('st_hall_conv')
}

export function clearDevConversationPointer() {
  sessionStorageSafe()?.removeItem('st_hall_conv')
}

export function readDevConfig() {
  if (typeof window === 'undefined') return { ...DEFAULT_CONFIG }
  try {
    const value = JSON.parse(storage()?.getItem(CONFIG_KEY) || '{}')
    return { ...DEFAULT_CONFIG, ...(value && typeof value === 'object' ? value : {}) }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

export function writeDevConfig(patch) {
  const next = { ...readDevConfig(), ...patch }
  try { storage()?.setItem(CONFIG_KEY, JSON.stringify(next)) } catch { /* dev convenience only */ }
  window.dispatchEvent(new CustomEvent(CONFIG_EVENT, { detail: next }))
  return next
}

export function subscribeDevConfig(listener) {
  const onChange = (event) => listener(event.detail || readDevConfig())
  window.addEventListener(CONFIG_EVENT, onChange)
  return () => window.removeEventListener(CONFIG_EVENT, onChange)
}

const requestLog = []
let logVersion = 0

export function pushDevRequestLog(entry) {
  requestLog.unshift({ id: ++logVersion, at: new Date().toISOString(), ...entry })
  if (requestLog.length > 40) requestLog.length = 40
  window.dispatchEvent(new Event(LOG_EVENT))
}

export function readDevRequestLog() {
  return requestLog
}

export function subscribeDevRequestLog(listener) {
  window.addEventListener(LOG_EVENT, listener)
  return () => window.removeEventListener(LOG_EVENT, listener)
}

export function clearDevRequestLog() {
  requestLog.length = 0
  logVersion += 1
  window.dispatchEvent(new Event(LOG_EVENT))
}

export const DEV_SHORTCUT = '⌘/Ctrl + Shift + M'

export function isDevPanelShortcut(event) {
  return Boolean(
    event
    && !event.isComposing
    && !event.repeat
    && (event.metaKey || event.ctrlKey)
    && event.shiftKey
    && !event.altKey
    && String(event.key || '').toLowerCase() === 'm'
  )
}
