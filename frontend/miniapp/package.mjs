#!/usr/bin/env node
// 把 `VITE_MINIAPP=1 vite build` 的产物组装成 linux.do 应用广场接受的 app.zip。
//
//   MINI_APP_ID=<应用页面分配的 ID> \
//   MINI_APP_VERSION=1.0.0 \
//   MINI_APP_API_ORIGIN=https://api.example.com \
//   npm run build:miniapp
//
// 产物：dist-miniapp/package/app.zip（只上传这一个文件）。
//
// 包里有什么：
//   · 五个基础文件：manifest.json、index.html（只有 <div id="root">）、app.js、app.css、strings.json
//   · asset-index.json：运行时用的图片清单与字体分片表（见 src/miniapp/assets.js、fonts.js）
//   · 图片：public/stage、public/coins 整目录（有按 id 拼路径的动态引用），以及 app.js / app.css
//     里字面出现过的其余 public 图片；没被引用的大图（dao-flat 里的大部分）不进包
//   · 字体：缺省只带首屏关键子集（约 0.4MB，界面常驻文字有字形，其余字回落系统字体）；
//     MINI_APP_FONTS=all 再带上三套字体的全部分片（约 19MB）
//
// linux.do 的上传上限是 4096 KiB（应用页面「选择 ZIP」旁写着）。原图约 4.3MB，单是图片就超了，
// 所以缺省把 WebP 重新压一遍（质量 70、长边不超过 1440px，压完反而更大的保留原图），
// 打完包再核一次 ZIP 大小，超了直接报错而不是传上去才发现。压图用 sharp，它不在
// package.json 里（免得网页版镜像也装这几十 MB 的原生库），打包前装一次：
//   npm i --no-save sharp
//
// 环境变量：
//   MINI_APP_ID            必填（正式包）。缺省时用占位 ID 并告警，只能用来看包能不能打出来。
//   MINI_APP_VERSION       x.y.z，缺省取 miniapp/manifest.json 的 version。
//   MINI_APP_API_ORIGIN    转发接口所在的 HTTPS origin（= 本站在 Center 登记的首页地址的 origin）。必填（正式包）。
//   MINI_APP_FONTS         critical（缺省）| all
//   MINI_APP_IMAGE_QUALITY WebP 重压的质量，缺省 70；0 = 不重压，用原图
//   MINI_APP_IMAGE_MAX     图片长边上限（像素），缺省 1440；0 = 不缩
//   MINI_APP_MAX_ZIP_KIB   ZIP 大小上限，缺省 4096；0 = 不检查
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { pack } from './vendor/discourse-mini-app-sdk/pack.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND = path.resolve(HERE, '..')
const PUBLIC = path.join(FRONTEND, 'public')
const WEB = path.join(FRONTEND, 'dist-miniapp', 'web')
const OUT = path.join(FRONTEND, 'dist-miniapp', 'package')
const IMAGE_EXT = /\.(webp|png|jpe?g|gif|svg|avif)$/i
const WHOLE_DIRS = ['stage', 'coins']
const FONT_GROUPS = ['lxgw-wenkai', 'aoyagi-reisho', 'alimama-daoliti']
const PLACEHOLDER_ID = '00000000-0000-7000-8000-000000000000'
const MAX_FILES = 1024
const MAX_FILE_BYTES = 32 * 1024 * 1024
const MAX_TOTAL_BYTES = 128 * 1024 * 1024

function intEnv(name, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) {
    console.error(`\n[miniapp] ✗ ${name} 须是非负整数：${raw}\n`)
    process.exit(1)
  }
  return value
}
const IMAGE_QUALITY = intEnv('MINI_APP_IMAGE_QUALITY', 70)
const IMAGE_MAX = intEnv('MINI_APP_IMAGE_MAX', 1440)
const MAX_ZIP_KIB = intEnv('MINI_APP_MAX_ZIP_KIB', 4096)

const warn = (msg) => console.warn(`\n[miniapp] ⚠ ${msg}\n`)
const fail = (msg) => {
  console.error(`\n[miniapp] ✗ ${msg}\n`)
  process.exit(1)
}

async function walk(dir) {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(full)))
    else out.push(full)
  }
  return out
}

async function loadSharp() {
  try {
    return (await import('sharp')).default
  } catch {
    fail('压图要用 sharp，但没装。先在 frontend 下运行 npm i --no-save sharp（不改 package.json），或设 MINI_APP_IMAGE_QUALITY=0 用原图。')
  }
}

/** WebP 重压：动图、压完更大的都保留原图。 */
async function shrinkImage(sharp, bytes, file) {
  if (!/\.webp$/i.test(file)) return bytes
  const meta = await sharp(bytes).metadata()
  if ((meta.pages || 1) > 1) return bytes
  let pipeline = sharp(bytes)
  if (IMAGE_MAX > 0 && Math.max(meta.width, meta.height) > IMAGE_MAX) {
    pipeline = pipeline.resize(meta.width >= meta.height ? { width: IMAGE_MAX } : { height: IMAGE_MAX })
  }
  const out = await pipeline.webp({ quality: IMAGE_QUALITY, alphaQuality: 90, effort: 6 }).toBuffer()
  return out.length < bytes.length ? out : bytes
}

const rel = (full) => path.relative(PUBLIC, full).split(path.sep).join('/')

/** "/fonts/x/y.woff2" → "fonts/x/y.woff2"，并确认文件存在 */
function publicPath(url) {
  const p = String(url).replace(/^\//, '')
  if (!existsSync(path.join(PUBLIC, p))) fail(`字体表引用的文件不存在：public/${p}`)
  return p
}

function parseFontCss(css) {
  const faces = []
  for (const block of css.match(/@font-face\s*{[^}]*}/g) || []) {
    const family = block.match(/font-family:\s*"([^"]+)"/)?.[1]
    const url = block.match(/url\("?([^")]+\.woff2)"?\)/)?.[1]
    const range = block.match(/unicode-range:\s*([^;}]+)/)?.[1]?.trim()
    if (!family || !url || !range) fail(`字体表里有一条 @font-face 解析不出来：${block.slice(0, 120)}…`)
    faces.push({ family, file: publicPath(url), range })
  }
  return faces
}

// ── 读构建产物 ────────────────────────────────────────────────────────────

const appJsPath = path.join(WEB, 'app.js')
if (!existsSync(appJsPath)) fail('没有 dist-miniapp/web/app.js。先跑 VITE_MINIAPP=1 vite build（npm run build:miniapp 会一起跑）。')
const cssName = ['app.css', 'style.css'].find((name) => existsSync(path.join(WEB, name)))
if (!cssName) fail('没有 dist-miniapp/web 下的样式文件（app.css / style.css）。')
const appJs = await readFile(appJsPath)
const appCss = await readFile(path.join(WEB, cssName))
const builtText = `${appJs.toString('utf8')}\n${appCss.toString('utf8')}`
if (builtText.includes('__MINIAPP_CSS_ASSET_MAP__')) fail('app.js 里样式图片表的占位没被替换，检查 miniapp/vite-plugin.js。')
// 包是公开分发的，不得含任何密钥。按常见模型密钥的样子兜底扫一遍（只报位置，不打印内容）。
const SECRET_LIKE = /\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/
const leak = builtText.match(SECRET_LIKE)
if (leak) fail(`构建产物里有疑似密钥（偏移 ${leak.index}）。检查 .env.local / 环境变量是否被烘进了包。`)

// ── 挑图片 ────────────────────────────────────────────────────────────────

const images = []
for (const full of await walk(PUBLIC)) {
  const p = rel(full)
  if (!IMAGE_EXT.test(p) || p.startsWith('fonts/')) continue
  const whole = WHOLE_DIRS.some((dir) => p.startsWith(`${dir}/`))
  if (whole || builtText.includes(`/${p}`)) images.push(p)
}
images.sort()

// ── 字体 ──────────────────────────────────────────────────────────────────

const fontMode = (process.env.MINI_APP_FONTS || 'critical').toLowerCase()
if (!['all', 'critical'].includes(fontMode)) fail(`MINI_APP_FONTS 只能是 all 或 critical，收到 ${fontMode}`)
const critical = JSON.parse(await readFile(path.join(PUBLIC, 'fonts/critical/manifest.json'), 'utf8'))
  .fonts.map((f) => ({ family: f.family, file: publicPath(f.file), range: f.range }))
const groups = {}
if (fontMode === 'all') {
  for (const name of FONT_GROUPS) {
    groups[name] = parseFontCss(await readFile(path.join(PUBLIC, 'fonts', `${name}.css`), 'utf8'))
  }
}
const fontFiles = [...new Set([...critical, ...Object.values(groups).flat()].map((f) => f.file))].sort()

// ── manifest ──────────────────────────────────────────────────────────────

const template = JSON.parse(await readFile(path.join(HERE, 'manifest.json'), 'utf8'))
let id = (process.env.MINI_APP_ID || '').trim()
if (!id) {
  warn('没设 MINI_APP_ID，用占位 ID 打包——这个包传不上去，只能用来检查能不能打出来。')
  id = PLACEHOLDER_ID
}
const version = (process.env.MINI_APP_VERSION || template.version).trim()
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) fail(`版本号须是 x.y.z 三段数字：${version}`)
let apiOrigin = (process.env.MINI_APP_API_ORIGIN || '').trim().replace(/\/+$/, '')
if (!apiOrigin) {
  warn('没设 MINI_APP_API_ORIGIN，转发端点用 https://api.example.com 占位——这个包对话会失败。')
  apiOrigin = 'https://api.example.com'
}
if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(apiOrigin)) fail(`MINI_APP_API_ORIGIN 须是 https://主机[:端口]（小写、不带路径）：${apiOrigin}`)

const assetIndex = { images, fonts: { critical, groups } }
const assetIndexBytes = Buffer.from(JSON.stringify(assetIndex))

const manifest = JSON.parse(
  JSON.stringify(template).replaceAll('${MINI_APP_API_ORIGIN}', apiOrigin),
)
manifest.id = id
manifest.version = version
manifest.assets = ['asset-index.json', ...images, ...fontFiles]

// ── 组装并打包 ────────────────────────────────────────────────────────────

const brand = JSON.parse(await readFile(path.resolve(FRONTEND, '..', 'brand.json'), 'utf8'))
const appBrand = { ...brand, ...brand.app }
const strings = {
  zh_CN: { name: appBrand.name, description: appBrand.description },
}

const files = {
  'index.html': '<div id="root"></div>\n',
  'app.js': appJs,
  'app.css': appCss,
  'strings.json': `${JSON.stringify(strings, null, 2)}\n`,
  'asset-index.json': assetIndexBytes,
}
const sharp = IMAGE_QUALITY > 0 ? await loadSharp() : null
let imageBefore = 0
let imageAfter = 0
for (const p of images) {
  const original = await readFile(path.join(PUBLIC, p))
  const bytes = sharp ? await shrinkImage(sharp, original, p) : original
  imageBefore += original.length
  imageAfter += bytes.length
  files[p] = bytes
}
for (const p of fontFiles) files[p] = await readFile(path.join(PUBLIC, p))

const count = Object.keys(files).length + 1 // + manifest.json
let total = 0
for (const [name, content] of Object.entries(files)) {
  const size = Buffer.byteLength(content)
  if (size > MAX_FILE_BYTES) fail(`${name} 有 ${size} 字节，超过单文件 32 MiB`)
  total += size
}
if (count > MAX_FILES) fail(`包内 ${count} 个文件，超过平台上限 ${MAX_FILES}`)
if (total > MAX_TOTAL_BYTES) fail(`解压后 ${total} 字节，超过平台上限 128 MiB`)

const result = await pack({ manifest, files, outputDirectory: OUT })
await writeFile(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
if (MAX_ZIP_KIB > 0 && result.size > MAX_ZIP_KIB * 1024) {
  fail(`app.zip 有 ${(result.size / 1024).toFixed(0)} KiB，超过上传上限 ${MAX_ZIP_KIB} KiB。`
    + '可以调低 MINI_APP_IMAGE_QUALITY / MINI_APP_IMAGE_MAX，或改回 MINI_APP_FONTS=critical。')
}

const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`
const sha = createHash('sha256').update(appJs).digest('hex').slice(0, 8)
console.log([
  '',
  `[miniapp] ✓ ${path.relative(FRONTEND, result.file)}  ${(result.size / 1024).toFixed(0)} KiB`
    + `${MAX_ZIP_KIB ? ` / 上限 ${MAX_ZIP_KIB} KiB` : ''}（解压 ${mb(total)}，${count} 个文件）`,
  `          应用 ${id}  版本 ${version}  app.js ${mb(appJs.length)} #${sha}`,
  `          图片 ${images.length} 张 ${mb(imageBefore)} → ${mb(imageAfter)}`
    + (sharp ? `（WebP 质量 ${IMAGE_QUALITY}，长边 ≤ ${IMAGE_MAX || '不限'}）` : '（原图）')
    + `；字体 ${fontFiles.length} 个文件（${fontMode}）`,
  `          转发端点 ${manifest.endpoints.chat.url}`,
  '',
].join('\n'))
