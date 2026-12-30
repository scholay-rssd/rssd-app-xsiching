import { createRoot } from 'react-dom/client'
import './theme.css'
// VisualReadingRouter 的共享盘面基础样式暂由此文件提供；其余旧 UI 样式不再进入生产包。
import './product/product.css'
import Root from './Root.jsx'
import { initHanzi } from './stage/lib/hanzi.js'

let root = null

export async function bootstrap() {
  // Dev Mock 必须赶在 AuthProvider 首次 refresh/guest 请求之前接管网络边界。
  // 使用编译期 DEV 常量 + 动态 import，生产构建会连同 fixtures 一起彻底裁掉。
  // 本地模式（APP 内自带 Agent，缘主自填千问密钥）：由手机自己应答 /api/*。
  // VITE_LOCAL_MODE 是编译期常量，网页版构建里这一支连同 Agent 代码整个被裁掉。
  if (import.meta.env.VITE_LOCAL_MODE === '1') {
    const { bootLocalMode } = await import('./local/boot.jsx')
    await bootLocalMode()
  } else if (import.meta.env.DEV) {
    const { installMockApi } = await import('./dev/mockApi.js')
    installMockApi()
  }

  // 网站版：访问统计（只在正式域名上生效）。动态引入，另两个构建的包里没有它。
  if (import.meta.env.VITE_SITE_MODE === '1') {
    import('./site/analytics.js').then(({ installSiteAnalytics }) => installSiteAnalytics()).catch(() => {})
  }

  // 简/繁显示开关：赶在首屏渲染前定下模式（默认简体），免得先闪一下再折算
  initHanzi()

  // 唯一生产前端：沉浸舞台四场景。
  root = createRoot(document.getElementById('root'))
  root.render(<Root />)
}

/**
 * 整棵界面卸掉重挂：路由回到首页、各 Provider 重新从 /api 取数。
 * 微应用里不能整页刷新（iframe 一导航就离开了应用），清空本机记录后用它代替 reload。
 */
export function remountApp() {
  if (!root) return
  root.unmount()
  root = createRoot(document.getElementById('root'))
  root.render(<Root />)
}

// 微应用由 src/miniapp/entry.jsx 在平台就绪、存档读入之后再调 bootstrap()
if (import.meta.env.VITE_MINIAPP !== '1') bootstrap()
