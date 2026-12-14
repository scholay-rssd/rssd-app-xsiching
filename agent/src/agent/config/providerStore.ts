// 内存活跃 provider 配置(详细设计 §2.1 / §2.2)。
//
// backend 的 Qwen 配置经 /api/providers upsert+activate 写入，OpenAI-compatible
// Chat Completions 是唯一上游协议；**一个 provider 一个模型**，没有档位。
//
// **这里只装「连哪儿、用哪个模型、拿什么密钥」三样。** 思考、缓存、并行工具、视觉像素
// 那些运行参数从前也从这条线下发（ProviderConfig.qwen），现在按官方文档定死在
// config/qwenPolicy.ts —— 它们是实现细节，不是运营决策，配错了还全是静默的。
// 旧 backend 推来的 payload 里可能仍带 qwen 字段：**收下并忽略**，不报错。
// 滚动发布时新 agent 会先于新 backend 上线，为一个即将消失的字段拒绝整份配置，
// 换来的是道长在那个窗口里彻底开不了口。
//
// **真正的无持久化:配置只在进程内存里。**唯一真源是 backend 的 `settings` 表
// (key='harness'),密钥在那里是 AES-GCM 密文。
//
// 从前这里把整份配置(含**明文 apiKey**)写进 /home/bun/.executor/providers.json,
// 为的是 agent 单独重启时不至于没有 active provider。那个做法有两个毛病:
//   · 明文密钥落在容器可写层,不在任何卷、备份或清理的视野内;
//   · **文件会过期**。管理员在后台换了 key,agent 单独重启读回来的是旧的那把,
//     于是它拿着一把已作废的密钥一路重试,而后台显示配置是新的。
// 现在改成开机向 backend **拉**一次(GET /api/internal/provider-config,见 hydrateFromBackend()):
// 拉回来的一定是库里当前那份,拉不到就老实地没有 active provider——
// backend 起来时还会再推一次,窗口比读一个可能过期的文件更短、也更诚实。

import { log } from "../obs/log.ts";
import { isValidModelName } from "./qwenPolicy.ts";

export interface ProviderConfig {
  id: string;
  presetId: string;
  name: string;
  apiKey: string;
  baseUrl: string;
  apiFormat: string; // 运行时只接受 "openai"；保留字段用于滚动发布时拒绝旧配置。
  authStrategy: string; // "auth_token"
  /** Backend settings.harness 的单调版本；Agent 拒绝更旧的激活/停用命令。 */
  revision?: number;
  /** 这个 provider 用哪个千问模型。后台三格之一。 */
  model: string;
  notes?: string;
}

/**
 * 阿里云百炼 compatible-mode 端点。**对原始字符串套一条正则，不走 URL 解析器。**
 *
 * 从前两侧各自解析：TS 用 `new URL()`（WHATWG），backend 用 `urlsplit`。
 * 两个解析器的规范化行为不一样，于是同一个地址两边给出不同答案——而这类分叉的
 * 表现最难查：backend 放行、存进库、推给 agent，agent 拒绝，后台显示配置正常，
 * 缘主收到「道长暂时开不了口」。实测分歧至少三类：
 *
 *   · IDNA：`https://xn--a.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1`
 *     —— WHATWG 会对 xn-- 标签做 punycode 解码、失败即抛；urlsplit 完全不做 IDNA。
 *     backend=放行 / agent=拒绝，正是上面那条最难查的故障。
 *   · 空 userinfo：`https://@dashscope.aliyuncs.com/...` —— TS 判 `!username`（"" 通过），
 *     Python 判 `is None`（"" 不通过）。
 *   · 路径规范化：`/foo/../compatible-mode/v1`、`\compatible-mode\v1`、`/compatible-mode/./v1`
 *     —— WHATWG 会折叠成合法路径，urlsplit 原样保留。
 *
 * 一条正则套原始串，把整类分歧从根上消掉：两边比的是同一个字符串，没有解析器
 * 可以在中间做手脚。地址形状本来就是固定的，不需要解析器的灵活性。
 *
 * 与 backend `harness/config.py` 的 `_QWEN_ENDPOINT` 逐字一致，由
 * endpointTrust.fixtures.json 双向钉住。
 */
const QWEN_ENDPOINT =
  /^https:\/\/(?:(?:dashscope|dashscope-intl|dashscope-us)\.aliyuncs\.com|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:cn-beijing|ap-southeast-1|ap-northeast-1|eu-central-1|us-east-1)\.maas\.aliyuncs\.com)(?::443)?\/compatible-mode\/v1\/?$/;

/** 与 backend 相同的可信端点边界，防止旧控制面把密钥转发到任意 OpenAI Host。 */
export function isTrustedQwenEndpoint(value: unknown): boolean {
  return QWEN_ENDPOINT.test(String(value ?? "").trim().toLowerCase());
}

/**
 * 取 wire 上的模型名。**两种形状都收，push 与 pull 共用这一份。**
 *
 * 新形状是 `model: "qwen3.7-flash"`；旧形状是 `models: {main,haiku,sonnet,opus}`
 * ——Anthropic 时代四档模型的遗迹，切到单一千问之后四个槽位全填同一个字符串。
 *
 * 从前这个归一只装在 push 一条路上（server/http.ts 的 normalizeModel），
 * pull 那条直接把原始 payload 丢给 qwenProviderProblem，于是旧形状在 push 收得下、
 * 在 pull 收不下。而 pull 正是「agent 单独重启时自愈」那条路——旧 backend 最可能
 * 还在跑的恰恰就是那个场景，兼容做在了用不上的那一边。
 * routers/internal.py 的 docstring 还写着「Push / Pull 不维护两份协议」。
 */
export function wireModelName(raw: { model?: unknown; models?: unknown }): string {
  const direct = typeof raw.model === "string" ? raw.model.trim() : "";
  if (direct) return direct;
  const slots = (raw.models && typeof raw.models === "object" ? raw.models : {}) as Record<string, unknown>;
  return String(slots.main ?? "").trim();
}

/** 返回可公开给内部控制面的配置错误，不包含密钥或完整请求。 */
export function qwenProviderProblem(provider: Omit<ProviderConfig, "id"> | ProviderConfig): string | null {
  if (provider.apiFormat !== "openai") return "only the Qwen OpenAI-compatible protocol is supported";
  if (!provider.apiKey) return "Qwen apiKey is required";
  if (!isTrustedQwenEndpoint(provider.baseUrl)) {
    return "baseUrl must be an Alibaba Cloud HTTPS compatible-mode/v1 endpoint";
  }
  // 模型名是后台三项可配之一。这里只校验**形状**——填哪个千问模型由运营决定,
  // Agent 不再持有一份会过期的型号白名单(每出一版新 flash 就要改代码发版才能用)。
  // 填错型号的代价是上游一个明确的 404,它会原样回到后台;比一份悄悄拦住新模型的白名单诚实。
  // 但形状必须管:不校验就等于任意字符串都能落到上游请求的 model 字段。
  // 一条就够：isValidModelName 对 ""/"  "/undefined 一律 false，
  // 再单写一个空值分支是死代码——两条都在、只删一条，测试照样绿。
  if (!isValidModelName(provider.model)) {
    return String(provider.model ?? "").trim()
      ? "model name must match ^[a-z0-9][a-z0-9._-]{0,63}$"
      : "a Qwen model name is required";
  }
  return null;
}

let providers: ProviderConfig[] = [];
let activeId: string | null = null;
let seq = 0;
let appliedRevision = -1;
let revisionIntent: "provider" | "deactivate" | null = null;
let revisionFingerprint = "";

export function normalizeProviderRevision(value: unknown): number {
  const revision = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
}

export function currentProviderRevision(): number {
  return appliedRevision;
}

function providerFingerprint(provider: Omit<ProviderConfig, "id"> | ProviderConfig): string {
  return JSON.stringify({
    presetId: provider.presetId,
    name: provider.name,
    apiKey: provider.apiKey,
    baseUrl: provider.baseUrl,
    apiFormat: provider.apiFormat,
    authStrategy: provider.authStrategy,
    model: provider.model,
    notes: provider.notes ?? "",
  });
}

/** 同号也必须是同一配置；只为合法的 upsert→activate 两步允许重复 revision。 */
export function acceptProviderConfigRevision(
  provider: Omit<ProviderConfig, "id"> | ProviderConfig,
): boolean {
  const revision = normalizeProviderRevision(provider.revision);
  const fingerprint = providerFingerprint(provider);
  if (revision < appliedRevision) return false;
  if (revision === appliedRevision) {
    return revisionIntent === "provider" && revisionFingerprint === fingerprint;
  }
  appliedRevision = revision;
  revisionIntent = "provider";
  revisionFingerprint = fingerprint;
  return true;
}

/**
 * 开机向 backend 拉一次 provider 配置。替代从前那个明文落盘的 providers.json。
 *
 * 拉不到不抛、不重试到天荒地老:agent 的 /health 不依赖有没有 provider,
 * 而 backend 起来时本来就会再推一次。在这里硬等只会把 agent 卡在启动上,
 * 而 compose 里 backend 的 depends_on 又在等 agent healthy——刚好锁死。
 *
 * 已经有配置时直接返回:backend 可能在我们拉之前就已经推过来了,
 * 那份比拉回来的更新(它是 push 的那一刻的值)。
 */
// 补拉的去重与退避。
//
// 早退条件从 `providers.length > 0` 换成 `getActive()` 之后，「有条目、没 active、
// 又不是人为停用」这一态下，http.ts 里每个 /api/turn/stream 都会**同步阻塞**地
// 发一次带 10s 超时的 fetch。backend 宕机时，N 个并发会话就是 N 个并发外呼，
// 每个还多等 10 秒——旧写法拉到一次就再也不发了，不会这样。
// 所以补上两件事：在途请求共享同一个 Promise；失败后冷却一段时间再试。
let inFlightHydrate: Promise<boolean> | null = null;
let nextHydrateAt = 0;
const HYDRATE_COOLDOWN_MS = 5_000;

/** 测试用：清掉去重与冷却状态。 */
export function resetHydrateThrottle(): void {
  inFlightHydrate = null;
  nextHydrateAt = 0;
}

export function hydrateFromBackend(): Promise<boolean> {
  if (inFlightHydrate) return inFlightHydrate;
  if (Date.now() < nextHydrateAt) return Promise.resolve(false);
  const run = doHydrateFromBackend();
  inFlightHydrate = run;
  return run.finally(() => {
    inFlightHydrate = null;
  });
}

async function doHydrateFromBackend(): Promise<boolean> {
  // 早退条件看的是**有没有活跃 provider**，不是「有没有条目」。
  //
  // 从前写的是 `providers.length > 0`，于是紧急停用之后 http.ts 那句
  // `if (!getActive()) await hydrateFromBackend()` 恒为 no-op：条目还在数组里
  // （deactivateProvider 只把 activeId 置空、不清列表），补拉在第一行就返回了，
  // 连 BACKEND_INTERNAL_URL 都不读。恢复只能干等 backend 那个 60s reconcile。
  if (getActive()) return false;
  // 但**人为停用不许自愈**。紧急下线是管理员的明确意图，让它被一次惰性补拉
  // 悄悄撤销，比不能自愈危险得多。库里重新启用时 backend 会主动推一次。
  if (revisionIntent === "deactivate") return false;
  const base = process.env.BACKEND_INTERNAL_URL;
  const token = process.env.EXECUTOR_AUTH_TOKEN;
  if (!base) return false;
  try {
    const res = await fetch(`${base}/api/internal/provider-config`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      nextHydrateAt = Date.now() + HYDRATE_COOLDOWN_MS;
      return false;
    }
    const data = (await res.json()) as {
      providers?: Array<Omit<ProviderConfig, "id"> & { models?: unknown }>;
      activeName?: string | null;
    };
    if (!Array.isArray(data.providers) || data.providers.length === 0) {
      nextHydrateAt = Date.now() + HYDRATE_COOLDOWN_MS;
      return false;
    }
    let applied = false;
    for (const p of data.providers) {
      // 失败语义统一成 continue。从前这里一条 return false、一条 continue：
      // return 是循环中途 abort，而**已经建好的条目留在数组里**，随后 boot.ts
      // 还会打一句「provider_config 未拉到（这不是错误）」——日志说的和状态相反。
      // 先归一模型形状，再校验——否则旧 backend 推来的 models 形状在这条路上会被拒，
      // 而 push 那条收得下。同一份配置两条路两个结果，最难查的那种。
      const normalized = { ...p, model: wireModelName(p) };
      if (qwenProviderProblem(normalized)) continue;
      if (!acceptProviderConfigRevision(normalized)) continue;
      // **按名复用，不是无脑新建。** 这条路径可能在已有同名条目时再跑一次
      // （停用→重新启用、或那次即时 push 恰好失败），无脑 createProvider 会
      // 追加第二条同名 provider——正是 executor/client.py 注释里记录过的
      // 线上 prov_1/prov_2 并存问题，而 activeId 指向谁取决于谁后到。
      const existing = findByName(normalized.name);
      const target = existing
        ? replaceProvider(existing.id, normalized)
        : createProvider(normalized);
      if (!target) continue;
      // 按名激活而不是按 id:id 是本进程现拼的序号,backend 那头并不知道。
      //
      // **激活失败不算 applied。** 这个返回值从前被丢弃，于是「revision 推进了、
      // 指纹却对不上」会表现为 hydrate 返回 true、日志打「已拉取」，而 getActive()
      // 仍是 null —— 日志说的和状态相反，正是最难查的那一类。
      if (data.activeName && normalized.name === data.activeName) {
        if (!activateProvider(target.id)) {
          log.warn("provider 拉取后激活失败（revision/指纹不符）", { name: normalized.name });
          continue;
        }
      }
      applied = true;
    }
    if (!applied) nextHydrateAt = Date.now() + HYDRATE_COOLDOWN_MS;
    return applied;
  } catch {
    // 网络不通、backend 还没起、令牌不对——一律当作「这次没拉到」,
    // 交给 backend 启动时的那次 push 兜底。
    nextHydrateAt = Date.now() + HYDRATE_COOLDOWN_MS;
    return false;
  }
}

export function listProviders(): { providers: ProviderConfig[]; activeId: string | null } {
  return { providers, activeId };
}

export function getActive(): ProviderConfig | null {
  if (!activeId) return null;
  return providers.find((p) => p.id === activeId) ?? null;
}

export function findByName(name: string): ProviderConfig | null {
  return providers.find((p) => p.name === name) ?? null;
}

/**
 * 只挑 ProviderConfig 认识的字段。
 *
 * 拉取路径拿到的是 backend 原样的 JSON：旧 backend 那份里还带着 `qwen`
 * （思考/缓存/并行工具/视觉像素那一组）。`{...input}` 会把它一并复制进内存对象，
 * 于是「收下并忽略」在 push 路径上是真的、在 pull 路径上却只是半真——
 * 那个字段会一路活到 GET /api/providers 的回显里，看着像还在生效。
 * 运行时不读它，但一个「看起来还在、其实早没用」的字段本身就是这次要消掉的东西。
 */
function pickProviderFields(input: Omit<ProviderConfig, "id">): Omit<ProviderConfig, "id"> {
  return {
    presetId: input.presetId,
    name: input.name,
    apiKey: input.apiKey,
    baseUrl: input.baseUrl,
    apiFormat: input.apiFormat,
    authStrategy: input.authStrategy,
    revision: input.revision,
    model: input.model,
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
  };
}

export function createProvider(input: Omit<ProviderConfig, "id">): ProviderConfig {
  seq += 1;
  const p: ProviderConfig = {
    ...pickProviderFields(input),
    revision: input.revision === undefined
      ? Math.max(0, appliedRevision)
      : normalizeProviderRevision(input.revision),
    id: "prov_" + seq,
  };
  providers.push(p);
  return p;
}

/**
 * 用一份**完整**配置覆盖已有条目（拉取路径专用）。
 *
 * 不能用 updateProvider：它只写 patch 里出现过的字段，而 providerFingerprint 把
 * 缺席的 notes 归一成 ""。backend 的 provider_payload 从不带 notes，于是内存里那条
 * 若带着 notes，一次 pull 会让 acceptProviderConfigRevision 记下 fp(notes:"")、
 * updateProvider 却把老 notes 留着 —— 随后 activateProvider 的指纹比对必然对不上，
 * 静默返回 false。表现是 hydrate 返回 true、日志说「已拉取」，而 getActive() 是 null。
 * 「按名复用」这个改动必须配一次整体替换才成立。
 */
export function replaceProvider(id: string, next: Omit<ProviderConfig, "id">): ProviderConfig | null {
  const index = providers.findIndex((x) => x.id === id);
  if (index < 0) return null;
  const replaced: ProviderConfig = {
    ...pickProviderFields(next),
    revision: normalizeProviderRevision(next.revision),
    id,
  };
  providers[index] = replaced;
  return replaced;
}

export function updateProvider(id: string, patch: Partial<Omit<ProviderConfig, "id">>): ProviderConfig | null {
  const p = providers.find((x) => x.id === id);
  if (!p) return null;
  if (patch.name !== undefined) p.name = patch.name;
  if (patch.apiKey !== undefined) p.apiKey = patch.apiKey;
  if (patch.baseUrl !== undefined) p.baseUrl = patch.baseUrl;
  if (patch.apiFormat !== undefined) p.apiFormat = patch.apiFormat;
  if (patch.authStrategy !== undefined) p.authStrategy = patch.authStrategy;
  if (patch.revision !== undefined) p.revision = normalizeProviderRevision(patch.revision);
  if (patch.model !== undefined) p.model = patch.model;
  if (patch.notes !== undefined) p.notes = patch.notes;
  return p;
}

export function activateProvider(id: string, revision?: unknown): boolean {
  const provider = providers.find((x) => x.id === id);
  if (!provider) return false;
  const requested = normalizeProviderRevision(revision ?? provider.revision);
  if (requested !== normalizeProviderRevision(provider.revision)) return false;
  if (requested < appliedRevision) return false;
  const fingerprint = providerFingerprint(provider);
  if (requested === appliedRevision) {
    if (revisionIntent !== "provider" || revisionFingerprint !== fingerprint) return false;
  } else {
    appliedRevision = requested;
    revisionIntent = "provider";
    revisionFingerprint = fingerprint;
  }
  activeId = id;
  return true;
}

/** 紧急下线只撤销活跃路由，不回吐或落盘密钥；重新启用时由 backend 真源重推。 */
export function deactivateProvider(revision?: unknown): boolean {
  const requested = normalizeProviderRevision(revision ?? 0);
  if (requested < appliedRevision) return false;
  if (requested === appliedRevision && revisionIntent !== "deactivate") return false;
  appliedRevision = requested;
  revisionIntent = "deactivate";
  revisionFingerprint = "";
  activeId = null;
  return true;
}
