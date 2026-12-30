// 全局顶栏 Navbar：左侧 logo，右侧四项导航。
// 收起（未选中）：纯文字；展开（选中）：图标 + 文字。
import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import {
  Archive,
  BookOpenText,
  CalendarDays,
  KeyRound,
  UserRound,
  LibraryBig,
  MessageSquareText,
} from 'lucide-react'
import { useAuth } from '../../core/auth.jsx'
import { requestNewChat } from '../lib/bus.js'
import { getHanziMode, setHanziMode, subscribeHanzi } from '../lib/hanzi.js'
import './stage-nav.css'
import { BRAND_NAV_LABEL, BRAND_SEAL } from '../../core/brand.js'

const NAV_ITEMS = [
  { to: '/', label: '問卦', icon: MessageSquareText, end: true },
  { to: '/codex', label: '國學', icon: BookOpenText },
  { to: '/almanac', label: '黃曆', icon: CalendarDays },
  { to: '/dossier', label: '檔案', icon: Archive },
]

// 网站版：站上的文章（引擎生成的页面，不属于这个应用）。普通链接，整页跳转过去。
const LIBRARY_HREF = '/archive'

export default function StageNav({ onWarm }) {
  const { ready } = useAuth()
  const [hanzi, setHanzi] = useState(getHanziMode)
  const { pathname } = useLocation()
  // 「点了，但那一扇门还在路上」。慢网下路由跳转被 React 的过渡裹着：
  // 地址栏立刻变了，屏上却还是旧场景，连高亮都不动，按钮看着像坏的，用户会连点。
  // 所以自己记一笔点向哪里，等真的切过去（pathname 变了）再抹掉。
  // 注：v7 的 useNavigation() 只活在 data router 里，本站用的是 <BrowserRouter>，取不到。
  const [pendingTo, setPendingTo] = useState(null)

  useEffect(() => subscribeHanzi(setHanzi), [])
  useEffect(() => { setPendingTo(null) }, [pathname])

  const hanziToggle = (
    // 单字开关：显示的是「切过去」的那一边。自身文案不参与折算，
    // 否则简体模式下这颗字会被自己转一遍
    <button
      type="button"
      className="st-nav-hanzi"
      data-hanzi-keep=""
      aria-label={hanzi === 's' ? '切换为繁体' : '切換為簡體'}
      title={hanzi === 's' ? '切换为繁体' : '切換為簡體'}
      onClick={() => setHanziMode(hanzi === 's' ? 't' : 's')}
    >
      {hanzi === 's' ? '繁' : '简'}
    </button>
  )

  // itemClass：顶栏用 st-nav-item（收起只显字、选中展开图标），APP 底栏用 st-tab（图标+字常显）
  const renderLinks = (itemClass) => NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
    <NavLink
      key={to}
      to={to}
      end={!!end}
      className={({ isActive }) => [
        itemClass,
        isActive ? 'is-active' : '',
        pendingTo === to ? 'is-pending' : '',
      ].filter(Boolean).join(' ')}
      aria-label={label}
      title={label}
      aria-disabled={!ready || undefined}
      aria-busy={pendingTo === to || undefined}
      // 有意向就先去取那一扇门：手指按下、鼠标移上、键盘聚焦都算。
      onPointerEnter={() => onWarm?.(to)}
      onPointerDown={() => onWarm?.(to)}
      onFocus={() => onWarm?.(to)}
      onClick={(event) => {
        if (!ready) {
          event.preventDefault()
          return
        }
        // 目标就是当前这一页时不进等待态，否则永远等不到 pathname 变化
        setPendingTo(to === pathname ? null : to)
      }}
    >
      <span className={`${itemClass === 'st-tab' ? 'st-tab-icon' : 'st-nav-icon'}`} aria-hidden="true">
        <Icon size={itemClass === 'st-tab' ? 20 : 18} />
      </span>
      <span className={itemClass === 'st-tab' ? 'st-tab-label' : 'st-nav-label'}>{label}</span>
    </NavLink>
  ))

  const brand = (
    <Link
      className="st-nav-brand"
      to="/"
      aria-label={`${BRAND_NAV_LABEL}首頁`}
      onClick={() => requestNewChat()}
    >
      {/* 印章字：brand.json 的 seal，未配时取字标倒数第二字 */}
      <span className="st-nav-brand__seal" aria-hidden="true">{BRAND_SEAL}</span>
      <strong className="st-nav-brand__name">{BRAND_NAV_LABEL}</strong>
    </Link>
  )

  // APP 包（本地模式）：手机 APP 的惯例布局——顶栏只留字标与两颗小工具，
  // 四个主入口挪到拇指够得着的底部标签栏。标签栏不能放进 header：header 带
  // backdrop-filter，会成为 fixed/absolute 子元素的包含块。网页版构建里这一支被裁掉。
  // 网站版虽然也是 Agent 在页面里跑，界面仍是网页的布局，不走这一支。
  if (import.meta.env.VITE_LOCAL_MODE === '1' && import.meta.env.VITE_SITE_MODE !== '1') {
    return (
      <>
        <header className="st-nav st-nav--local" role="banner">
          {brand}
          <div className="st-nav-tools">
            {hanziToggle}
            <button
              type="button"
              className="st-nav-hanzi"
              aria-label={import.meta.env.VITE_MINIAPP === '1' ? '模型密钥设置' : '账号与模型'}
              title={import.meta.env.VITE_MINIAPP === '1' ? '模型密钥设置' : '账号与模型'}
              onClick={() => window.dispatchEvent(new CustomEvent('xj:open-local-settings'))}
            >
              {/* 微应用里这里只管密钥；手机应用里还管登录 */}
              {import.meta.env.VITE_MINIAPP === '1'
                ? <KeyRound size={13} strokeWidth={1.8} aria-hidden="true" />
                : <UserRound size={13} strokeWidth={1.8} aria-hidden="true" />}
            </button>
          </div>
        </header>
        <nav className="st-tabbar" aria-label="主要導航">
          {renderLinks('st-tab')}
        </nav>
      </>
    )
  }

  return (
    <header className="st-nav" role="banner">
      {brand}
      <nav className="st-nav-links" aria-label="主要導航">
        {hanziToggle}
        {renderLinks('st-nav-item')}
        {import.meta.env.VITE_SITE_MODE === '1' && (
          <a className="st-nav-item" href={LIBRARY_HREF} aria-label="文庫" title="文庫">
            <span className="st-nav-icon" aria-hidden="true"><LibraryBig size={18} /></span>
            <span className="st-nav-label">文庫</span>
          </a>
        )}
      </nav>
    </header>
  )
}
