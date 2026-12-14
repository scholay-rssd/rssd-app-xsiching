// 弹窗体系（重设计提案 §4.2 弹窗五型）：
//   半全屏卷轴 ScrollOverlay / 中央玉牌 JadeModal / 底部符纸抽屉 TalismanDrawer
//   / 飘字 toast / 签条气泡 TipBubble。
// 阻塞弹窗统一 <dialog>.showModal()：top layer、::backdrop、inert、焦点圈禁全部免费。
// 层级铁律：同屏嵌套 ≤2 层（硬断言）；返回手势/Esc 只关最上层、绝不退场景。
import { useCallback, useEffect, useRef, useState } from 'react'
import { CAN_USE_HISTORY } from '../lib/embed.js'

// ---------------------------------------------------------------
// 模块级弹窗栈：popstate 只消费最上层弹窗，路由不动。
// 每开一个弹窗 pushState({ stModal: id }) 垫一层历史；
// 返回手势弹掉垫层 → popstate → 关最上层；URL 未变，场景保持原地。
// 微应用里不碰历史（iframe 一导航平台就停掉应用，见 lib/embed.js）：开关都直接进行。
// ---------------------------------------------------------------
const modalStack = [] // 元素：{ id, el, dismiss }

let squelchPop = false // 我们自己补偿性 history.back() 时，压掉一次 popstate
let popBound = false

function bindPopstate() {
  if (popBound) return
  popBound = true
  window.addEventListener('popstate', () => {
    if (squelchPop) {
      squelchPop = false
      return
    }
    const top = modalStack[modalStack.length - 1]
    if (top) top.dismiss() // 只关最上层，不退场景
  })
}

// 供 toast 使用：弹窗打开期间页面其余部分是 inert 的，飘字要挂进最上层 dialog。
function topModalEl() {
  const top = modalStack[modalStack.length - 1]
  return top ? top.el : null
}

// ---------------------------------------------------------------
// useModal(id)：<dialog>.showModal() 的统一封装。
// 用法：const modal = useModal('gua-book')
//       <ScrollOverlay modal={modal} title="卦书">…</ScrollOverlay>
//       <button onClick={modal.open}>展开卦书</button>
// ---------------------------------------------------------------
export function useModal(id) {
  const dialogRef = useRef(null)
  const entryRef = useRef(null)      // 在栈中的登记项；null = 未打开
  const dismissingRef = useRef(false) // 区分「我们主动 close」与「浏览器途径 close」
  const [isOpen, setIsOpen] = useState(false)

  // 实际关闭：清栈、合上 dialog。不动历史（历史由调用方/popstate 负责）。
  const dismiss = useCallback(() => {
    const entry = entryRef.current
    if (!entry) return
    entryRef.current = null
    const i = modalStack.indexOf(entry)
    if (i >= 0) modalStack.splice(i, 1)
    dismissingRef.current = true
    try {
      if (entry.el.open) entry.el.close()
    } finally {
      dismissingRef.current = false
    }
    setIsOpen(false)
  }, [])

  const open = useCallback(() => {
    const el = dialogRef.current
    if (!el || entryRef.current) return
    if (modalStack.length >= 2) {
      // 硬断言：同屏弹窗嵌套上限 2 层，绝不套娃（层级铁律）
      throw new Error(`[stage] 弹窗「${id}」被拒：同屏已叠 ${modalStack.length} 层，嵌套上限为 2`)
    }
    bindPopstate()
    const entry = { id, el, dismiss }
    entryRef.current = entry
    modalStack.push(entry)
    if (CAN_USE_HISTORY) window.history.pushState({ stModal: id }, '') // 垫层：让返回手势先落在弹窗上
    el.showModal()
    setIsOpen(true)
  }, [id, dismiss])

  // 语义化关闭：优先走「弹掉垫层 → popstate → dismiss」，保证历史干净；
  // 垫层已被外力消费（如场景跳转）时直接关。
  const close = useCallback(() => {
    if (!entryRef.current) return
    if (CAN_USE_HISTORY && window.history.state && window.history.state.stModal === id) {
      window.history.back()
    } else {
      dismiss()
    }
  }, [id, dismiss])

  // dialog 被浏览器途径关闭（如 form method="dialog" 提交）：补做清栈与垫层回收。
  const onNativeClose = useCallback(() => {
    if (dismissingRef.current || !entryRef.current) return
    const ownState = CAN_USE_HISTORY && window.history.state && window.history.state.stModal === id
    dismiss()
    if (ownState) {
      squelchPop = true // 补偿性回退只回收垫层，不许再连锁关下层弹窗
      window.history.back()
    }
  }, [id, dismiss])

  // 组件卸载兜底：弹窗还开着就先关掉，自己的垫层能收则收。
  useEffect(() => () => {
    if (!entryRef.current) return
    const ownState = CAN_USE_HISTORY && window.history.state && window.history.state.stModal === id
    dismiss()
    if (ownState) {
      squelchPop = true
      window.history.back()
    }
  }, [id, dismiss])

  return {
    id,
    isOpen,
    open,
    close,
    // 五型壳统一铺在 <dialog> 上的 props：Esc(cancel)/backdrop 点击/原生 close 全部接管
    dialogProps: {
      ref: dialogRef,
      onCancel: (e) => {
        e.preventDefault() // Esc / 系统返回统一改走垫层路径，保持历史一致
        close()
      },
      onClick: (e) => {
        if (e.target === e.currentTarget) close() // 点 ::backdrop（即 dialog 自身）关闭
      },
      onClose: onNativeClose,
    },
  }
}

// ---------------------------------------------------------------
// 母题正式素材（/stage/motifs/*.webp）：一律 CSS background 多层铺设，
// 图缺失时该层不渲染、由下层渐变（或 stage.css 既有底）兜底；不改任何组件 API。
// 颜色只引 --st-* 令牌。
// ---------------------------------------------------------------

// 卷轴两端轴头：scroll-rod-*.webp 是从整幅立轴上切下的轴杆（乌木轴身 + 两端鎏金轴头）。
// 「轴比纸宽、纸收在中间」是这件器物的本相，所以轴挂在 dialog 上铺满、纸另行收窄，样式见 stage.css。

// ---------------------------------------------------------------
// 型一 · 半全屏卷轴：顶到上下沿、左右留场景边保持在场感。
// 用途：卦盘详解、卦书长解读、图鉴详情、案卷回放。
// ---------------------------------------------------------------
export function ScrollOverlay({ modal, title, children }) {
  return (
    <dialog {...modal.dialogProps} className="st-dialog st-scroll" aria-label={title}>
      <div className="st-scroll-paper">
        <header className="st-overlay-head st-scroll-head">
          <h2 className="st-overlay-title">{title}</h2>
          <button type="button" className="st-close" onClick={modal.close} aria-label="收起">關</button>
        </header>
        <div className="st-scroll-body">{children}</div>
      </div>
      <i className="st-scroll-rod st-scroll-rod--top" aria-hidden="true" />
      <i className="st-scroll-rod st-scroll-rod--bottom" aria-hidden="true" />
    </dialog>
  )
}

// ---------------------------------------------------------------
// 型二 · 中央玉牌：确认、单结果、登录。永远小于下层窗口（金字塔原则）。
// 底衬 jade.webp（玄玉牌 + 金线边）：上盖半透面色保文字可读；
// 图缺失时露出最底层渐变（照抄 stage.css 的 .st-jade 底），一样成立。
// 确认类场景另备 seal.webp 朱砂印框，右下角落一枚闲章、克制不抢内容。
// ---------------------------------------------------------------
const JADE_BG_STYLE = {
  background:
    'linear-gradient(165deg, '
    + 'color-mix(in srgb, var(--st-surface-hi) 72%, transparent), '
    + 'color-mix(in srgb, var(--st-surface) 78%, transparent) 55%, '
    + 'color-mix(in srgb, var(--st-paper) 82%, transparent)), '
    + "url('/stage/motifs/jade.webp') center 18% / cover no-repeat, "
    + 'linear-gradient(165deg, var(--st-surface-hi), var(--st-surface) 55%, var(--st-paper))',
}

const JADE_SEAL_STYLE = {
  position: 'absolute',
  right: '12px',
  bottom: '10px',
  width: '32px',
  height: '32px',
  pointerEvents: 'none',
  opacity: 0.4,
  backgroundImage:
    "url('/stage/motifs/seal.webp'), "
    + 'radial-gradient(circle, color-mix(in srgb, var(--st-cinnabar) 45%, transparent) 58%, transparent 62%)',
  backgroundSize: 'contain, 60% 60%',
  backgroundPosition: 'center, center',
  backgroundRepeat: 'no-repeat, no-repeat',
}

// footer：正文超高会在 .st-jade-body 内滚动，主行动放这里才不会被滚没。
export function JadeModal({ modal, title, children, footer, className, plain = false }) {
  const bare = !title
  return (
    <dialog
      {...modal.dialogProps}
      className={['st-dialog', 'st-jade', plain ? 'st-jade--plain' : '', className].filter(Boolean).join(' ')}
      style={plain ? undefined : JADE_BG_STYLE}
      aria-label={title || '提示'}
    >
      <header className={bare ? 'st-overlay-head st-overlay-head--bare' : 'st-overlay-head'}>
        {title ? <h2 className="st-overlay-title">{title}</h2> : null}
        <button type="button" className="st-close" onClick={modal.close} aria-label="收起">關</button>
      </header>
      <div className="st-jade-body">{children}</div>
      {footer && <footer className="st-jade-foot">{footer}</footer>}
      {!plain && <i aria-hidden="true" style={JADE_SEAL_STYLE} />}
    </dialog>
  )
}

// ---------------------------------------------------------------
// 型三 · 底部符纸抽屉：荐术选择、追问输入。≤1/3 屏高；随软键盘上移。
// 顶衬 talisman.webp（玄符顶端朱砂符头纹样）：只铺上沿一窄条、纹样透出即可；
// 图缺失时该层空白，stage.css 既有的朱砂符头与纸面渐变照旧兜底。
// ---------------------------------------------------------------
const TALISMAN_TOP_STYLE = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  height: '22px',
  pointerEvents: 'none',
  opacity: 0.75,
  backgroundImage: "url('/stage/motifs/talisman.webp')",
  backgroundSize: '100% 1200%',
  backgroundPosition: 'center top',
  backgroundRepeat: 'no-repeat',
}

export function TalismanDrawer({ modal, title, children }) {
  return (
    <dialog {...modal.dialogProps} className="st-dialog st-drawer" aria-label={title}>
      <i aria-hidden="true" style={TALISMAN_TOP_STYLE} />
      <div className="st-drawer-body">{children}</div>
    </dialog>
  )
}

// ---------------------------------------------------------------
// 型四 · toast 飘字：+道行、图鉴收录、保存成功。1.5-3s 自动消失，不可点。
// 弹窗打开期间挂进最上层 dialog 内部，绕开 top layer 的 inert 遮蔽。
// ---------------------------------------------------------------
export function toast(message, { duration = 2000 } = {}) {
  const ms = Math.min(3000, Math.max(1500, duration))
  const host = topModalEl()
    || document.querySelector('.stage-root')
    || document.body
  const el = document.createElement('div')
  el.className = 'st-toast'
  el.setAttribute('role', 'status')
  el.textContent = message
  // 多条并存时向上错位排队
  el.style.setProperty('--st-toast-i', String(host.querySelectorAll('.st-toast').length))
  host.appendChild(el)
  requestAnimationFrame(() => el.classList.add('st-toast-in'))
  setTimeout(() => {
    el.classList.remove('st-toast-in')
    el.addEventListener('transitionend', () => el.remove(), { once: true })
    setTimeout(() => el.remove(), 400) // 动画被停用（reduced-motion）时的兜底移除
  }, ms)
}

// ---------------------------------------------------------------
// 型五 · 签条气泡：术语解释。非阻塞浮层，点空白处即收起。
// 用法：<TipBubble open={tip} x={120} y={300} onClose={() => setTip(false)}>贴身解释</TipBubble>
// ---------------------------------------------------------------
export function TipBubble({ open, x = 0, y = 0, onClose, children }) {
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose?.()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open, onClose])

  if (!open) return null
  return (
    <div ref={ref} className="st-tip" role="note" style={{ left: x, top: y }}>
      {children}
    </div>
  )
}
