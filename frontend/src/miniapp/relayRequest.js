// 微应用发给本站转发接口的请求体，和网站版 /api/ai/chat 的形状相同（RSSD Center 的站点 AI 服务）：
// OpenAI 兼容的对话请求体本身；用户自己填了密钥时，api_key 和 base_url 作为它的顶层字段。
//
//   · 没填密钥：道观代付。用哪个模型由 Center 决定，所以和网站版一样只带通用的字段过去，
//     千问专有的参数别的模型可能直接拒绝。
//   · 填了密钥：请求发往用户自己选的厂商，原样带上，再加 api_key 与 base_url。
//     base_url 必须和站长在 Center 登记的地址完全相同（末尾斜杠不计），否则被拒绝。
import { portableRequest } from '../site/modelBridge.js'

// 这两种 429 等多久都不会好，适配器却会把 429 当成临时故障重试；改成 403 让它直接停。
export const FINAL_LIMITS = new Set(['ai_daily_limit', 'ai_site_budget'])

/** payload：适配器的请求体；key、baseUrl：用户自己的密钥和厂商地址，没填则为空。 */
export function relayRequest(payload, key, baseUrl) {
  if (!key) return portableRequest(payload)
  return { ...payload, api_key: key, base_url: String(baseUrl || '').replace(/\/+$/, '') }
}
