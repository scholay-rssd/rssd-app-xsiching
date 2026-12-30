// 模型请求为什么失败——留给界面说人话用。
//
// Agent 的工具循环（agent/src/agent/turn/turnLoop.ts）把上游失败一律改写成
// 「回答服务暂时异常，请稍后再试」，状态码与错误码到不了界面：填错密钥、欠费、
// 额度用完，缘主看到的都是同一句。那段是服务器与 APP 共用的代码，不在这里改它；
// 改为在本地模式发出模型请求的那一层记下最近一次失败，回合失败时由 localApi 取来翻译。
//
// 两条路都经过这里：
//   · APP：直连模型厂商（localApi 里包一层 trackModelFetch）；
//   · 微应用：经平台通道到我们的转发端点（src/miniapp/modelBridge.js）。
// 成功的响应会清掉记录——适配器对 429/5xx 会重试，重试成功后不该再报旧错。

let last = null

/** 取走最近一次失败的 { status, code }，没有则 null。取一次即清。 */
export function takeModelFailure() {
  const failure = last
  last = null
  return failure
}

/** 连不上（请求没发出去或没有响应）。 */
export function noteTransportFailure() {
  last = { status: 0, code: 'transport' }
}

/**
 * 看一眼响应：失败就读出错误体记下错误码，再原样交还一个等价的 Response；成功则清掉记录。
 * 错误体很小（厂商与转发端点都只回一段 JSON），整段读出来不影响流式。
 */
export async function noteModelResponse(res) {
  if (res.status < 400) {
    last = null
    return res
  }
  const text = await res.text().catch(() => '')
  let code = null
  try {
    const parsed = JSON.parse(text)
    const nested = parsed && typeof parsed.error === 'object' ? parsed.error : {}
    code = parsed?.code ?? nested?.code ?? nested?.type ?? null
  } catch {
    // 非 JSON 错误体：只记状态码
  }
  last = { status: res.status, code: typeof code === 'string' ? code : null }
  return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers })
}

/** 包一层 fetch：发出的模型请求成败都记一笔。中止不算失败。 */
export function trackModelFetch(baseFetch) {
  return (input, init) => baseFetch(input, init).then(noteModelResponse, (error) => {
    if (error?.name !== 'AbortError') noteTransportFailure()
    throw error
  })
}

// 微应用：本站转发接口的错误码（RSSD Center 的站点 AI 服务，论坛用户走 /api/ai/platform/linuxdo/chat）。
// 和网站版是同一套错误码，说法不同：微应用里的人多半有自己的密钥，给得出「填自己的密钥」这条出路
// （本站没开放自带密钥时，填了会得到 ai_own_key_disabled）。
const OWN_KEY_HINT = '点右上角的钥匙，填上你自己的千问或 DeepSeek 密钥就能接着问'
const MINIAPP_TEXT = {
  ai_daily_limit: `今天的免费次数用完了。${OWN_KEY_HINT}，或者明天再来。`,
  ai_site_budget: `道观今天的额度用完了。${OWN_KEY_HINT}，或者晚些时候再来。`,
  ai_rate_limited: '问得太快了，歇一口气再问。',
  ai_busy: '现在问的人比较多，稍等片刻再问。',
  platform_auth_failed: 'linux.do 的授权没有通过，刷新一下页面再试。',
  platform_auth_unavailable: 'linux.do 的授权暂时验不了，稍后再试。',
  service_unavailable: '道观的转发服务还没开张，请稍后再来。',
  ai_own_key_disabled: '这里暂时不能用自己的密钥。点右上角的钥匙清除它，改用道观的每日次数。',
  ai_own_key_endpoint: '这个模型地址道观不支持。点右上角的钥匙换成阿里云百炼（compatible-mode）或 DeepSeek 的官方地址，或清除密钥改用道观的每日次数。',
  ai_invalid_own_key: '密钥格式不对，请点右上角的钥匙检查后重新填写。',
  ai_own_key_rejected: '你填的模型密钥被拒绝了。点右上角的钥匙检查一下，或清除它改用道观的每日次数。',
  ai_request_too_large: '这一问附带的内容太大了，换一张小一点的图，或者新开一卦再问。',
  ai_request_rejected: '这一问模型没有接。内容太长的话，新开一卦再问。',
  ai_upstream_unreachable: `道观的模型暂时连不上。可以稍后再试，或者${OWN_KEY_HINT}。`,
  ai_upstream_error: `道观的模型暂时开不了口。可以稍后再试，或者${OWN_KEY_HINT}。`,
  ai_upstream_rejected: `道观的模型暂时开不了口。可以稍后再试，或者${OWN_KEY_HINT}。`,
}

// 网站版：本站 /api/ai 的错误码（RSSD Center 的站点 AI 服务）
const SITE_TEXT = {
  ai_daily_limit: '今天的次数用完了，明天再来。',
  ai_sign_in_required: '这里要登录之后才能问。',
  ai_rate_limited: '问得太快了，歇一口气再问。',
  ai_busy: '现在问的人比较多，稍等片刻再问。',
  ai_site_budget: '道观今天的额度用完了，请晚些时候再来。',
  ai_request_too_large: '这一问附带的内容太大了，换一张小一点的图，或者新开一卦再问。',
  ai_session_required: '页面放得太久了，刷新一下再问。',
  ai_upstream_unreachable: '模型服务暂时连不上，请稍后再试。',
  service_unavailable: '道观的 AI 服务还没有开张，请稍后再来。',
}

// 手机应用：走的是同一个 /api/ai，只是凭登录令牌，没有「页面」可刷新
const APP_TEXT = {
  account_sign_in_required: '登录已经失效了。点右上角的头像重新登录，再接着问。',
  account_token_invalid: '登录已经失效了。点右上角的头像重新登录，再接着问。',
  ai_sign_in_required: '与道长对话要先登录。点右上角的头像登录。',
  ai_daily_limit: '今天的次数用完了，明天再来。也可以点右上角的头像，填上你自己的模型密钥接着问。',
}

// 厂商的错误码：阿里云百炼 compatible-mode 与 DeepSeek 都是 OpenAI 风格的 { error: { code | type } }
const BAD_KEY_CODES = new Set(['invalid_api_key', 'InvalidApiKey', 'authentication_error'])
const NO_BALANCE_CODES = new Set(['Arrearage', 'insufficient_quota', 'insufficient_balance'])
const NO_MODEL_CODES = new Set(['model_not_found', 'ModelNotFound', 'invalid_model'])

/**
 * 把失败记录翻译成对缘主说的话；认不出返回 null（由调用方给通用说法）。
 * miniapp：微应用里没填密钥是走道观代付，说法里要给「清除密钥」的出路。
 */
export function describeModelFailure(failure, { miniapp = false, site = false, app = false } = {}) {
  if (!failure) return null
  const { status, code } = failure
  if (app && code && APP_TEXT[code]) return APP_TEXT[code]
  if (site) {
    // 访客没有密钥可查，不能落到下面那些「检查你的密钥」的说法上
    if (code && SITE_TEXT[code]) return SITE_TEXT[code]
    if (code === 'transport' || status === 0) return '连不上道观的服务，请检查网络后再试。'
    return '道观的模型暂时开不了口，请稍后再试。'
  }
  if (miniapp && code && MINIAPP_TEXT[code]) return MINIAPP_TEXT[code]
  if (code === 'transport' || status === 0) {
    return miniapp ? '连不上道观的转发服务，请稍后再试。' : '连不上模型服务，请检查网络后再试。'
  }
  // 站点还没有放行这条路径时是一个不带错误码的 404，别说成「模型名不对」
  if (miniapp && status === 404 && !code) return '道观的转发服务还没开张，请稍后再试。'
  if (BAD_KEY_CODES.has(code) || status === 401 || status === 403) {
    return miniapp
      ? '你填的模型密钥被拒绝了。点右上角的钥匙检查一下，或清除它改用道观的每日次数。'
      : '模型服务拒绝了这把 API Key。请点右上角的头像，检查密钥是否正确、是否已开通该模型。'
  }
  if (NO_BALANCE_CODES.has(code) || status === 402) {
    return '模型账户欠费或余额不足，请到模型服务商的控制台充值后再试。'
  }
  if (NO_MODEL_CODES.has(code) || status === 404) {
    return (miniapp ? '模型名不对，或这把密钥没有开通该模型。请点右上角的钥匙检查模型名。' : '模型名不对，或这把密钥没有开通该模型。请点右上角的头像检查模型名。')
  }
  if (status === 429) return '模型服务说请求太频繁了，稍等片刻再问。'
  return null
}
