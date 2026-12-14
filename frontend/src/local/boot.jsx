// 本地模式入口：接管 /api/*（见 localApi.js），并挂上模型密钥设置面板。
// 必须赶在 AuthProvider 首次请求之前执行——与 dev mock 同一个时机。
import { createRoot } from 'react-dom/client'
import { installLocalApi } from './localApi.js'
import './app-shell.css'

export function bootLocalMode() {
  installLocalApi()
  // 网站版没有密钥可填，不挂设置面板
  if (import.meta.env.VITE_SITE_MODE === '1') return
  // 动态引入：网站版的包里不带设置面板
  import('./LocalSettings.jsx').then(({ default: LocalSettings }) => {
    const host = document.createElement('div')
    host.id = 'xj-local-settings'
    document.body.appendChild(host)
    createRoot(host).render(<LocalSettings />)
  })
}
