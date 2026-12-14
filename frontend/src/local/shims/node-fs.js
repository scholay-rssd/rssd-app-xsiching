// node:fs 的只读子集，背后是 vfs.js。只覆盖 Agent 实际用到的三个函数。
import { listVirtualDir, readVirtualFile } from './vfs.js'

const enoent = (path) => Object.assign(new Error(`ENOENT: no such file or directory, '${path}'`), { code: 'ENOENT' })

export function readFileSync(path) {
  const content = readVirtualFile(path)
  if (content === null) throw enoent(path)
  return content
}

export function readdirSync(path, options = {}) {
  const entries = listVirtualDir(path)
  if (!entries) throw enoent(path)
  if (!options.withFileTypes) return entries.map((e) => e.name)
  return entries.map((e) => ({
    name: e.name,
    isDirectory: () => e.isDirectory,
    isFile: () => !e.isDirectory,
  }))
}

export function statSync(path) {
  if (readVirtualFile(path) !== null) return { isDirectory: () => false, isFile: () => true }
  if (listVirtualDir(path)) return { isDirectory: () => true, isFile: () => false }
  throw enoent(path)
}

export function existsSync(path) {
  return readVirtualFile(path) !== null || listVirtualDir(path) !== null
}

export default { readFileSync, readdirSync, statSync, existsSync }
