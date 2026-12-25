// 本地模式：在 APP 的 WebView 里直接跑道长 Agent（agent/src/agent/turn/turnLoop.ts）。
//
// 与服务器版是同一份代码，不是改写：工具循环、Skill 口径包、确定性排盘引擎、对盘守卫
// 全部原样运行；只是把 Node/Bun 依赖换成 shims/ 下的浏览器实现，把术数表在打包时内联，
// 把千问连接换成缘主自己填的那一组。
//
// 垫片必须先于任何 Agent 模块求值——所以它是本文件第一条 import，
// Agent 模块则一律在 initLocalAgent() 里动态 import（晚于术数表水合）。
import './shims/process.js'
import { SKILLS_ROOT, virtualSkillCount } from './shims/vfs.js'
import { initEngines } from '../../../agent/src/data.mjs'
import { isTrustedDeepSeekEndpoint } from './providerCompat.js'
import { DEFAULT_BASE_URL, DEFAULT_MODEL, effectiveApiKey } from './config.js'

// 看图（localVision.js）也要用这个目录，经 agentLoader.js 取
export { SKILLS_ROOT }

const dataFiles = import.meta.glob('../../../docs/knowledge-base/data/*.json', {
  import: 'default',
  eager: true,
})

let mods = null
let appliedRevision = 0

function hydrateEngines() {
  const assets = {}
  for (const [path, content] of Object.entries(dataFiles)) {
    assets[path.split('/').at(-1)] = content
  }
  return initEngines(assets)
}

// 微应用打成单个 IIFE：下面那几条动态 import 会被内联，Agent 模块在脚本加载时
// （紧跟在所有静态模块之后）就整体求值，等不到 initLocalAgent()。其中有模块在顶层
// 就读术数表，所以这一版在本模块求值时就先水合——术数表本来就内联在包里，同步可得。
// initEngines 可重复调用（同一份数据，见 agent/src/data.mjs），下面不必区分。
if (import.meta.env.VITE_MINIAPP === '1') hydrateEngines()

/** 水合术数表并加载 Agent 模块。幂等。 */
export async function initLocalAgent() {
  if (mods) return mods
  const hydrated = hydrateEngines()
  if (!hydrated) throw new Error('术数表水合失败：打包里没有 docs/knowledge-base/data/*.json')

  const [turnLoop, registry, providerStore, modelClient, artifactBoundary] = await Promise.all([
    import('../../../agent/src/agent/turn/turnLoop.ts'),
    import('../../../agent/src/agent/tools/registry.ts'),
    import('../../../agent/src/agent/config/providerStore.ts'),
    import('../../../agent/src/agent/model/client.ts'),
    import('../../../agent/src/agent/server/artifactBoundary.ts'),
  ])
  mods = { turnLoop, registry, providerStore, modelClient, artifactBoundary, hydrated, skills: virtualSkillCount() }
  return mods
}

/** 把缘主填的千问连接装成 Agent 的 active provider。返回配置问题（可展示），无问题返回 null。 */
export function applyModelConfig(cfg) {
  const { providerStore, modelClient } = mods
  const apiKey = effectiveApiKey(cfg)
  // 微应用代付：端点与模型以服务器为准（转发端点会强制后台配置的模型），这里给默认值占位
  const viaPlatform = !cfg.apiKey && Boolean(apiKey)
  const input = {
    presetId: 'qwen',
    name: 'qwen',
    apiKey,
    baseUrl: viaPlatform ? DEFAULT_BASE_URL : cfg.baseUrl,
    apiFormat: 'openai',
    authStrategy: 'auth_token',
    model: viaPlatform ? DEFAULT_MODEL : cfg.model,
    revision: cfg.revision,
  }
  // 服务器版只认阿里云百炼端点（providerStore 的可信端点闸，那道闸不动）。
  // 本地模式另外放行 DeepSeek 官方端点——密钥是缘主自己的、请求从他手机直连，
  // 不存在「把密钥转发到任意 Host」的风险；兼容差异由 providerCompat.js 处理。
  const problem = isTrustedDeepSeekEndpoint(cfg.baseUrl)
    ? (/^[a-z0-9][a-z0-9._-]{0,63}$/.test(cfg.model) ? (apiKey ? null : 'API Key 不能为空') : '模型名格式不对')
    : providerStore.qwenProviderProblem(input)
  if (problem) return problem
  if (cfg.revision !== appliedRevision || !providerStore.getActive()) {
    const created = providerStore.createProvider(input)
    if (!providerStore.activateProvider(created.id, cfg.revision)) {
      return '模型配置未能生效，请重新保存一次。'
    }
    modelClient.invalidateModelClient()
    appliedRevision = cfg.revision
  }
  return null
}

/**
 * 本地模式开放给道长的工具：全量能力表减去「必须有服务器数据库」的那几项——
 * 长期记忆档案（read_user_archive / remember_* / save_*）与经典检索 search_classics。
 * 排盘、仪式、Skill 口径、offer_choices 全部保留。
 */
export function localToolNames() {
  const { registry } = mods
  const serverOnly = new Set([...registry.MEMORY_TOOL_NAMES, 'search_classics'])
  return registry.toolNames().filter((name) => !serverOnly.has(name))
}

/**
 * 跑一轮。sink 与 server/http.ts 里那个同形：toolStart / toolEnd / frame / error。
 * 不在这里翻译成前端事件——那一层在 localApi.js，对应服务器上的 FastAPI agentic.py。
 */
export async function runLocalTurn({ sessionId, askId, messages, artifacts, sealedArtifacts, grants, sink, signal }) {
  const { turnLoop, artifactBoundary } = mods
  const withArtifacts = artifactBoundary.appendArtifactContext(messages, artifacts)
  const input = {
    sessionId,
    messages: withArtifacts,
    allowedTools: localToolNames(),
    disallowedTools: [],
    addDirs: [SKILLS_ROOT],
    allowBash: false,
    net: 'none',
    toolCtx: {
      addDirs: [SKILLS_ROOT],
      sessionId,
      userId: 'local',
      askId,
      backendUrl: null,
      backendToken: null,
      artifacts,
      sealedArtifacts,
      grants,
    },
  }
  await turnLoop.runTurn(input, { ...sink, requestPermission: async () => true }, signal)
}

/** 直接调确定性引擎（与服务器上 FastAPI 透传给 agent 的是同一个 executeEngine）。 */
export async function callEngine(path, body) {
  await initLocalAgent()
  const engine = await import('../../../agent/src/agent/server/engine.ts')
  return engine.executeEngine(path, body)
}

/** 工具定义上挂的等待层台词（registry.ts 的 ToolDef.say）。 */
export function traceLabel(name, phase, ok) {
  const say = mods?.registry.TOOLS_BY_NAME.get(name)?.say
  if (!say) return undefined
  if (phase === 'start') return say[0]
  return ok ? say[1] : `${say[0]}未成`
}
