// 网站版：应用自己的图片和字体放在站点的 /apps/<应用 id>/ 下，不占站点根路径。
//
// 组件里到处写着 <img src="/stage/…webp">、style={{ backgroundImage: "url('/stage/…')" }}，
// 道长给的卡片封面也是 /dao-flat/… 这样的根路径。构建时给了路径前缀（Vite 的 base，
// 见 vite.config.js 的 VITE_BASE）的话，这些地址在交给 React 之前补上前缀；
// 样式表和入口页里的地址由构建处理。前缀是 "/" 时什么都不做。
//
// 只动应用自己的那几个目录，别的地址（文章链接、/api/、外部图片）原样放过。
// 测试里直接用 Node 引入本文件，那时没有 import.meta.env
const BASE = import.meta.env?.BASE_URL || '/'
const OWN = /^\/(?:stage|dao-flat|coins|fonts)\/|^\/(?:bg-landscape\.webp|favicon\.svg)(?:$|[?#])/
const URL_IN_CSS = /url\(\s*(['"]?)(\/(?!\/)[^'")\s]+)\1\s*\)/g

export const ASSET_BASE = BASE

/** 应用自己的静态文件地址 → 带前缀的地址；其余原样返回。 */
export function assetUrl(value, base = BASE) {
  if (base === '/' || typeof value !== 'string' || !OWN.test(value)) return value
  return base.replace(/\/$/, '') + value
}

function rewriteCss(value, base) {
  return value.replace(URL_IN_CSS, (match, quote, raw) => {
    const next = assetUrl(raw, base)
    return next === raw ? match : `url(${quote}${next}${quote})`
  })
}

function rewriteSrcSet(value, base) {
  return value.split(',').map((part) => {
    const [url, ...descriptor] = part.trim().split(/\s+/)
    return [assetUrl(url, base), ...descriptor].join(' ')
  }).join(', ')
}

/** JSX 宿主元素的 props：补上路径前缀。没有要改的就原样返回同一个对象。 */
export function rewriteHostProps(type, props, base = BASE) {
  if (base === '/' || !props) return props
  let next = null
  const set = (key, value) => {
    if (value === props[key]) return
    next ||= { ...props }
    next[key] = value
  }
  if (type === 'img' || type === 'source') {
    if (typeof props.src === 'string') set('src', assetUrl(props.src, base))
    if (typeof props.srcSet === 'string') set('srcSet', rewriteSrcSet(props.srcSet, base))
  } else if (type === 'image') {
    if (typeof props.href === 'string') set('href', assetUrl(props.href, base))
    if (typeof props.xlinkHref === 'string') set('xlinkHref', assetUrl(props.xlinkHref, base))
  } else if (type === 'video' && typeof props.poster === 'string') {
    set('poster', assetUrl(props.poster, base))
  }
  const style = props.style
  if (style && typeof style === 'object') {
    let styled = null
    for (const key of Object.keys(style)) {
      const value = style[key]
      if (typeof value !== 'string' || !value.includes('url(')) continue
      const rewritten = rewriteCss(value, base)
      if (rewritten === value) continue
      styled ||= { ...style }
      styled[key] = rewritten
    }
    if (styled) set('style', styled)
  }
  return next || props
}
