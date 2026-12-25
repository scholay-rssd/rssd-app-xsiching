// 网站版构建的最后一步：把首页的静态画面写进入口页（npm run build:site 会跑）。
//
// 没有它，访客要等脚本全部下载、执行完才看得到第一个字；有了它，入口页和样式表一到
// 就有完整的首页，脚本随后接手。
//
// 入口页同时用在 /、/codex、/account 等路径上，画面只对「第一次打开首页」是对的，
// 所以由 head 里的一小段脚本决定要不要显示；不显示时和从前一样，等脚本来画。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const page = resolve(root, process.argv[2] || 'dist-site', 'index.html')

// 首页的组件在模块加载和首次渲染时会问一下这些浏览器对象；答「什么都没有」，
// 即一位第一次来的访客。放在引入产物之前。
const nothing = { getItem: () => null, setItem() {}, removeItem() {} }
const define = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
define('window', globalThis)
define('localStorage', nothing)
define('sessionStorage', nothing)
define('location', new URL('https://site.invalid/'))
define('document', { head: {}, documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
define('MutationObserver', class { observe() {} })
globalThis.addEventListener ??= () => {}

// 产物要放在 frontend/ 里面，它引入的 react 才找得到 node_modules
const out = mkdtempSync(join(root, 'node_modules', '.prerender-'))
let markup
let heroScript
try {
  await build({
    root,
    logLevel: 'warn',
    build: {
      ssr: fileURLToPath(new URL('../src/site/prerender.jsx', import.meta.url)),
      outDir: out,
      copyPublicDir: false,
      rollupOptions: { output: { entryFileNames: 'prerender.mjs' } },
    },
  })
  const prerendered = await import(pathToFileURL(join(out, 'prerender.mjs')).href)
  markup = prerendered.renderHome()
  heroScript = prerendered.heroScript
} finally {
  rmSync(out, { recursive: true, force: true })
}

const EMPTY_ROOT = '<div id="root" data-clarity-mask="true"></div>'
const html = readFileSync(page, 'utf8')
if (html.split(EMPTY_ROOT).length !== 2) throw new Error('入口页里没有空的 #root，静态首屏放不进去')
if (!markup.includes('agh-home-hero')) throw new Error('预渲染出来的不是首页')

// 有要接续的对话、带参数进来、选了繁体的，都不是这幅画面，不显示它
const head = `<style>html:not([data-shell]) [data-shell-root]{display:none}[data-shell-root]{display:contents}</style>
    <script>(function(){try{if(location.pathname==='/'&&!location.search&&!sessionStorage.getItem('st_hall_conv')&&localStorage.getItem('stage.hanzi')!=='t')document.documentElement.setAttribute('data-shell','')}catch(e){}})()</script>
  </head>`
writeFileSync(page, html
  .replace('</head>', () => head)
  .replace(EMPTY_ROOT, () => `<div id="root" data-clarity-mask="true"><div data-shell-root>${markup}</div></div>
    <script>${heroScript}</script>`))
console.log(`静态首屏已写入 ${page}（${Math.round(markup.length / 1024)} KB）`)
