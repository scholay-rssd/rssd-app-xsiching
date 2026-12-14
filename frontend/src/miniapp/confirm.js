// 应用内确认框，替代沙箱里被禁用的 window.confirm（见 src/stage/lib/embed.js）。
//
// 用原生 <dialog>.showModal()：它不受 allow-modals 约束，自带 top layer、背景 inert 与焦点圈禁；
// 别的弹窗开着时再叠一层也照样在最上面。Esc 等同「取消」。只用 DOM API 与 textContent，
// 不依赖 React，也不往页面里塞 HTML 字符串。
import './confirm.css'

function button(text, className) {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = className
  el.textContent = text
  return el
}

export function confirmInApp(message, { okText = '確定', cancelText = '取消' } = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog')
    dialog.className = 'xj-confirm'
    dialog.setAttribute('aria-label', '確認')

    const text = document.createElement('p')
    text.className = 'xj-confirm__text'
    text.textContent = String(message)

    const cancel = button(cancelText, 'xj-confirm__btn')
    const ok = button(okText, 'xj-confirm__btn xj-confirm__btn--ok')
    const actions = document.createElement('div')
    actions.className = 'xj-confirm__actions'
    actions.append(cancel, ok)
    dialog.append(text, actions)

    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      if (dialog.open) dialog.close()
      dialog.remove()
      resolve(value)
    }
    cancel.addEventListener('click', () => finish(false))
    ok.addEventListener('click', () => finish(true))
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault()
      finish(false)
    })
    dialog.addEventListener('close', () => finish(false))

    document.body.append(dialog)
    dialog.showModal()
    cancel.focus() // 删除类操作：默认焦点放在「取消」上
  })
}
