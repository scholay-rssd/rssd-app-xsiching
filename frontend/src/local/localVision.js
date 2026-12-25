// 图观（看手相、看面相、看风水、识字）在本地模式下的应答。
//
// 网页后端里，这两条请求由 FastAPI 做平台管控后转给 Agent 的视觉观察
//（agent/src/agent/vision/observe.ts）。网站版、手机 APP 和微应用没有那层后端，
// 从前它们落到开发用的 Mock 上：不管传什么图，回来的都是同一句「画面清晰」，
// 道长再照着这句编的观察往下说。这里改为真的把图交给模型看——
// 走的是和对话同一个模型通道（网站版是本站的 /api/ai，APP 是缘主自己填的密钥）。
//
// 图片不落任何服务器：本机没有对象存储，看完就丢，所以也没有「已保存的照片」。
import { initLocalAgent, applyModelConfig, skillsRoot } from './agentLoader.js'
import { readModelConfig, hasUsableConfig } from './config.js'

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8' },
})

// Agent 的模块都要晚于它的浏览器垫片求值（见 agentRuntime.js），所以先等它
const observe = async () => {
  await initLocalAgent()
  return import('../../../agent/src/agent/vision/observe.ts')
}

/** 模型通道是否就绪。就绪才谈得上看图。 */
async function ready() {
  const cfg = readModelConfig()
  if (!hasUsableConfig(cfg)) return false
  await initLocalAgent()
  return applyModelConfig(cfg) === null
}

const DATA_HANDLING = {
  sent_to_external_model: true,
  raw_image_stored: false,
  image_retention_days: 0,
  analysis_stored: false,
}

export async function visionCapabilities() {
  const { buildVisionCapabilities, currentVisionProviderState, VISION_MAX_IMAGE_BYTES } = await observe()
  const enabled = await ready().catch(() => false)
  const caps = buildVisionCapabilities(enabled ? currentVisionProviderState() : { active: null })
  return json({
    ...caps,
    max_upload_bytes: VISION_MAX_IMAGE_BYTES,
    data_handling: { ...DATA_HANDLING, agent: caps.data_handling },
  })
}

function toBase64(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

// 观察模块按 HTTP 状态分类的失败 → 给缘主看的话（与网页后端 vision.py 的措辞一致）
const FAILURE = {
  413: '图片过大，请压缩到 6MB 以内后重试。',
  415: '文件内容不是受支持的 JPEG、PNG 或 WebP 图片。',
  422: '未收到可用的图片，请重新选择后上传。',
  503: '图片分析暂不可用，请稍后再试。',
}
const NO_RESULT = '图片分析没有生成可用结果，请重新上传或稍后再试。'

// 相册里取出的文件有时不带类型，按文件头认
function sniffMime(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp'
  return ''
}

/** form：页面提交的表单字段（purpose / consent / consent_version / file）。 */
export async function visionAnalyze(form, signal) {
  const { analyzeVision, VisionError, VISION_CONSENT_VERSION, VISION_MAX_IMAGE_BYTES } = await observe()
  const purpose = typeof form.purpose === 'string' ? form.purpose.trim() : ''
  if (!purpose || purpose.length > 32) return json({ detail: '图片用途无效，请重新选择后再试。' }, 422)
  if (form.consent !== 'true') {
    return json({ detail: '上传图片前，请先阅读并同意图片处理说明，其中包括使用第三方 AI 服务。' }, 422)
  }
  if (form.consent_version !== VISION_CONSENT_VERSION) {
    return json({ detail: '图片处理说明已更新，请重新阅读并勾选同意后继续。' }, 422)
  }
  const file = form.file
  if (!(file instanceof Blob) || !file.size) return json({ detail: '未收到图片，请重新选择后上传。' }, 422)
  if (file.size > VISION_MAX_IMAGE_BYTES) return json({ detail: FAILURE[413] }, 413)
  if (!(await ready())) return json({ detail: '视觉能力尚未配置，请稍后再试。' }, 503)

  const bytes = new Uint8Array(await file.arrayBuffer())
  const mime = sniffMime(bytes)
  if (!mime) return json({ detail: FAILURE[415] }, 415)
  try {
    const result = await analyzeVision({ purpose, imageBase64: toBase64(bytes), mime }, [await skillsRoot()], {}, signal)
    return json({ ...result, data_handling: { ...DATA_HANDLING, agent: result.data_handling } })
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error
    if (error instanceof VisionError) return json({ detail: FAILURE[error.status] || NO_RESULT }, FAILURE[error.status] ? error.status : 502)
    console.error('[local] 图观出错', error?.name || typeof error)
    return json({ detail: NO_RESULT }, 502)
  }
}
