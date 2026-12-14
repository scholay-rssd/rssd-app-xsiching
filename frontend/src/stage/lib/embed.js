// 微应用（linux.do 应用广场）跑在 sandbox="allow-scripts" 的 iframe 里，比网页版多两条规矩：
//
//   · iframe 不许导航。history.pushState / back、location.reload / replace、<a href> 跳转都会
//     让平台的加载器看到 load / pagehide / 地址变化，当场判「应用异常跳转」并停掉应用。
//   · 没有 allow-modals。window.confirm 不弹框、直接返回 false——确认类操作会悄悄永远不执行。
//
// 网页版与 APP 走原生能力不变；下面的分支在那两个构建里被常量折叠掉，微应用代码不会进包。

/** 能否借用浏览器历史（弹窗垫层、册视图返回手势等）。微应用里一律不碰。 */
export const CAN_USE_HISTORY = import.meta.env.VITE_MINIAPP !== '1'

/** 二次确认。网页版 / APP 用原生 confirm；微应用用应用内的确认框。返回 Promise<boolean>。 */
export async function confirmAction(message, options) {
  if (import.meta.env.VITE_MINIAPP === '1') {
    const { confirmInApp } = await import('../../miniapp/confirm.js')
    return confirmInApp(message, options)
  }
  return window.confirm(message)
}

/** 「重新载入」：网页版 / APP 整页刷新；微应用不能刷新 iframe，改为把整个界面重挂一遍。 */
export async function reloadApp() {
  if (import.meta.env.VITE_MINIAPP === '1') {
    const { remountApp } = await import('../../main.jsx')
    remountApp()
    return
  }
  window.location.reload()
}
