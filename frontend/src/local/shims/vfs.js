// 口径包（backend/skills/*/SKILL.md）的只读虚拟文件系统。
//
// 服务器上它们被 COPY 到 /app/skills-root/guides/<name>/SKILL.md，skills/loader.ts 与
// Skill 工具都按这个路径读。这里在打包时把同一批文件内联进来，挂到**同一个路径**下，
// 于是 Agent 代码一行不用改。
import baseBrand from '../../../../brand.json'

const raw = import.meta.glob('../../../../backend/skills/*/SKILL.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

export const SKILLS_ROOT = '/app/skills-root'

const files = new Map()
for (const [path, content] of Object.entries(raw)) {
  const name = path.split('/').at(-2)
  files.set(`${SKILLS_ROOT}/guides/${name}/SKILL.md`, content)
}
// 品牌名的唯一事实源（道长自我介绍用），APP 包用其中 app 段覆盖。loader 按 cwd/brand.json 找，cwd 垫成 "/"。
files.set('/brand.json', JSON.stringify({ ...baseBrand, ...(baseBrand.app || {}) }))

const normalize = (p) => {
  const parts = []
  for (const seg of String(p).split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return `/${parts.join('/')}`
}

export function readVirtualFile(path) {
  return files.get(normalize(path)) ?? null
}

/** 某目录下的直接子项：{ name, isDirectory } */
export function listVirtualDir(path) {
  const dir = normalize(path).replace(/\/$/, '')
  const prefix = `${dir}/`
  const out = new Map()
  for (const file of files.keys()) {
    if (!file.startsWith(prefix)) continue
    const rest = file.slice(prefix.length)
    const [head, ...tail] = rest.split('/')
    out.set(head, tail.length > 0)
  }
  if (out.size === 0) return null
  return [...out].map(([name, isDirectory]) => ({ name, isDirectory }))
}

export function virtualSkillCount() {
  return files.size
}
