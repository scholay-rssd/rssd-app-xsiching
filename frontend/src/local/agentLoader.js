// 道长 Agent（排盘引擎、术数表、Skill 口径、模型层）的加载器。
//
// 这一块压缩后仍有两百多 KB，而画出首页一个字都用不着它，所以单独切成一份：
// localApi.js 先接管 /api/*、界面先画出来，Agent 随后在后台取。真要用到它的请求
// （发问、排盘、黄历、看图）在这里等它到位，所以取得早晚只影响快慢，不影响对错。
//
// 导出的名字与 agentRuntime.js 一致。除本文件外不要静态引入 agentRuntime.js 和
// shims/vfs.js，否则整块又会回到首屏的包里（test/first-screen.test.mjs 守着这一条）。
let runtime = null
let pending = null

function load() {
  if (!pending) {
    pending = import('./agentRuntime.js')
      .then((module) => {
        runtime = module
        return module
      })
      .catch((error) => {
        // 失败不留底：下一次用到时从头再取
        pending = null
        throw error
      })
  }
  return pending
}

/** 加载并初始化 Agent。幂等。 */
export async function initLocalAgent() {
  return (await load()).initLocalAgent()
}

/** 须在 initLocalAgent() 之后调用。 */
export function applyModelConfig(cfg) {
  return runtime.applyModelConfig(cfg)
}

export async function runLocalTurn(input) {
  return (await load()).runLocalTurn(input)
}

export async function callEngine(path, body) {
  return (await load()).callEngine(path, body)
}

export function traceLabel(name, phase, ok) {
  return runtime?.traceLabel(name, phase, ok)
}

/** 看图用的 Skill 根目录。它和口径包在同一个文件里，跟着 Agent 一起到。 */
export async function skillsRoot() {
  return (await load()).SKILLS_ROOT
}
