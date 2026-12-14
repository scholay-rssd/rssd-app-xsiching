// 沙箱里的站内图片。
//
// 微应用 iframe 的 CSP 是 img-src blob:——按 URL 取图一律被拦，包内图片只能
// sdk.assets.readBytes() 读出字节、做成 Blob URL 再显示。站内组件却到处写着
// <img src="/stage/…webp">、style={{ backgroundImage: "url('/stage/…')" }}，样式表里也有 url('/…')。
//
// 平台 SDK 会把 Element.prototype.setAttribute 等 DOM 方法包一层再锁死（不可写、不可重配），
// 所以不能在 DOM 边界改原型拦截。这里改成「渲染前就换好」，全程不碰任何内建对象：
//
//   · 启动时把包内图片全部读成 Blob URL（约 2MB，几十个文件，并发读）；
//   · JSX：微应用构建把 jsxImportSource 指到 src/miniapp/jsx-runtime.js，宿主元素的
//     src / srcSet / SVG <image href> 与行内样式里的 url('/…') 在交给 React 之前换成 Blob URL；
//   · 样式表：构建时已把 url('/…') 换成 var(--xa-N, none)（见 miniapp/vite-plugin.js），
//     这里把 --xa-N 设到 :root 上。
//
// 哪些路径算「包内文件」由打包脚本写进 asset-index.json 的 images 列表；不在表里的地址
// 原样放过（与网页版 404 的表现一致）。包内文件读失败时换成一张坏图，组件自己的 onError 照常兜底。

const MIME = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
}

// 构建时由 miniapp/vite-plugin.js 换成「CSS 变量 → 站内路径」的 JSON 串；
// 没换（比如单元测试里直接 import）时 JSON.parse 失败即跳过。
const CSS_ASSET_MAP = '__MINIAPP_CSS_ASSET_MAP__'

const READ_CONCURRENCY = 8
const URL_IN_CSS = /url\(\s*(['"]?)(\/(?!\/)[^'")\s]+)\1\s*\)/g

let known = new Set()
const urls = new Map() // 包内路径 → Blob URL
let broken = ''
let active = false

/** 站内绝对路径 → 包内路径（无前导斜杠、去掉 query/hash）；不是包内文件返回 null。 */
function packagePath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return null
  let path = value.split(/[?#]/)[0].slice(1)
  try {
    path = decodeURIComponent(path)
  } catch {
    return null
  }
  return known.has(path) ? path : null
}

/** 站内图片地址 → 能在沙箱里显示的地址；不是包内文件原样返回。 */
export function assetUrl(value) {
  const path = packagePath(value)
  if (!path) return value
  return urls.get(path) || broken
}

function rewriteCss(value) {
  if (!value.includes('url(')) return value
  return value.replace(URL_IN_CSS, (match, _quote, raw) => {
    const path = packagePath(raw)
    return path ? `url("${urls.get(path) || broken}")` : match
  })
}

function rewriteSrcSet(value) {
  let changed = false
  const parts = value.split(',').map((part) => {
    const [url, ...descriptor] = part.trim().split(/\s+/)
    const next = assetUrl(url)
    if (next === url) return part.trim()
    changed = true
    return [next, ...descriptor].join(' ')
  })
  return changed ? parts.join(', ') : value
}

function rewriteStyle(style) {
  let next = null
  for (const key of Object.keys(style)) {
    const value = style[key]
    if (typeof value !== 'string' || !value.includes('url(')) continue
    const rewritten = rewriteCss(value)
    if (rewritten === value) continue
    next ||= { ...style }
    next[key] = rewritten
  }
  return next || style
}

/**
 * JSX 宿主元素（type 是字符串）的 props：把站内图片地址换成 Blob URL。
 * 没有要换的就原样返回同一个对象，不白造新 props。
 */
export function rewriteHostProps(type, props) {
  if (!active || !props) return props
  let next = null
  const set = (key, value) => {
    if (value === props[key]) return
    next ||= { ...props }
    next[key] = value
  }
  if (type === 'img' || type === 'source') {
    if (typeof props.src === 'string') set('src', assetUrl(props.src))
    if (typeof props.srcSet === 'string') set('srcSet', rewriteSrcSet(props.srcSet))
  } else if (type === 'image') {
    if (typeof props.href === 'string') set('href', assetUrl(props.href))
    if (typeof props.xlinkHref === 'string') set('xlinkHref', assetUrl(props.xlinkHref))
  } else if (type === 'video' && typeof props.poster === 'string') {
    set('poster', assetUrl(props.poster))
  }
  if (props.style && typeof props.style === 'object') set('style', rewriteStyle(props.style))
  return next || props
}

async function readAll(sdk, paths) {
  const queue = [...paths]
  const failed = []
  const worker = async () => {
    while (queue.length) {
      const path = queue.shift()
      try {
        const bytes = await sdk.assets.readBytes(path)
        const ext = path.split('.').pop().toLowerCase()
        urls.set(path, URL.createObjectURL(new Blob([bytes], { type: MIME[ext] || 'application/octet-stream' })))
      } catch (error) {
        failed.push(path)
        console.warn('[miniapp] 读不到包内图片', path, error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, queue.length) }, worker))
  return failed
}

function applyStylesheetAssets() {
  let table
  try {
    table = JSON.parse(CSS_ASSET_MAP)
  } catch {
    return
  }
  const root = document.documentElement
  for (const [name, raw] of Object.entries(table)) {
    const path = packagePath(raw)
    if (path && urls.has(path)) root.style.setProperty(name, `url("${urls.get(path)}")`)
  }
}

/**
 * 入口在 sdk.ready 之后、首次渲染之前调用并等它完成。images：包内图片路径（无前导斜杠）。
 * 返回读失败的路径（只用于日志与预览检查，失败的图会显示成坏图）。
 */
export async function installAssetResolver(platformSdk, images) {
  known = new Set(images)
  broken = URL.createObjectURL(new Blob([new Uint8Array(0)], { type: 'image/webp' }))
  const failed = await readAll(platformSdk, known)
  applyStylesheetAssets()
  active = true
  return failed
}
