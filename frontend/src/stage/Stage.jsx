// 舞台根：全局唯一的一屏容器（重设计提案 §4.2 舞台-场景-弹窗）。
// 职责：固定一屏视口、锁页面滚动、软键盘遮挡量写 --kb-offset、
// 居中手机宽主内容区 + 顶部 Navbar + 四场景路由。
import {
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import { Outlet, Route, useLocation } from 'react-router-dom'
import SceneBoundary from './components/SceneBoundary.jsx'
import StageNav from './components/StageNav.jsx'
import AgentHome from './scenes/AgentHome.jsx'
import './stage.css'

// 大殿是首屏，静态引入；另外三个场景各切一份，进去才拉。
//
// 每个场景只留一个「取一次」的加载器，预热与 lazy 必须共用同一个 promise：
// 打包器只在第一次取这份场景时把它的样式表插进页面并等样式到位，之后再取
// 同一份就直接放行、不再等样式。要是预热占了第一次、lazy 走的是第二次，
// 场景就会抢在样式前面挂载——整屏退化成浏览器默认长相，几秒后才「穿上衣服」。
// 共用一个 promise 后谁先谁后都得等样式就位，顺带也不会重复请求。
// 失败不留底：清掉 promise，下一次从头再来。
function sceneLoader(load) {
  let pending = null
  return () => {
    if (!pending) {
      pending = load().catch((err) => {
        pending = null
        throw err
      })
    }
    return pending
  }
}

const SCENE_LOADERS = {
  '/codex': sceneLoader(() => import('./scenes/Codex.jsx')),
  '/almanac': sceneLoader(() => import('./scenes/Almanac.jsx')),
  '/dossier': sceneLoader(() => import('./scenes/Archive.jsx')),
  // 账号与安全不在顶栏，是从登录弹窗/档案页走进来的一处；同样切一份，进去才拉
  // 网站版的账号是本站的邮箱登录，另有一页；写成条件表达式，打包时另一页不会进包
  '/account': sceneLoader(() => (import.meta.env.VITE_SITE_MODE === '1' ? import('./scenes/SiteAccount.jsx') : import('./scenes/Account.jsx'))),
}

const loadScene = (path) => SCENE_LOADERS[path]?.() ?? Promise.resolve()

// 顶栏手势预热：鼠标移上去 / 手指按下 / 键盘聚焦时就开始取，点下去少等一截。
//
// 原先是首屏之后空闲无脑预热三个场景，撤掉了：那个窗口手机正忙着抢带宽下字体、
// 立绘和接口，取失败还没人知道（连个提示都没有），而浏览器会把这次失败记一整页，
// 雷埋到用户第一次点顶栏才炸。跟着手势走，失败就落在这一次点击上，
// 用户当场看到提示并能重来。
function warmScene(path) {
  loadScene(path).catch(() => {})
}

// 样式表的结局（load / error）只播一次，错过就再也问不到了。所以从这份代码一加载
// 就盯住 head：每根样式表记下它究竟是「好了」、「坏了」，还是仍在路上。
// 这三态是 reviveStyles 唯一敢动手的依据——只看 link.sheet 分不出后两者。
const SHEET_FATE = new WeakMap()
const SHEET_SINCE = new WeakMap()

// 能读到规则就是真的生效了。跨站样式读不到规则，只能靠 load 事件定性。
function sheetReadable(link) {
  try {
    return (link.sheet?.cssRules.length ?? 0) > 0
  } catch {
    return false
  }
}

function watchSheet(link) {
  if (SHEET_SINCE.has(link)) return
  SHEET_SINCE.set(link, Date.now())
  // 已经能读到规则的，说明它在我们接手之前就好了，load 事件不会再来
  if (sheetReadable(link)) {
    SHEET_FATE.set(link, 'ok')
    return
  }
  link.addEventListener('load', () => SHEET_FATE.set(link, 'ok'), { once: true })
  link.addEventListener('error', () => SHEET_FATE.set(link, 'bad'), { once: true })
}

document.querySelectorAll('link[rel="stylesheet"]').forEach(watchSheet)
// 场景样式表是打包器取场景时插进 head 的，只盯这一层就够，不必扫整棵树
new MutationObserver((records) => {
  records.forEach(({ addedNodes }) => addedNodes.forEach((node) => {
    if (node.nodeType === 1 && node.matches?.('link[rel="stylesheet"]')) watchSheet(node)
  }))
}).observe(document.head, { childList: true })

// 一根样式表在路上最多容忍这么久，之后按「坏了」处置
const SHEET_STALE_MS = 10000
// 换新之后等它落地的上限：按钮的反应不该被一张样式表无限拖着
const REVIVE_WAIT_MS = 4000

// 重来一次之前先补样式表：打包器认定「这份样式处理过了」，再取一次场景也不会
// 重新去拿它，救回来的场景会裸着挂上——正是最难看的那种失败。所以自己把确实坏了的
// 那几根原地换新（换在原位，样式先后顺序不变），等它们落地再放场景进来。
//
// 只动「已经坏了」的：还在路上的那根一旦被换掉，打包器等的是原来那个节点，
// 它离开文档后 load 与 error 都不会再来，那个等待就永远落不了地——记忆化之后
// 整处场景从此打不开，还一声不响。这条是实测踩过的坑，别再放宽。
function reviveStyles() {
  const waits = []
  // 换新之后还是取不回来，说明这份样式在这一页里已经要不到了。这时候放场景进来，
  // 用户拿到的是一屏没有样式的东西：内容溢出被裁掉又滚不动，还没有任何提示可点。
  // 宁可让重试失败，把那张能重来的卡片留在屏上——难看的成功不如诚实的失败。
  let lost = false
  document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
    if (!link.href.startsWith(window.location.origin)) return
    watchSheet(link)
    if (SHEET_FATE.get(link) === 'ok' || sheetReadable(link)) return
    if (SHEET_FATE.get(link) !== 'bad'
      && Date.now() - (SHEET_SINCE.get(link) ?? 0) < SHEET_STALE_MS) return
    const fresh = link.cloneNode()
    watchSheet(fresh)
    waits.push(new Promise((done) => {
      fresh.addEventListener('load', done, { once: true })
      fresh.addEventListener('error', () => { lost = true; done() }, { once: true })
    }))
    // 万一真有人还在等这根旧的（久到超时那种），先给它一个了断：
    // 等不到结局会把那处场景永久关在门外，宁可当场失败——用户看得见，也还能重来。
    link.dispatchEvent(new Event('error'))
    link.replaceWith(fresh)
  })
  if (!waits.length) return Promise.resolve()
  return Promise.race([
    Promise.all(waits),
    // 超时只是「等太久」，不算取不回来：放它挂上，别把按钮永远吊着
    new Promise((done) => { setTimeout(done, REVIVE_WAIT_MS) }),
  ]).then(() => {
    if (lost) throw new Error('Unable to preload CSS: 场景样式没能取回')
  })
}

// lazy 实例会把失败结果记死在自己身上，同一个实例再渲染只会原样抛出、不会重新去取。
// 所以重试的办法是整批换新，场景壳重新挂载时自然拿到新的那一批。
let SCENES = buildScenes()

function buildScenes() {
  return {
    '/codex': lazy(SCENE_LOADERS['/codex']),
    '/almanac': lazy(SCENE_LOADERS['/almanac']),
    '/dossier': lazy(SCENE_LOADERS['/dossier']),
    '/account': lazy(SCENE_LOADERS['/account']),
  }
}

// 场景壳：lazy 实例现取现用，换过之后这里拿到的就是新的那个。
function SceneShell({ path }) {
  const Scene = SCENES[path]
  return <Scene />
}

// 舞台上下文：场景可据此让次要浮层淡出（对话/仪式态）。
const StageCtx = createContext({ hudDimmed: false, setHudDimmed: () => {} })
export const useStage = () => useContext(StageCtx)

const isEditable = (el) => !!el
  && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)

export default function Stage() {
  const rootRef = useRef(null)
  const [hudDimmed, setHudDimmed] = useState(false)
  const { pathname } = useLocation()
  const isAgentHome = pathname === '/'

  // 滚动锁：挂载即锁 html/body（杀橡皮筋与下拉刷新），卸载还原，不影响 /dao 等旧页面。
  useEffect(() => {
    document.documentElement.classList.add('stage-scroll-lock')
    document.body.classList.add('stage-scroll-lock')
    return () => {
      document.documentElement.classList.remove('stage-scroll-lock')
      document.body.classList.remove('stage-scroll-lock')
    }
  }, [])

  // 场景没能挂载时的重来一次：换一批新的 lazy 实例，并等这一次真的取回来，
  // 边界才放开场景——否则屏上又空一段，用户不知道自己按下去有没有用。
  const retryScene = useCallback(() => {
    SCENES = buildScenes()
    return Promise.all([reviveStyles(), loadScene(pathname)])
  }, [pathname])

  // 软键盘遮挡：visualViewport resize/scroll → 遮挡量写入 --kb-offset。
  // 舞台本体不缩放，只让贴底面板（对话框/抽屉）按此变量上移。
  // iOS 键盘收起偶发不派发复位事件：输入框 blur 后强制归零兜底。
  useEffect(() => {
    const root = rootRef.current
    const vv = window.visualViewport
    if (!root || !vv) return undefined
    let resetTimer = 0

    const update = () => {
      const covered = Math.max(
        0,
        Math.round(document.documentElement.clientHeight - vv.height - vv.offsetTop),
      )
      root.style.setProperty('--kb-offset', `${covered}px`)
      // APP 底部标签栏据此让位（键盘弹起时收起，输入框直接贴键盘）
      root.dataset.kb = covered > 80 ? 'open' : ''
    }
    const onFocusOut = (e) => {
      if (!isEditable(e.target)) return
      clearTimeout(resetTimer)
      resetTimer = setTimeout(() => {
        // 300ms 后焦点没有回到任何输入框，视为键盘已收起：强制归零
        if (!isEditable(document.activeElement)) {
          root.style.setProperty('--kb-offset', '0px')
          root.dataset.kb = ''
        }
      }, 300)
    }
    const onFocusIn = (e) => {
      if (isEditable(e.target)) clearTimeout(resetTimer)
    }

    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    root.addEventListener('focusout', onFocusOut)
    root.addEventListener('focusin', onFocusIn)
    update()
    return () => {
      clearTimeout(resetTimer)
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      root.removeEventListener('focusout', onFocusOut)
      root.removeEventListener('focusin', onFocusIn)
    }
  }, [])

  return (
    <StageCtx.Provider value={{ hudDimmed, setHudDimmed }}>
      <div
        ref={rootRef}
        className={isAgentHome ? 'stage-root stage-root--agent' : 'stage-root'}
      >
        {/* APP 包：内容区底边让出标签栏（见 stage-nav.css 的 .st-tabbar） */}
        <div className={import.meta.env.VITE_LOCAL_MODE === '1' && import.meta.env.VITE_SITE_MODE !== '1' ? 'stage-phone stage-phone--tabbar' : 'stage-phone'}>
          <StageNav onWarm={warmScene} />
          <div className="stage-phone__body">
            {/* 出错与等待都只圈住场景本体：顶栏与手机壳照旧常驻，出事了还能从顶栏走去别处。
                场景到位前不铺任何 loading——一屏不滚动、转场要顺，宁可空一帧底色，
                也不要中央大转圈和闪一下的 HUD；等这一下的反馈交给顶栏的呼吸态。
                错误边界按 pathname 重挂：换一扇门就是干净的一次，新场景不会赖在旧的错误态上；
                等待层留在外面不重挂，目标还在路上时屏上仍是上一个场景，不会闪成空白。 */}
            <Suspense fallback={null}>
              <SceneBoundary key={pathname} onRetry={retryScene}>
                <Outlet />
              </SceneBoundary>
            </Suspense>
          </div>
        </div>
      </div>
    </StageCtx.Provider>
  )
}

// 舞台路由：大殿(/) / 卦历(/dossier) / 图鉴(/codex) / 黄历(/almanac) / 账号(/account)。
// Root.jsx 只需 {stageRoutes()} 一行接入。
export function stageRoutes() {
  return (
    <Route path="/" element={<Stage />}>
      <Route index element={<AgentHome />} />
      <Route path="dossier" element={<SceneShell path="/dossier" />} />
      <Route path="codex" element={<SceneShell path="/codex" />} />
      <Route path="almanac" element={<SceneShell path="/almanac" />} />
      <Route path="account" element={<SceneShell path="/account" />} />
      {/* 网站版：客户端应用（输入法、手机应用）把用户送到这里登录并确认，见 scenes/SiteAccount.jsx */}
      {import.meta.env.VITE_SITE_MODE === '1' && <Route path="account/authorize" element={<SceneShell path="/account" />} />}
    </Route>
  )
}
