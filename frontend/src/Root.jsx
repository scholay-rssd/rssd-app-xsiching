import { Suspense, lazy } from 'react'
import {
  BrowserRouter,
  MemoryRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom'
import AccountDialog from './core/AccountDialog.jsx'
import { AuthProvider } from './core/auth.jsx'
import { CultivationProvider } from './core/cultivation.jsx'
import { stageRoutes } from './stage/Stage.jsx'

// 微应用跑在论坛的沙箱 iframe 里：地址栏属于论坛，history.pushState 也不该去碰，
// 路由只活在内存里。另两个构建照旧用浏览器地址。
const Router = import.meta.env.VITE_MINIAPP === '1' ? MemoryRouter : BrowserRouter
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

            {/* 旧地址只保留兼容跳转，不再把旧 UI 打进生产路由。 */}
            <Route path="/history" element={<Navigate to="/dossier" replace />} />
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
        {/* 网站版没有手机号、微信这些登录方式，登录在账号页（scenes/SiteAccount.jsx）里做 */}
        {import.meta.env.VITE_SITE_MODE !== '1' && <AccountDialog />}
      </AuthProvider>
    </Router>
  )
}
