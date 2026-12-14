// 微应用入口的第一条 import：必须赶在任何业务模块求值之前执行。
//
// 微应用打成单个 IIFE，所有模块在脚本加载时按 import 顺序一次求值完。
// 这里先把两件「求值期就可能被碰到」的东西垫好：
//   · Agent 用到的 process / Bun 垫片（与 APP 本地模式同一份）；
//   · 沙箱里原生 localStorage / sessionStorage 不可用，先装上空的内存版，
//     真正的存档等 sdk.ready 后由 entry.jsx 换上（见 storage.js）。
import '../local/shims/process.js'
import { installFallbackStorages } from './storage.js'

installFallbackStorages()
