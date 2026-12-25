// 构建时把首页画成 HTML（见 site/prerender.mjs），只在 Node 里运行，不进网页的包。
//
// 用的就是首页自己的组件，所以静态首屏和 React 挂上来之后的样子是同一份代码画出来的，
// 改了首页不必另改这里。
import { renderToStaticMarkup } from 'react-dom/server'
import { Routes, StaticRouter } from 'react-router-dom'
import { AuthProvider } from '../core/auth.jsx'
import { CultivationProvider } from '../core/cultivation.jsx'
import { settleHeroRise } from '../stage/lib/heroRise.js'
import { toSimplified } from '../stage/lib/hanzi.js'
import { stageRoutes } from '../stage/Stage.jsx'

/** 静态首屏也要给立绘留白：与 React 用同一个函数，接手时才不会跳 */
export const heroScript = `(function(){var d=document,h=d.querySelector('[data-shell-root] .agh-home-hero'),p=h&&h.querySelector('.agh-home-hero__portrait');if(!p||!d.documentElement.hasAttribute('data-shell'))return;var f=${settleHeroRise};f(h,p);p.addEventListener('load',function(){f(h,p)})})()`

export function renderHome() {
  const html = renderToStaticMarkup(
    <StaticRouter location="/">
      <AuthProvider>
        <CultivationProvider>
          <Routes>{stageRoutes()}</Routes>
        </CultivationProvider>
      </AuthProvider>
    </StaticRouter>,
  )
  // 站内文案以繁体书写，默认显示简体（stage/lib/hanzi.js）。只折算标签之间的文字，与运行时一致
  return html.replace(/>([^<]+)</g, (_, text) => `>${toSimplified(text)}<`)
}
