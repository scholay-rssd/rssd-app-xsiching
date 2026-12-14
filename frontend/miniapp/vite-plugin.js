// 微应用构建（VITE_MINIAPP=1）专用的 Vite 插件。
//
// 微应用跑在论坛的沙箱 iframe 里，包内图片只能经 SDK 读成字节、再做成 Blob URL 显示；
// 样式表里的 url('/stage/…webp') 在那里一律取不到。所以构建时把样式表里指向站内
// 绝对路径的 url(...) 换成 CSS 变量：
//
//   background: url('/stage/codex/bg.webp') center/cover
//   → background: var(--xa-3, none) center/cover
//
// 并把「变量 → 包内路径」的对照表写进 app.js（替换占位串 __MINIAPP_CSS_ASSET_MAP__）。
// 运行时 src/miniapp/assets.js 读这张表，图片读到后把 --xa-3 设成 url("blob:…")。
// 变量取不到值时回落 none：图还没到时那一层先空着，不会让整条 background 声明作废。
//
// 只改以 "/" 开头、不是 "//" 的地址；data: 与外链原样保留。

const URL_RE = /url\(\s*(['"]?)(\/(?!\/)[^'")\s]+)\1\s*\)/g
const PLACEHOLDER_RE = /(["'`])__MINIAPP_CSS_ASSET_MAP__\1/g

export function miniappCssAssets() {
  const ids = new Map() // 包内路径 → 变量序号
  const varFor = (path) => {
    if (!ids.has(path)) ids.set(path, ids.size + 1)
    return `--xa-${ids.get(path)}`
  }
  return {
    name: 'miniapp-css-assets',
    enforce: 'pre',
    apply: 'build',
    transform(code, id) {
      const file = id.split('?')[0]
      if (!file.endsWith('.css')) return null
      if (!URL_RE.test(code)) return null
      URL_RE.lastIndex = 0
      return {
        code: code.replace(URL_RE, (_m, _q, path) => `var(${varFor(path.split(/[?#]/)[0])}, none)`),
        map: null,
      }
    },
    generateBundle(_options, bundle) {
      const table = Object.fromEntries([...ids].map(([path, n]) => [`--xa-${n}`, path]))
      const literal = JSON.stringify(JSON.stringify(table))
      let replaced = 0
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        chunk.code = chunk.code.replace(PLACEHOLDER_RE, () => {
          replaced += 1
          return literal
        })
      }
      if (!replaced) this.error('miniapp-css-assets：产物里没找到 __MINIAPP_CSS_ASSET_MAP__ 占位，样式图片将无法显示')
    },
  }
}
