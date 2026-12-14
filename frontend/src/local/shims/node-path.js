// node:path 的 posix 子集（join / dirname / resolve / basename）。
const norm = (p) => {
  const abs = p.startsWith('/')
  const parts = []
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return (abs ? '/' : '') + parts.join('/')
}
export const join = (...xs) => norm(xs.filter(Boolean).join('/'))
export const resolve = (...xs) => {
  let out = ''
  for (const x of xs) out = String(x).startsWith('/') ? String(x) : `${out}/${x}`
  return norm(out.startsWith('/') ? out : `/${out}`)
}
export const dirname = (p) => {
  const n = norm(String(p))
  const i = n.lastIndexOf('/')
  return i <= 0 ? (n.startsWith('/') ? '/' : '.') : n.slice(0, i)
}
export const basename = (p) => String(p).split('/').filter(Boolean).at(-1) || ''
export const sep = '/'
export default { join, resolve, dirname, basename, sep }
