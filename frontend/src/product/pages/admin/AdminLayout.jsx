import { useEffect, useState } from 'react'
import {
  BookOpen,
  Bot,
  ChevronRight,
  ExternalLink,
  KeyRound,
  LayoutDashboard,
  ScrollText,
  Settings2,
  Users,
} from 'lucide-react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'

import { api } from '../../../core/api.js'
import { adminLogout } from '../../../core/adminSession.js'
import { BRAND_NAME } from '../../../core/brand.js'

/* 顶栏要在页面滚下去、页内主标题已经滚出视野之后，仍然告诉管理员「我在哪一页」。
   用一张路由表而不是让六个页面各自往上报标题：上报要么加 context 要么加 props，
   为了一行字不值得，而且漏报一个页面顶栏就会显示错的名字，还不报错。 */
const PAGE_META = {
  '/admin': { section: '总览', title: '运营总览' },
  '/admin/users': { section: '运营', title: '用户与权限' },
  '/admin/castings': { section: '运营', title: '解读质检' },
  '/admin/kb': { section: '运营', title: '知识库' },
  '/admin/kb/settings': { section: '配置', title: '知识索引' },
  '/admin/sessions': { section: '监控', title: 'Agent 运行' },
  '/admin/harness': { section: '配置', title: 'Agent 与模型' },
  '/admin/channels': { section: '配置', title: '登录通道' },
}

const NAV_SECTIONS = [
  {
    label: '总览',
    items: [{ to: '/admin', end: true, label: '运营总览', icon: LayoutDashboard }],
  },
  {
    label: '运营',
    items: [
      { to: '/admin/users', label: '用户与权限', icon: Users },
      { to: '/admin/castings', label: '解读质检', icon: ScrollText },
      { to: '/admin/kb', end: true, label: '知识库', icon: BookOpen },
    ],
  },
  {
    label: '监控',
    items: [{ to: '/admin/sessions', label: 'Agent 运行', icon: Bot }],
  },
  {
    label: '配置',
    items: [
      { to: '/admin/harness', label: 'Agent 与模型', icon: Settings2 },
      { to: '/admin/kb/settings', label: '知识索引', icon: BookOpen },
      { to: '/admin/channels', label: '登录通道', icon: KeyRound },
    ],
  },
]

export default function AdminLayout() {
  // 顶栏显示的是**后台**这个身份，登出登的也是后台那一套——
  // 与缘主登录态无关：看完后台切回大殿，那边照旧登录着。
  const [me, setMe] = useState(null)
  const nav = useNavigate()
  const { pathname } = useLocation()
  const page = PAGE_META[pathname] || { section: '后台', title: '运营管理台' }

  useEffect(() => {
    let alive = true
    api.adminMe().then((d) => { if (alive) setMe(d) }).catch(() => {})
    return () => { alive = false }
  }, [])
  return (
    <div className="xj-admin">
      <aside className="xj-admin-side">
        <div className="xj-admin-brand-wrap">
          <div className="serif xj-admin-brand">{BRAND_NAME}</div>
          <div className="xj-admin-caption">管理中心</div>
        </div>
        <nav className="xj-admin-nav" aria-label="后台主导航">
          {NAV_SECTIONS.map((section) => (
            <div className="xj-admin-nav-group" key={section.label}>
              <div className="xj-admin-nav-label">{section.label}</div>
              {section.items.map(({ to, end, label, icon: Icon }) => (
                <NavLink to={to} end={end} key={to}>
                  <Icon size={18} aria-hidden="true" />
                  <span>{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        {/* 侧栏底部原来还有一个「返回前台」。顶栏在所有宽度下都常驻、也有同一个入口，
            两个一起出现只是让人多犹豫一次，所以这里不再重复。 */}
      </aside>
      <section className="xj-admin-main">
        <header className="xj-admin-topbar">
          <div className="xj-admin-breadcrumb" aria-label="当前位置">
            <span>{page.section}</span>
            <ChevronRight size={14} aria-hidden="true" />
            <b>{page.title}</b>
          </div>
          <div className="xj-admin-topbar-end">
            <NavLink to="/" className="xj-admin-front-link">打开用户端 <ExternalLink size={13} aria-hidden="true" /></NavLink>
            {/* 邮箱原来塞在登出按钮的括号里，被单行省略号一刀切掉，
                管理员看不全自己登录的是哪个账号；拆出来单独一格才能完整显示。 */}
            <div className="xj-admin-user">
              <b>{me?.username}</b>
              <span className="xj-role is-admin">管理员</span>
            </div>
            <button
              className="xj-btn-ghost"
              onClick={async () => { await adminLogout(); nav('/admin/login', { replace: true }) }}
            >
              登出
            </button>
          </div>
        </header>
        <div className="xj-admin-main-body"><Outlet /></div>
      </section>
    </div>
  )
}
