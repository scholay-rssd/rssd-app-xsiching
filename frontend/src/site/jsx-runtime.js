// 网站版构建的 JSX 运行时（vite.config.js 里 jsxImportSource 指到这里，只在给了路径前缀时启用）。
// 与 React 自带的一样，只多一步：宿主元素的图片地址先补上前缀，见 assets.js。
import { Fragment, jsx as reactJsx, jsxs as reactJsxs } from 'react/jsx-runtime'
import { rewriteHostProps } from './assets.js'

export { Fragment }

export function jsx(type, props, key) {
  return reactJsx(type, typeof type === 'string' ? rewriteHostProps(type, props) : props, key)
}

export function jsxs(type, props, key) {
  return reactJsxs(type, typeof type === 'string' ? rewriteHostProps(type, props) : props, key)
}
