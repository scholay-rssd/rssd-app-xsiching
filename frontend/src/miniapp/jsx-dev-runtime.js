// 开发模式（`VITE_MINIAPP=1 vite dev`）用的 JSX 运行时，作用同 jsx-runtime.js。
import { Fragment, jsxDEV as reactJsxDEV } from 'react/jsx-dev-runtime'
import { rewriteHostProps } from './assets.js'

export { Fragment }

export function jsxDEV(type, props, key, isStatic, source, self) {
  const next = typeof type === 'string' ? rewriteHostProps(type, props) : props
  return reactJsxDEV(type, next, key, isStatic, source, self)
}
