import { Suspense, lazy, useEffect, useState } from 'react'
import {
  BrowserRouter,
  MemoryRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom'
import AccountDialog from './core/AccountDialog.jsx'
import {
  getAdminToken,
  onAdminAuthChange,
  refreshAdminToken,
} from './core/adminSession.js'
import { AuthProvider } from './core/auth.jsx'
import { CultivationProvider } from './core/cultivation.jsx'
import { stageRoutes } from './stage/Stage.jsx'

// 微应用跑在论坛的沙箱 iframe 里：地址栏属于论坛，history.pushState 也不该去碰，
// 路由只活在内存里。另两个构建照旧用浏览器地址。
const Router = import.meta.env.VITE_MINIAPP === '1' ? MemoryRouter : BrowserRouter
// 管理台不进微应用包（整组路由在下面按编译期常量裁掉）。
const WITH_ADMIN = import.meta.env.VITE_MINIAPP !== '1'

// 管理台只有管理员会进，单独切一个 chunk，别压在所有人的首屏包里。
// 标 PURE：微应用构建里这些常量没人用，打包器才敢连同动态 import 一起删掉。
const AdminLayout = /* @__PURE__ */ lazy(() => import('./product/pages/admin/AdminLayout.jsx'))
const AdminOverview = /* @__PURE__ */ lazy(() => import('./product/pages/admin/AdminOverview.jsx'))
const AdminSessions = /* @__PURE__ */ lazy(() => import('./product/pages/admin/AdminSessions.jsx'))
const AdminCastings = /* @__PURE__ */ lazy(() => import('./product/pages/admin/AdminCastings.jsx'))
const AdminHarness = /* @__PURE__ */ lazy(() => import('./product/pages/admin/AdminHarness.jsx'))
const AdminAuthChannels = /* @__PURE__ */ lazy(() => import('./product/pages/admin/AdminAuthChannels.jsx'))
const AdminSignIn = /* @__PURE__ */ lazy(() => import('./product/pages/admin/AdminSignIn.jsx'))
const AdminKB = /* @__PURE__ */ lazy(() => import('./product/pages/admin/AdminKB.jsx'))
const AdminUsers = /* @__PURE__ */ lazy(() => import('./product/pages/admin/AdminUsers.jsx'))

// 开发面板只在 Vite dev 构建中成为模块图的一部分；生产构建会连同动态 chunk 一起裁掉。
const DevPanel = import.meta.env.DEV
  ? lazy(() => import('./dev/DevPanel.jsx'))
  : null

const HOME_REDIRECTS = [
  '/dao',
  '/palace',
  '/methods',
  '/meihua',
  '/bazi',
  '/ziwei',
  '/cezi',
  '/xiangshu',
  '/xingming',
  '/fengshui',
  '/qiufu',
  '/qimen',
  '/liuren',
]

// 运营管理台门禁：认的是**后台那套凭证**，与缘主登录态无关。
//
// 从前这里看的是缘主的 useAuth()，没登录就送去大殿的登录弹窗——而那个弹窗只有
// 手机号/微信/Passkey，管理员在产品里根本没有入口。现在两套身份彻底分开：
// 有没有后台令牌只问 adminSession，进不去就去 /admin/login。
function RequireAdmin() {
  const [state, setState] = useState('checking')
  const location = useLocation()

  useEffect(() => {
    let alive = true
    // 页面刚打开时内存里没有令牌（刻意不落 localStorage），
    // 用 HttpOnly 的后台 Cookie 换一枚；换不到就是没登录。
    const settle = (ok) => { if (alive) setState(ok ? 'in' : 'out') }
    if (getAdminToken()) settle(true)
    else refreshAdminToken().then(() => settle(true)).catch(() => settle(false))
    return onAdminAuthChange((ok) => { if (alive && !ok) setState('out') })
  }, [])

  if (state === 'checking') return null
  if (state === 'out') {
    const next = encodeURIComponent(location.pathname + location.search)
    return <Navigate to={`/admin/login?next=${next}`} replace />
  }
  return (
    <Suspense fallback={null}>
      <Outlet />
    </Suspense>
  )
}

function LoginRedirect() {
  const location = useLocation()
  const incoming = new URLSearchParams(location.search)
  const target = new URLSearchParams()
  target.set('auth', '1')
  target.set('next', incoming.get('next') || incoming.get('returnTo') || '/')
  if (incoming.get('mode') === 'register') target.set('mode', 'register')
  return <Navigate to={`/?${target.toString()}`} replace />
}

export default function Root() {
  return (
    <Router>
      <AuthProvider>
        <CultivationProvider>
          <Routes>
            {/* 唯一生产 UI：大师 / 命簿 / 图鉴 / 黄历。 */}
            {stageRoutes()}

            {/* 后台登录页放在门禁之外——进不去的人才会被送到这里。 */}
            {WITH_ADMIN && (
              <Route
                path="/admin/login"
                element={<Suspense fallback={null}><AdminSignIn /></Suspense>}
              />
            )}

            {/* 运营管理台：与舞台并列的另一套界面，仅管理员可见。 */}
            {WITH_ADMIN && (
            <Route element={<RequireAdmin />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<AdminOverview />} />
                <Route path="sessions" element={<AdminSessions />} />
                <Route path="castings" element={<AdminCastings />} />
                <Route path="harness" element={<AdminHarness />} />
                <Route path="channels" element={<AdminAuthChannels />} />
                <Route path="kb" element={<AdminKB />} />
                <Route path="kb/settings" element={<AdminKB />} />
                <Route path="users" element={<AdminUsers />} />
              </Route>
            </Route>
            )}

            {/* 旧地址只保留兼容跳转，不再把旧 UI 打进生产路由。 */}
            <Route path="/history" element={<Navigate to="/archive" replace />} />
            <Route path="/gua" element={<Navigate to="/codex" replace />} />
            <Route path="/huangli" element={<Navigate to="/almanac" replace />} />
            <Route path="/immersive" element={<Navigate to="/" replace />} />
            <Route path="/login" element={<LoginRedirect />} />
            {HOME_REDIRECTS.map((path) => (
              <Route key={path} path={path} element={<Navigate to="/" replace />} />
            ))}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          {DevPanel && (
            <Suspense fallback={null}>
              <DevPanel />
            </Suspense>
          )}
        </CultivationProvider>
        <AccountDialog />
      </AuthProvider>
    </Router>
  )
}
