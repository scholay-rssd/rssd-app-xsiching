// 微应用构建的 JSX 运行时（vite.config.js 里 jsxImportSource 指到这里）。
//
// 与 React 自带的完全一样，只多一步：宿主元素（'img'、'div'…）的 props 先过
// rewriteHostProps，把站内图片地址换成包内图片的 Blob URL。原因见 assets.js：
// 沙箱只放行 blob: 图片，而平台锁死了 DOM 原型，不能在 setAttribute 那一层拦。
import { Fragment, jsx as reactJsx, jsxs as reactJsxs } from 'react/jsx-runtime'
import { rewriteHostProps } from './assets.js'

export { Fragment }

export function jsx(type, props, key) {
  return reactJsx(type, typeof type === 'string' ? rewriteHostProps(type, props) : props, key)
}

export function jsxs(type, props, key) {
  return reactJsxs(type, typeof type === 'string' ? rewriteHostProps(type, props) : props, key)
}
