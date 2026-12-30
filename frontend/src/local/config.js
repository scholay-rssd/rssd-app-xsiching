// 本地模式的模型连接配置：缘主自己填的千问 Base URL / 模型名 / API Key。
//
// 只存在这台设备上（WebView 的 localStorage），不经过任何我方服务器——请求从手机直连
// 阿里云百炼。上架前应换成系统钥匙串（Capacitor Secure Storage），见交付说明。
const KEY = 'xj_local_model_config'

// 开发者本机测试用的预置值：写在 frontend/.env.local（已被 .gitignore 忽略，不会提交）。
// 只在本机还没保存过任何配置时生效；缘主在设置里保存过一次，就以保存的为准。
const DEV_BASE_URL = import.meta.env.VITE_LOCAL_DEV_BASE_URL || ''
const DEV_MODEL = import.meta.env.VITE_LOCAL_DEV_MODEL || ''
const DEV_API_KEY = import.meta.env.VITE_LOCAL_DEV_API_KEY || ''

export const DEFAULT_BASE_URL = DEV_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1'
export const DEFAULT_MODEL = DEV_MODEL || 'qwen3.7-flash'

// 微应用：用户可以不填密钥，由服务器用代付额度（若开放）。这时交给 Agent 的密钥位
// 填这个占位串，miniapp/modelBridge.js 认出它就不把密钥带给转发端点。
export const PLATFORM_KEY = 'miniapp-platform-quota'
const MINIAPP = import.meta.env.VITE_MINIAPP === '1'
// 网站版：模型由本站的 /api/ai 提供，访客不填密钥，也没有设置面板（见 site/modelBridge.js）。
// 交给 Agent 的仍是一组占位的连接参数，实际用哪个模型由服务器决定。
const SITE = import.meta.env.VITE_SITE_MODE === '1'
// 手机应用：登录本站的账号后，对话走本站的 /api/ai（道观的每日次数），不用填密钥；
// 也可以填自己的密钥直连模型服务。登录在 app/session.js，由 boot.jsx 用 setHouse 接进来。
const APP = !SITE && !MINIAPP
let house = { signedIn: () => false, modelFetch: null }

/** 手机应用启动时登记：是否已登录本站，以及带着登录令牌调本站 AI 的 fetch。 */
export function setHouse(next) {
  house = next
}
export const getHouse = () => house

export function readModelConfig() {
  if (SITE) return { baseUrl: DEFAULT_BASE_URL, model: DEFAULT_MODEL, apiKey: '', revision: 1 }
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (!raw || typeof raw !== 'object') {
      if (DEV_API_KEY) return { baseUrl: DEFAULT_BASE_URL, model: DEFAULT_MODEL, apiKey: DEV_API_KEY, revision: 1 }
      // 微应用没保存过配置 = 用道观代付。revision 从 1 起：Agent 的 providerStore 只接受
      // 单调递增的修订号，0 会被当成「已应用过」而拒绝激活；之后保存一次就是 2。
      // 手机应用同理：没填密钥 = 用登录后的每日次数
      return MINIAPP || APP ? { baseUrl: DEFAULT_BASE_URL, model: DEFAULT_MODEL, apiKey: '', revision: 1 } : null
    }
    return {
      baseUrl: String(raw.baseUrl || DEFAULT_BASE_URL),
      model: String(raw.model || DEFAULT_MODEL),
      apiKey: String(raw.apiKey || ''),
      revision: Number(raw.revision) || 1,
    }
  } catch {
    return null
  }
}

export function writeModelConfig({ baseUrl, model, apiKey }) {
  const prev = readModelConfig()
  const next = {
    baseUrl: String(baseUrl || DEFAULT_BASE_URL).trim(),
    model: String(model || DEFAULT_MODEL).trim(),
    apiKey: String(apiKey ?? prev?.apiKey ?? '').trim(),
    revision: (prev?.revision || 0) + 1,
  }
  localStorage.setItem(KEY, JSON.stringify(next))
  window.dispatchEvent(new CustomEvent('xj:local-model-config'))
  return next
}

export function clearModelConfig() {
  localStorage.removeItem(KEY)
  window.dispatchEvent(new CustomEvent('xj:local-model-config'))
}

export function hasUsableConfig(cfg = readModelConfig()) {
  // 微应用里不填密钥也能问（走代付额度；没有额度时由服务器说明，见 localApi 的报错翻译）
  if (MINIAPP || SITE) return Boolean(cfg && cfg.baseUrl && cfg.model)
  // 手机应用：填了自己的密钥，或者已经登录本站
  return Boolean(cfg && cfg.baseUrl && cfg.model && (cfg.apiKey || house.signedIn()))
}

/** 交给 Agent 的那把密钥：微应用里没填就用代付占位；手机应用里没填而已登录的，同样用占位。 */
export function effectiveApiKey(cfg) {
  const key = String(cfg?.apiKey || '')
  return key || (MINIAPP || SITE || house.signedIn() ? PLATFORM_KEY : '')
}

export function maskKey(key) {
  const k = String(key || '')
  if (k.length <= 8) return k ? '••••' : ''
  return `${k.slice(0, 3)}••••${k.slice(-4)}`
}
