// 微应用平台（linux.do / Discourse mini-app）的运行时句柄。
//
// SDK 由论坛的微应用加载器注入为 globalThis.miniApp；本地 `vite dev` 预览时没有它，
// 这时一切退回 APP 本地模式的行为（原生存储、按 URL 加载图片、直连模型厂商）。
// 入口 entry.jsx 在 sdk.ready 之后把 sdk 与当前用户登记在这里，其余模块只读。

let state = { sdk: null, user: null }

export function setPlatform(next) {
  state = { ...state, ...next }
}

/** { sdk, user }。sdk 为 null 表示不在平台里（本地预览）；user 为 null 表示访客。 */
export function getPlatform() {
  return state
}

export function inPlatform() {
  return Boolean(state.sdk)
}

/** 平台用户的展示名：昵称优先，没有就用用户名。 */
export function platformDisplayName(user = state.user) {
  if (!user) return ''
  return String(user.name || user.username || '').trim()
}
