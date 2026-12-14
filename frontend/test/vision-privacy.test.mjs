// 敏感图像入口的静态安全护栏。前端测试环境不编译 JSX，所以这里像其余
// contract tests 一样钉住生产调用点：显式同意、版本传递、鉴权取图与换图竞态。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

const api = source('core/api.js')
const home = source('stage/scenes/AgentHome.jsx')
const sheet = source('stage/scenes/home/VisionComposeSheet.jsx')
const account = source('stage/scenes/Account.jsx')
const devMock = source('dev/mockApi.js')
const compressImage = source('stage/lib/compressImage.js')

test('视觉 API 不替用户写死 consent，并把同意版本显式送到后端', () => {
  const analyze = api.match(/visionAnalyze:[\s\S]*?\n\s*\}\),/)?.[0] || ''
  assert.match(analyze, /\{\s*consent\s*=\s*false,\s*consentVersion\s*=\s*['"]['"]/)
  assert.match(analyze, /consent,\s*\n\s*consentVersion/)
  assert.doesNotMatch(analyze, /consent:\s*true/)

  assert.match(home, /const \[prepVisionConsented, setPrepVisionConsented\] = useState\(false\)/)
  assert.match(home, /<VisionConsentControl[\s\S]*?checked=\{prepVisionConsented\}/)
  assert.match(home, /consent:\s*prepVisionConsented[\s\S]*?consentVersion:\s*prepVisionCaps\.consent_version/)
  assert.match(sheet, /consent:\s*consented[\s\S]*?consentVersion:\s*capabilities\.consent_version/)
})

test('换图或清除会撤销本次授权，过期压缩任务不能覆盖当前图片', () => {
  assert.match(home, /const epoch = \+\+prepVisionSelectionEpochRef\.current/)
  assert.match(home, /prepVisionSelectionEpochRef\.current !== epoch/)
  assert.match(home, /setPrepVisionConsented\(false\)/)

  assert.match(sheet, /const epoch = \+\+fileSelectionEpochRef\.current/)
  assert.match(sheet, /fileSelectionEpochRef\.current !== epoch/)
  assert.match(sheet, /setConsented\(false\)/)
})

test('视觉上传使用 capability 的有效像素与 6MB 预算', () => {
  assert.match(sheet, /compressImageFile\(next,\s*\{[\s\S]*?maxPixels:\s*capabilities\?\.vision_max_pixels/)
  assert.match(sheet, /maxBytes:\s*capabilities\?\.max_upload_bytes/)
  assert.match(home, /compressImageFile\(next,\s*\{[\s\S]*?maxPixels:\s*prepVisionCaps\?\.vision_max_pixels/)
  assert.match(compressImage, /Math\.sqrt\(maxPixels \/ \(safeWidth \* safeHeight\)\)/)
  assert.match(compressImage, /candidate\.size <= maxBytes/)
  assert.doesNotMatch(compressImage, /maxEdge:\s*1280/)
})

test('服务端图片经 authenticated fetch 取 Blob，不再暴露对象存储直链', () => {
  assert.match(api, /downloadMedia[\s\S]*?sessionFetch\(BASE \+ path/)
  assert.match(api, /visionPhoto:\s*\(id\) => downloadMedia\(`\/api\/v2\/vision\/photos\/\$\{id\}\/content`\)/)
  assert.doesNotMatch(api, /visionPhotoUrl|\/photos\/\$\{id\}\/url/)
  assert.match(home, /api\.visionPhoto\(m\.photoId\)[\s\S]*?URL\.createObjectURL\(blob\)/)
  assert.match(account, /api\.visionPhoto\(photo\.id\)[\s\S]*?URL\.revokeObjectURL\(url\)/)
  assert.match(devMock, /vision\\\/photos\\\/\\d\+\\\/content/)
  assert.doesNotMatch(devMock, /vision\\\/photos\\\/\\d\+\\\/url/)
})
