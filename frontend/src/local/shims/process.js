// 本地模式（APP 内直接跑 Agent）的运行时垫片。
//
// Agent 是按 Bun/Node 写的：模块顶层会读 process.env 里的调参开关，Skill 工具用
// Bun.file 读口径包。浏览器里两者都没有，所以必须**赶在任何 Agent 模块求值之前**
// 把它们垫上——本文件要作为本地模式入口的第一条 import。
import { readVirtualFile } from './vfs.js'

if (typeof globalThis.process === 'undefined') {
  globalThis.process = { env: {} }
} else if (!globalThis.process.env) {
  globalThis.process.env = {}
}
// skills/loader.ts 用 cwd 找 brand.json；vfs.js 把它挂在根目录
if (typeof globalThis.process.cwd !== 'function') globalThis.process.cwd = () => '/'

if (typeof globalThis.Bun === 'undefined') {
  globalThis.Bun = {
    file(path) {
      return {
        async text() {
          const content = readVirtualFile(String(path))
          if (content === null) throw new Error(`ENOENT: ${path}`)
          return content
        },
      }
    },
  }
}

// crypto.randomUUID 在较老的 WebView 上可能缺席；排盘产物要用它做幂等键。
if (globalThis.crypto && typeof globalThis.crypto.randomUUID !== 'function') {
  globalThis.crypto.randomUUID = () => {
    const b = globalThis.crypto.getRandomValues(new Uint8Array(16))
    b[6] = (b[6] & 0x0f) | 0x40
    b[8] = (b[8] & 0x3f) | 0x80
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  }
}
