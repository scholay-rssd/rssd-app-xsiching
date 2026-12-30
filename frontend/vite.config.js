import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { miniappCssAssets } from './miniapp/vite-plugin.js'

// 微应用构建（linux.do 应用广场，见 miniapp/README.md）：在本地模式基础上，
// 打成平台要求的单个 IIFE app.js + app.css。本地模式的一切（Agent 在前端跑、
// /api/* 由本机应答）对它同样成立，所以 MINIAPP 蕴含 LOCAL。
const MINIAPP = process.env.VITE_MINIAPP === '1'
// 网站版（xsiching.com 的首页，见 src/site/modelBridge.js）：没有自己的后端，Agent 同样在浏览器里跑，
// 只是模型请求走本站的 /api/ai，不用访客自己填密钥。所以 SITE 也蕴含 LOCAL；
// 界面仍是网页的布局，不是手机 APP 的布局。
const SITE = !MINIAPP && process.env.VITE_SITE_MODE === '1'
const LOCAL = MINIAPP || SITE || process.env.VITE_LOCAL_MODE === '1'
const MINIAPP_JSX = '@xj-miniapp'
// 网站版挂到站点上时，应用的文件放在 /apps/<应用 id>/ 下（VITE_BASE=/apps/divination/）。
// 入口页仍由站点在 / 和应用占用的路径上给出，所以路由不带前缀，只有文件地址带。
// 不给 VITE_BASE 时是 /，本机开发和预览照旧。
const BASE = SITE ? process.env.VITE_BASE || '/' : '/'
if (!/^\/(?:[a-z0-9-]+\/)*$/.test(BASE)) throw new Error(`VITE_BASE 须以 / 开头和结尾：${BASE}`)
const SITE_JSX = '@xj-site'
const REBASED = BASE !== '/'
const rebase = (path) => (REBASED && path.startsWith('/') ? BASE + path.slice(1) : path)

// public/fonts/*.css 不经过 Vite，里面的字体地址是写死的根路径；带前缀构建时在产物里改掉。
const rebasePublicFontCss = () => {
  let out = ''
  return {
  name: 'site-rebase-public-font-css',
  apply: 'build',
  configResolved(config) {
    out = resolve(config.root, config.build.outDir)
  },
  closeBundle() {
    const dir = pathToFileURL(resolve(out, 'fonts') + '/')
    if (!existsSync(dir)) return
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.css')) continue
      const file = new URL(name, dir)
      const css = readFileSync(file, 'utf8')
      writeFileSync(file, css.replace(/url\((['"]?)\/fonts\//g, `url($1${BASE}fonts/`))
    }
  },
  }
}

// 品牌名的唯一事实源是仓库根的 brand.json（改名只改那一个文件）。用 import.meta.url 定位
// 而不是 process.cwd()，这样在容器里从任何目录跑 vite build 都读得到同一份。
const baseBrand = JSON.parse(readFileSync(new URL('../brand.json', import.meta.url), 'utf8'))
// APP 包（本地模式）用 brand.json 里的 app 段覆盖品牌；网页版照旧
const brand = LOCAL ? { ...baseBrand, ...(baseBrand.app || {}) } : baseBrand

// 字段缺失比整个文件缺失更危险：文件没了 vite 加载配置就 ENOENT 硬崩，一眼看见；
// 少一个字段却会静默产出「算师 · undefined」这种标题上线。所以在这里把必填项校死。
for (const key of ['name', 'tagline', 'description']) {
  if (typeof brand[key] !== 'string' || !brand[key].trim()) {
    throw new Error(`brand.json 缺少或为空的字段：${key}。它是全站品牌名的唯一事实源，不能留空。`)
  }
}

// index.html 里的占位。Vite 原生的 %VITE_X% 只从 env 取值，我们的源是 JSON 文件，
// 所以自己接一道 transformIndexHtml。
const htmlSlots = {
  BRAND_NAME: brand.name,
  BRAND_TAGLINE: brand.tagline,
  BRAND_DESCRIPTION: brand.description,
}

// 值要落进 HTML 属性里，转义掉引号与尖括号，免得品牌名含特殊字符时截断属性
const escapeHtml = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// —— 首屏关键字集 ——
// 中文字体按 unicode-range 切成几百片投放，浏览器渲染到哪片就整片拉（每片约 50KB）。
// 首页只用两百来个不同的字，却因为散落在 36 片里白拉 1.7MB。所以另做一份只含界面
// 常驻文字的单文件子集，排在字体栈最前面，并在这里内联声明 + 预载。
// 产物与清单由 tools/fonts/build-critical.sh 生成。
const criticalFontHtml = () => {
  const manifestPath = new URL('./public/fonts/critical/manifest.json', import.meta.url)
  if (!existsSync(manifestPath)) {
    // 不硬失败：缺了只是回到「全靠分片」的老样子，页面照常能看。
    // 但必须吵一声，否则首屏悄悄胖回 1.7MB 没人会发现。
    console.warn(
      '\n[字体] 缺 public/fonts/critical/manifest.json，首屏将退回分片加载（慢约 1.6MB）。' +
        '\n       跑 tools/fonts/build-critical.sh 生成。\n',
    )
    return ''
  }
  const { fonts } = JSON.parse(readFileSync(manifestPath, 'utf8'))
  // 预载必须带 crossorigin：字体是按 CORS 模式取的，preload 不带这个属性就匹配不上
  // 那次请求，浏览器会把同一个文件下载两遍。
  const preloads = fonts
    .filter((f) => f.preload)
    .map((f) => `<link rel="preload" as="font" type="font/woff2" href="${rebase(f.file)}" crossorigin />`)
    .join('\n    ')
  // font-display:swap 与分片表保持一致：先用系统字把文字画出来，字体到了再换。
  // 换成 block 会让这段时间内文字整段不可见，首屏反而显得更慢。
  //
  // unicode-range 必须写，且必须是产物**实际含有**的码位（构建脚本从 cmap 里取）。
  // 少了它，浏览器遇到某个字会依次下载栈里每一款 webfont、下完才知道没有：实测首页
  // 一个青柳没有的「缘」字，就让 91KB 的 Ext 白下了一整份。
  const faces = fonts
    .map(
      (f) =>
        `@font-face{font-family:"${f.family}";src:url("${rebase(f.file)}") format("woff2");` +
        `font-weight:400;font-style:normal;font-display:swap;unicode-range:${f.range}}`,
    )
    .join('')
  return `${preloads}\n    <style>${faces}</style>`
}

export default defineConfig({
  base: BASE,
  plugins: [
    // 微应用：JSX 走 src/miniapp/jsx-runtime.js（别名见下面 resolve），图片地址在交给
    // React 之前换成包内 Blob URL。平台锁死了 DOM 原型，没法在 setAttribute 那层拦。
    react(MINIAPP ? { jsxImportSource: MINIAPP_JSX } : REBASED ? { jsxImportSource: SITE_JSX } : {}),
    MINIAPP && miniappCssAssets(),
    REBASED && rebasePublicFontCss(),
    // 网站版：入口脚本要先跑起来才知道还需要 local/boot 那一份，提前写进入口页，省一个来回
    SITE && {
      name: 'site-preload-boot',
      transformIndexHtml: {
        order: 'post',
        handler(html, { bundle }) {
          if (!bundle) return html
          const chunkOf = (path) => {
            const chunk = Object.values(bundle).find((item) => item.moduleIds?.some((id) => id.endsWith(path)))
            if (!chunk) throw new Error(`找不到 ${path} 的产物，预加载写不进入口页`)
            return chunk
          }
          // 直接打开黄历：第一屏就要排盘引擎。引擎是一份引出下一份的，逐级去取在慢网上要多等几秒，
          // 所以这一页让它们和入口脚本一起取。别的页面不取，等首屏之后再说（local/agentLoader.js）
          const boot = chunkOf('/src/local/boot.jsx').fileName
          const almanac = new Set()
          const collect = (file, dynamic) => {
            const chunk = bundle[file]
            if (!chunk || chunk.isEntry || file === boot || almanac.has(file)) return
            almanac.add(file)
            chunk.imports.forEach((name) => collect(name, dynamic))
            if (dynamic) chunk.dynamicImports.forEach((name) => collect(name, dynamic))
          }
          collect(chunkOf('/src/stage/scenes/Almanac.jsx').fileName, false)
          collect(chunkOf('/src/local/agentRuntime.js').fileName, true)
          const files = JSON.stringify([...almanac].map((file) => BASE + file))
          return [
            { tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: BASE + boot }, injectTo: 'head' },
            {
              tag: 'script',
              children: `if(/^\\/almanac\\/?$/.test(location.pathname))${files}.forEach(function(u){var l=document.createElement('link');l.rel='modulepreload';l.crossOrigin='';l.fetchPriority='high';l.href=u;document.head.appendChild(l)})`,
              injectTo: 'head',
            },
          ]
        },
      },
    },
    {
      name: 'brand-html-slots',
      // 未知占位原样留下：真漏了一个能在产物里一眼看见，好过悄悄变成空串
      transformIndexHtml: (html) =>
        html
          .replace(/%(BRAND_[A-Z_]+)%/g, (raw, key) =>
            key in htmlSlots ? escapeHtml(htmlSlots[key]) : raw,
          )
          // 这一块是现成的 HTML 片段，不能走 escapeHtml
          .replace('%FONT_CRITICAL%', criticalFontHtml)
          // APP 包：禁双指缩放（原生 APP 不该被捏小捏大）；网页版保留系统缩放能力
          .replace(
            'width=device-width, initial-scale=1.0,',
            LOCAL && !SITE
              ? 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no,'
              : 'width=device-width, initial-scale=1.0,',
          ),
    },
  ],
  // 编译期常量，供 src/core/brand.js 包一层后给组件用；dev 与 build 走的是同一套替换
  define: {
    // 本地模式开关做成编译期常量：网页版构建里它恒为 ''，main.jsx 那一支连同
    // Agent / 引擎 / 术数表整块被摇树裁掉，不会出现在线上产物里。
    'import.meta.env.VITE_LOCAL_MODE': JSON.stringify(LOCAL ? '1' : ''),
    // 微应用开关同理：网页版与 APP 构建里恒为 ''，微应用的平台垫片整块裁掉。
    'import.meta.env.VITE_MINIAPP': JSON.stringify(MINIAPP ? '1' : ''),
    // 网站版开关：另两个构建里恒为 ''。
    'import.meta.env.VITE_SITE_MODE': JSON.stringify(SITE ? '1' : ''),
    // 公开分发的包里不许烘进本机调试用的模型密钥（网站版和微应用都是）
    ...(SITE
      ? {
          'import.meta.env.VITE_LOCAL_DEV_API_KEY': '""',
          'import.meta.env.VITE_LOCAL_DEV_BASE_URL': '""',
          'import.meta.env.VITE_LOCAL_DEV_MODEL': '""',
        }
      : {}),
    // 库模式（下面的 build.lib）不替换 process.env.*，React 会因此连开发版一起打进来、
    // 运行时还选中开发版。微应用构建显式钉成 production。
    ...(MINIAPP ? { 'process.env.NODE_ENV': JSON.stringify('production') } : {}),
    // 微应用包是公开分发的：.env.local 里给本机调试用的模型密钥一律不许烘进去
    ...(MINIAPP
      ? {
          'import.meta.env.VITE_LOCAL_DEV_API_KEY': '""',
          'import.meta.env.VITE_LOCAL_DEV_BASE_URL': '""',
          'import.meta.env.VITE_LOCAL_DEV_MODEL': '""',
        }
      : {}),
    __BRAND_NAME__: JSON.stringify(brand.name),
    __BRAND_TAGLINE__: JSON.stringify(brand.tagline),
    __BRAND_DESCRIPTION__: JSON.stringify(brand.description),
    // C 端内容是繁体著作态，另给繁体名与顶部字标；缺省回落简体名，不至于变 undefined
    __BRAND_NAME_TRADITIONAL__: JSON.stringify(brand.nameTraditional || brand.name),
    __BRAND_NAV_LABEL__: JSON.stringify(brand.navLabel || brand.nameTraditional || brand.name),
    // 顶栏印章那一个字：显式配了 seal 就用它，否则沿用字标倒数第二字（「數字算師」→「算」）
    __BRAND_SEAL__: JSON.stringify(brand.seal || (brand.navLabel || brand.nameTraditional || brand.name).slice(-2, -1)),
  },
  // 本地模式（APP 内自带 Agent）：Agent 是按 Bun/Node 写的，把它用到的 node:* 模块
  // 换成 src/local/shims 下的浏览器实现。网页版构建不设 VITE_LOCAL_MODE，不受影响。
  resolve: LOCAL
    ? {
        alias: Object.fromEntries([
          ...['fs', 'path', 'crypto', 'url', 'os'].map((mod) => [
            `node:${mod}`,
            fileURLToPath(new URL(`./src/local/shims/node-${mod}.js`, import.meta.url)),
          ]),
          ...(MINIAPP
            ? ['jsx-runtime', 'jsx-dev-runtime'].map((name) => [
                `${MINIAPP_JSX}/${name}`,
                fileURLToPath(new URL(`./src/miniapp/${name}.js`, import.meta.url)),
              ])
            : []),
          ...(REBASED
            ? ['jsx-runtime', 'jsx-dev-runtime'].map((name) => [
                `${SITE_JSX}/${name}`,
                fileURLToPath(new URL(`./src/site/${name}.js`, import.meta.url)),
              ])
            : []),
        ]),
      }
    : undefined,
  // 微应用：平台只收「五个基础文件」（manifest/index.html/app.js/app.css/strings.json）
  // 外加 manifest 里声明的资源。这里只产出单 IIFE 的 app.js 与 style.css，
  // 其余（index.html 片段、图片字体、manifest、ZIP）由 miniapp/package.mjs 组装。
  // public/ 不拷：包里只放实际用到的图片与字体，由打包脚本挑选。
  build: MINIAPP
    ? {
        outDir: 'dist-miniapp/web',
        emptyOutDir: true,
        copyPublicDir: false,
        cssCodeSplit: false,
        target: 'es2022',
        sourcemap: process.env.MINI_APP_DEBUG === '1' ? 'inline' : false,
        lib: {
          entry: fileURLToPath(new URL('./src/miniapp/entry.jsx', import.meta.url)),
          name: 'XishuMiniApp',
          formats: ['iife'],
          fileName: () => 'app.js',
        },
      }
    : undefined,
  // dev：把 /api 代理到本机 8000 端口。网站版只有 /api/ai/* 会真的发出去（其余由页面自己应答），
  // 用 VITE_SITE_API 指向 rssd 的本地假服务（scripts/rssd-site-services-mock.mjs）。
  // 本地模式会从仓库根引入 agent/、backend/skills/、docs/ 下的文件，dev 服务器要放行。
  server: {
    proxy: {
      '/api': process.env.VITE_SITE_API || 'http://localhost:8000',
      // 手机应用在电脑浏览器里调试登录：本站的登录页也由假服务给（它要加 --account-pages），
      // 这样登录页和它调的 /api/account 同源。应用自己不占 /account/authorize 这个地址。
      ...(LOCAL && !SITE && !MINIAPP && process.env.VITE_SITE_API ? { '/account/': process.env.VITE_SITE_API } : {}),
    },
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
  },
})
