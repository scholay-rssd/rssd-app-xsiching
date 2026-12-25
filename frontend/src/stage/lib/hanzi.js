// 全站简/繁开关。
//
// 站内文案一律以繁体书写（隶书那套字形在繁体上最完整），简体是「显示层」的
// 一次性折算：默认简体；开关切到简体时，遍历 DOM 文本节点做繁→简替换，并记住原文；
// 切回繁体时按原文还原。只做繁→简这一个方向，是因为反向转换有歧义
// （发=發/髮），一旦转坏就还原不回来了。
//
// 后端返回的内容本来就是简体，繁体模式下不动它——与开关之前的表现一致。
import { T2S_PACKED } from './t2s-table.js'

const T2S = new Map()
for (let i = 0; i < T2S_PACKED.length; i += 2) {
  T2S.set(T2S_PACKED[i], T2S_PACKED[i + 1])
}

const STORAGE_KEY = 'stage.hanzi'
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'CODE', 'PRE'])
// 网站版里字体在 /apps/<应用 id>/ 下（BASE_URL），其余构建是根路径
const SIMPLIFIED_FONT_CSS = `${import.meta.env.BASE_URL || '/'}fonts/alimama-daoliti.css`

// 文本节点 → { from: 转换前原文, to: 我们写进去的值 }。
// 记 to 是为了分辨「这节点还是我们写的那个值」还是「React 又重写过了」，
// 后者的话原文就作废，得拿当前值重新当原文。
const marks = new WeakMap()
const listeners = new Set()

let mode = 's'
let observer = null
let queued = null

// 简体那套隶书（阿里妈妈刀隶体）不进首屏：谁真的切到简体，谁才付这份流量。
// 它原本是 2.5MB 单文件、一按「简」就整包下载；现已按字频切片投放
// （见 tools/fonts/split-alimama.py），实测切换一次约 440KB，且按需下载。
// 界面文字另有关键子集随这张表一起生效，所以按下去就有字形，不必等切片到齐。
function ensureSimplifiedFont() {
  // 微应用沙箱里 <link> 字体表取不到：交给 src/miniapp/fonts.js 按字读包内分片
  if (import.meta.env.VITE_MINIAPP === '1' && globalThis.miniApp) {
    window.dispatchEvent(new CustomEvent('xj:font-group', { detail: 'alimama-daoliti' }))
    return
  }
  if (document.querySelector(`link[href="${SIMPLIFIED_FONT_CSS}"]`)) return
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = SIMPLIFIED_FONT_CSS
  document.head.appendChild(link)
}

export function toSimplified(text) {
  let out = ''
  let touched = false
  for (const ch of text) {
    const mapped = T2S.get(ch)
    if (mapped) {
      out += mapped
      touched = true
    } else {
      out += ch
    }
  }
  return touched ? out : text
}

function shouldSkip(node) {
  const parent = node.parentElement
  if (!parent) return true
  if (SKIP_TAGS.has(parent.tagName)) return true
  return parent.closest('[data-hanzi-keep]') !== null
}

// 幂等：对已经转过的节点再跑一遍不会有第二次写入，
// 所以我们自己的改动被观察者回捞时会自然收敛，不需要「暂停观察」的标志位
// （那种标志位会连带吞掉同一批微任务里 React 的改动）。
function convertNode(node) {
  if (shouldSkip(node)) return
  const mark = marks.get(node)
  const current = node.nodeValue
  const source = mark && mark.to === current ? mark.from : current

  if (mode === 's') {
    const next = toSimplified(source)
    if (next === source) {
      if (mark) marks.delete(node)
      return
    }
    if (next !== current) node.nodeValue = next
    marks.set(node, { from: source, to: next })
    return
  }

  if (mark) {
    marks.delete(node)
    if (mark.to === current && current !== mark.from) node.nodeValue = mark.from
  }
}

function walk(root) {
  if (root.nodeType === Node.TEXT_NODE) {
    convertNode(root)
    return
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node) {
    convertNode(node)
    node = walker.nextNode()
  }
}

function flush() {
  const batch = queued
  queued = null
  if (!batch) return
  if (batch === 'all') {
    if (document.body) walk(document.body)
    return
  }
  batch.forEach((node) => {
    if (node.isConnected) walk(node)
  })
}

function schedule(nodes) {
  if (queued === 'all') return
  if (nodes === 'all') queued = 'all'
  else if (queued) nodes.forEach((n) => queued.add(n))
  else queued = new Set(nodes)
  if (queued && !schedule.armed) {
    schedule.armed = true
    // 用 setTimeout 而不是 requestAnimationFrame：后者在标签页不可见时会被
    // 暂停，队列会一直卡着不刷新，回到前台才补上一大批（后台预热的页面就
    // 全是没折算过的文字）。
    setTimeout(() => {
      schedule.armed = false
      flush()
    }, 0)
  }
}

function ensureObserver() {
  if (observer || typeof MutationObserver === 'undefined' || !document.body) return
  observer = new MutationObserver((records) => {
    const touched = []
    for (const record of records) {
      if (record.type === 'characterData') touched.push(record.target)
      else record.addedNodes.forEach((node) => touched.push(node))
    }
    if (touched.length) schedule(touched)
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true })
}

export function getHanziMode() {
  return mode
}

export function setHanziMode(next) {
  const value = next === 's' ? 's' : 't'
  if (value === mode) return
  mode = value
  try {
    localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    /* 隐私模式下写不进去，不影响本次会话 */
  }
  document.documentElement.dataset.hanzi = mode
  document.documentElement.lang = mode === 's' ? 'zh-Hans' : 'zh-Hant'
  if (mode === 's') ensureSimplifiedFont()
  schedule('all')
  listeners.forEach((fn) => fn(mode))
}

export function subscribeHanzi(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 在 main.jsx 里调一次：恢复上次选择并挂上观察者 */
export function initHanzi() {
  let saved = null
  try {
    saved = localStorage.getItem(STORAGE_KEY)
  } catch {
    saved = null
  }
  // 显式选过繁体才用繁；未选或选过简体 → 默认简体
  mode = saved === 't' ? 't' : 's'
  document.documentElement.dataset.hanzi = mode
  document.documentElement.lang = mode === 's' ? 'zh-Hans' : 'zh-Hant'
  ensureObserver()
  if (mode === 's') {
    ensureSimplifiedFont()
    schedule('all')
  }
}
