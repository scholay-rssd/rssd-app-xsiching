// 品牌名的唯一事实源是仓库根的 brand.json，由 vite.config.js 在编译期 define 成下面这些常量。
// 这里包一层再导出，组件 import 普通模块即可：裸全局在编辑器里报未定义，也没法一眼看出来源。
// 注意是编译期烘进产物的，改了 brand.json 必须重新 build，运行时改不动。
export const BRAND_NAME = __BRAND_NAME__
export const BRAND_TAGLINE = __BRAND_TAGLINE__
export const BRAND_DESCRIPTION = __BRAND_DESCRIPTION__
// C 端内容一律繁体著作态（简体由 hanzi.js 运行时转出），故内容位置用这两个
export const BRAND_NAME_TRADITIONAL = __BRAND_NAME_TRADITIONAL__
export const BRAND_NAV_LABEL = __BRAND_NAV_LABEL__
// 顶栏印章字（APP 包可在 brand.json 的 app.seal 单独指定）
export const BRAND_SEAL = __BRAND_SEAL__
