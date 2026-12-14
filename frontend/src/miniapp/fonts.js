// 沙箱里的中文字体。
//
// 网页版靠 @font-face + unicode-range 按字取用几百个字体分片，浏览器遇到哪个字就下哪片。
// 微应用里 @font-face 的 URL 加载一律不可用（连 Blob URL 也不行），只能读出字节交给
// new FontFace(family, bytes)。字节来源的 FontFace 一构造就整份解析，没有「用到再下」，
// 所以「用到哪个字、加载哪一片」这件事由这里自己做：
//
//   1. 启动即加载首屏关键子集（public/fonts/critical，六个小文件），界面常驻文字马上有字形；
//   2. 观察页面文字（首屏一次全量 + 之后的 DOM 变化），把新出现的字按各字体的
//      unicode-range 找到所在分片，只加载这些分片；
//   3. 刀隶体（简体显示用）与网页版一样，切到简体时才启用（hanzi.js 发 xj:font-group）。
//
// 分片清单（family / 文件 / unicode-range）由打包脚本从 public/fonts/*.css 解析后写进
// asset-index.json 的 fonts 段。

const MAX_PARALLEL = 4
const SCAN_DELAY_MS = 120
const DEFAULT_GROUPS = ['lxgw-wenkai', 'aoyagi-reisho']

let sdk = null
let groups = new Map() // 分组名 → { enabled, faces, starts, ends, owner }
const seen = new Set() // 已经处理过的码位
const queue = []
let active = 0
let pendingText = []
let scanTimer = null

/** "U+4E00-4E05,U+20,U+4??" → [[start, end], ...] */
export function parseUnicodeRange(text) {
  const out = []
  for (const token of String(text || '').split(',')) {
    const t = token.trim().replace(/^U\+/i, '')
    if (!t) continue
    if (t.includes('?')) {
      out.push([parseInt(t.replace(/\?/g, '0'), 16), parseInt(t.replace(/\?/g, 'F'), 16)])
    } else if (t.includes('-')) {
      const [a, b] = t.split('-')
      out.push([parseInt(a, 16), parseInt(b, 16)])
    } else {
      const v = parseInt(t, 16)
      out.push([v, v])
    }
  }
  return out.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && a <= b)
}

function buildGroup(faces) {
  const intervals = []
  faces.forEach((face, index) => {
    face.state = 'idle'
    for (const [a, b] of parseUnicodeRange(face.range)) intervals.push([a, b, index])
  })
  intervals.sort((x, y) => x[0] - y[0])
  return {
    enabled: false,
    faces,
    starts: intervals.map((x) => x[0]),
    ends: intervals.map((x) => x[1]),
    owner: intervals.map((x) => x[2]),
  }
}

/** 二分找到覆盖码位 cp 的分片下标；没有返回 -1。 */
function faceFor(group, cp) {
  let lo = 0
  let hi = group.starts.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (group.starts[mid] > cp) hi = mid - 1
    else if (group.ends[mid] < cp) lo = mid + 1
    else return group.owner[mid]
  }
  return -1
}

function pump() {
  while (active < MAX_PARALLEL && queue.length) {
    const face = queue.shift()
    active += 1
    sdk.assets
      .readBytes(face.file)
      .then((bytes) => new FontFace(face.family, bytes, {
        unicodeRange: face.range,
        weight: '400',
        style: 'normal',
        display: 'swap',
      }).load())
      .then((loaded) => {
        document.fonts.add(loaded)
        face.state = 'loaded'
      })
      .catch((error) => {
        face.state = 'failed'
        console.warn('[miniapp] 字体分片加载失败', face.file, error)
      })
      .finally(() => {
        active -= 1
        pump()
      })
  }
}

function request(face) {
  if (face.state !== 'idle') return
  face.state = 'queued'
  queue.push(face)
  pump()
}

function consider(cp) {
  for (const group of groups.values()) {
    if (!group.enabled) continue
    const index = faceFor(group, cp)
    if (index >= 0) request(group.faces[index])
  }
}

function scanText(text) {
  for (const ch of text) {
    const cp = ch.codePointAt(0)
    if (cp < 0x80 || seen.has(cp)) continue
    seen.add(cp)
    consider(cp)
  }
}

function flushScan() {
  scanTimer = null
  const texts = pendingText
  pendingText = []
  for (const text of texts) scanText(text)
}

function schedule(text) {
  if (!text) return
  pendingText.push(text)
  if (!scanTimer) scanTimer = setTimeout(flushScan, SCAN_DELAY_MS)
}

function rescanAll() {
  // 新启用一组字体时，已经见过的字也要在这一组里找一遍
  for (const cp of seen) consider(cp)
  schedule(document.body?.textContent || '')
}

export function enableFontGroup(name) {
  const group = groups.get(name)
  if (!group || group.enabled) return
  group.enabled = true
  rescanAll()
}

/** fonts：asset-index.json 的 fonts 段 { critical: [...], groups: { 名: [...] } }。 */
export function startFontLoader(platformSdk, fonts) {
  sdk = platformSdk
  for (const face of fonts?.critical || []) request({ ...face, state: 'idle' })
  groups = new Map(Object.entries(fonts?.groups || {}).map(([name, faces]) => [name, buildGroup(faces)]))
  for (const name of DEFAULT_GROUPS) {
    const group = groups.get(name)
    if (group) group.enabled = true
  }
  // 简体显示（默认）要刀隶体。hanzi.js 在首屏前就发过 xj:font-group 了，那时这里还没在听，
  // 所以按当前模式补一次。
  if (document.documentElement.dataset.hanzi === 's') {
    const group = groups.get('alimama-daoliti')
    if (group) group.enabled = true
  }

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') schedule(record.target.data)
      else record.addedNodes.forEach((node) => schedule(node.textContent))
    }
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true })
  window.addEventListener('xj:font-group', (event) => enableFontGroup(String(event.detail || '')))
  rescanAll()
}
