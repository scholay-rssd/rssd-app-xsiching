// linux.do 应用广场（Discourse 微应用）入口。构建见 miniapp/README.md。
//
// 启动顺序：
//   prelude（垫片，见 prelude.js）
//   → 等平台 SDK 就绪，取当前论坛用户
//   → 换上按用户隔离的持久存储、读 asset-index.json、把包内图片读成 Blob URL、接管字体
//   → 走与 APP 本地模式相同的 bootstrap（/api/* 由浏览器自己应答，道长 Agent 在本机跑）
//   → 首屏画出后告诉平台 lifecycle.ready()
//
// 不在平台里（本地 `VITE_MINIAPP=1 vite dev` 预览）时跳过平台那几步，行为同 APP 本地模式。
import './prelude.js'
import { bootstrap } from '../main.jsx'
import { installAssetResolver } from './assets.js'
import { startFontLoader } from './fonts.js'
import { setPlatform } from './platform.js'
import { installPlatformStorage } from './storage.js'

// 「首帧画出之后」再做的事。只靠 requestAnimationFrame 不行：页面在后台标签页里
// 打开时 rAF 停摆，lifecycle.ready() 就一直发不出去。再挂一个计时器兜底，谁先到算谁。
function afterPaint(fn) {
  let done = false
  const run = () => {
    if (done) return
    done = true
    fn()
  }
  requestAnimationFrame(run)
  setTimeout(run, 100)
}

async function readAssetIndex(sdk) {
  try {
    return await sdk.assets.readJson('asset-index.json')
  } catch (error) {
    console.warn('[miniapp] 读不到 asset-index.json，图片与字体将缺失', error)
    return { images: [], fonts: {} }
  }
}

function showFatal(error) {
  console.error('[miniapp] 启动失败', error)
  const root = document.getElementById('root')
  if (root) {
    const box = document.createElement('p')
    box.className = 'xj-miniapp-fatal'
    box.textContent = `加载失败：${String(error?.message || error).slice(0, 200)}。请刷新页面重试。`
    root.replaceChildren(box)
  }
}

async function start() {
  const sdk = globalThis.miniApp ?? null
  if (!sdk) {
    await bootstrap()
    return
  }
  try {
    await sdk.ready
    const user = sdk.permissions.has('user.read')
      ? await sdk.user.getCurrent().catch(() => null)
      : null
    setPlatform({ sdk, user })
    const [, index] = await Promise.all([installPlatformStorage(sdk, user), readAssetIndex(sdk)])
    // 图片要在首次渲染前全部读成 Blob URL：JSX 运行时同步换地址，等不了异步
    const t0 = performance.now()
    const failed = await installAssetResolver(sdk, index.images || [])
    console.info(
      `[miniapp] 包内图片就绪 ${(index.images || []).length - failed.length}/${(index.images || []).length}，`
        + `${Math.round(performance.now() - t0)}ms`,
    )
    await bootstrap()
    // 字体观察者要挂在 body 上，且首屏文字已在 DOM 里，放到渲染之后
    afterPaint(() => startFontLoader(sdk, index.fonts))
  } catch (error) {
    showFatal(error)
  } finally {
    afterPaint(() => {
      sdk.lifecycle.ready().catch((error) => console.warn('[miniapp] lifecycle.ready 失败', error))
    })
  }
}

start()
