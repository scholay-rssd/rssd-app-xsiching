// 本地模式入口：接管 /api/*（见 localApi.js），并挂上模型密钥设置面板。
// 必须赶在 AuthProvider 首次请求之前执行——与 dev mock 同一个时机。
import { createRoot } from 'react-dom/client'
import { installLocalApi } from './localApi.js'
import './app-shell.css'

export async function bootLocalMode() {
  const runtime = installLocalApi()
  // 网站版没有密钥可填，不挂设置面板
  if (import.meta.env.VITE_SITE_MODE === '1') return
  // 手机应用：读出本机的登录，接上「登录后走本站 AI」这条路。要赶在界面第一次渲染之前，
  // 不然首屏会先当成没登录。微应用的身份由所在平台给，不走这里。
  if (import.meta.env.VITE_MINIAPP !== '1') {
    try {
      const [{ appClient, startAppSession, useNativeFetch }, { createClientModelFetch }, { setHouse }] = await Promise.all([
        import('../app/session.js'),
        import('../site/modelBridge.js'),
        import('./config.js'),
      ])
      useNativeFetch(runtime.originalFetch)
      setHouse({
        signedIn: () => appClient.getState().signedIn,
        modelFetch: createClientModelFetch(appClient),
      })
      // 读钥匙串通常是一瞬间的事；万一它迟迟不回，也不让首屏一直等着。读完之后登录状态自己会更新
      await Promise.race([
        startAppSession().catch((error) => console.error('[app] 读不出本机的登录', error)),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ])
    } catch (error) {
      // 登录接不上不该挡住整个应用：排盘、图鉴、黄历和自带密钥照样能用
      console.error('[app] 登录没有接上', error)
    }
  }
  // 动态引入：网站版的包里不带设置面板
  import('./LocalSettings.jsx').then(({ default: LocalSettings }) => {
    const host = document.createElement('div')
    host.id = 'xj-local-settings'
    document.body.appendChild(host)
    createRoot(host).render(<LocalSettings />)
  })
}
