// 玄机阁 agent executor —— HTTP 面（MVP）。
//
// 自 scholar/agent 移植并裁剪：保留 provider 运行时注入 + one-shot 补全（含 SSE 流式），
// 剥掉学术专用的渲染（pptx/mermaid/mathjax）、代码执行 MCP 与沙箱。
// 玄机阁的红线是「工具面刻意收敛、排盘只走确定性引擎」，那几条重路径本就用不上；
// 带工具的 turn loop 后来移植了进来，现在是 POST /api/turn/stream 的主路径。

import { authOK } from "../auth.ts";
import { hydratedCount } from "../../data.mjs";

// 镜像里口径包的落点（Dockerfile 把 backend/skills COPY 到这里的 guides/ 下）。
// 可用环境变量覆盖，方便本地不装容器直接跑源码。
const DEFAULT_SKILLS_DIR = process.env.XJ_SKILLS_DIR || "/app/skills-root";
import { log } from "../obs/log.ts";
import { invalidateModelClient } from "../model/client.ts";
import {
  listProviders,
  createProvider,
  updateProvider,
  activateProvider,
  deactivateProvider,
  getActive,
  hydrateFromBackend,
  qwenProviderProblem,
  wireModelName,
  acceptProviderConfigRevision,
  currentProviderRevision,
  normalizeProviderRevision,
} from "../config/providerStore.ts";
import {
  QWEN_POLICY,
  isValidModelName,
  resolveContextWindow,
  resolveInputBudget,
} from "../config/qwenPolicy.ts";
import { oneShotComplete, oneShotStream, type OneShotMessage } from "../turn/oneshot.ts";
import { runTurn } from "../turn/turnLoop.ts";
import {
  TOOLS_BY_NAME,
  toolNames,
  type AgentArtifact,
  type AgentGrant,
} from "../tools/registry.ts";
import type { ModelMessageParam } from "../model/types.ts";
import type { TurnInput } from "../turn/types.ts";
import {
  analyzeVision,
  getVisionCapabilities,
  VisionError,
  type VisionAnalyzeRequest,
} from "../vision/observe.ts";
import { appendArtifactContext, validateArtifactCollections } from "./artifactBoundary.ts";
import { validateAgentGrants } from "./grantBoundary.ts";
// 引擎侧是 .mjs（无类型声明），这里只取 hydratedCount 一个纯函数：
// 给 /health 报这进程的表是不是从库水合来的

const localISO = () => new Date().toISOString();

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function err(status: number, error: string, message: string): Response {
  return json({ error, message }, status);
}

/** Provider API 的任何响应都不得回吐上游明文密钥。 */
function safeProvider<T extends { apiKey: string }>(provider: T): T {
  return {
    ...provider,
    apiKey: provider.apiKey ? "***redacted***" : "",
  };
}

/**
 * 本轮的上下文软窗与输入软预算。**导出是为了能被直接断言。**
 *
 * 从前这两行的唯一守卫是一条 grep 型测试（读 http.ts 源码找字面串）——
 * 把调用换个行、改个格式它就红，而真把 contextWindow 在别处覆盖掉它反而看不见：
 * 对排版敏感、对行为不敏感，正好反了。抽成纯函数就能断言返回值。
 *
 * 两个值都只允许调用方**往小压**（见 qwenPolicy 的 resolve*），缺省即应用策略。
 */
export function turnBudgets(body: { contextWindow?: number; inputBudget?: number }): {
  contextWindow: number;
  inputBudget: number;
} {
  return {
    contextWindow: resolveContextWindow(body.contextWindow),
    inputBudget: resolveInputBudget(body.inputBudget),
  };
}

export async function handleAgentHTTP(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  // 健康检查不鉴权(与 fork 一致,供 docker healthcheck 用)
  if (path === "/health" && method === "GET") {
    // kbHydrated：这个进程手里那几份术数表是从库水合来的（应为 16）。
    // 同版核对没有了——库是唯一副本，没有第二份可比。
    return json({
      status: "ok",
      timestamp: localISO(),
      kbHydrated: hydratedCount(),
    });
  }

  if (!authOK(req)) {
    return err(401, "unauthorized", "invalid or missing bearer token");
  }

  // ── Agent-owned visual observation ────────────────────────────────
  // Backend owns auth/quota/consent. Observation prompts, Skill routing, structured
  // schemas and result validation live here so there is only one domain implementation.
  if (path === "/api/vision/capabilities" && method === "GET") {
    return json(getVisionCapabilities());
  }

  if (path === "/api/vision/analyze" && method === "POST") {
    const body = (await req.json().catch(() => null)) as VisionAnalyzeRequest | null;
    if (!body) return err(400, "bad_request", "valid JSON body required");
    try {
      return json(await analyzeVision(body, [DEFAULT_SKILLS_DIR], {}, req.signal));
    } catch (error) {
      if (error instanceof VisionError) {
        return err(error.status, error.code, error.message);
      }
      // Never log the request, prompt, image, model output, or exception message here.
      // Some upstream exceptions echo their request payload, including base64 image data.
      log.error("vision_observation_unhandled", {
        error_type: error instanceof Error ? error.name : typeof error,
      });
      return err(502, "vision_upstream_error", "visual observation failed");
    }
  }

  // ── 单次补全(one-shot,无工具/无会话/无 journal,像裸调大模型)──────────────
  // 项目侧功能(翻译 / 矩阵分析 / 公众号自动回复 / Prism 内联点评)复用,取代第三方账号 LLM key。
  // model 由 backend 能力绑定解析后显式下发;缺省回落 active provider 的那个模型(单数,无档位)。
  if ((path === "/api/complete" || path === "/api/complete/stream") && method === "POST") {
    const body = (await req.json().catch(() => null)) as {
      model?: string;
      providerId?: string | null;
      system?: string;
      messages?: OneShotMessage[];
      max_tokens?: number;
      temperature?: number;
      thinking?: { type: "disabled" } | { type: "enabled"; budget_tokens: number };
      tool?: { name: string; description?: string; input_schema: Record<string, unknown> };
    } | null;
    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      return err(400, "bad_request", "messages required");
    }
    if (body.providerId !== undefined && body.providerId !== null) {
      return err(422, "provider_override_rejected", "providerId overrides are not supported");
    }
    if (body.model !== undefined && !isValidModelName(body.model)) {
      return err(422, "invalid_model_name", "model must match ^[a-z0-9][a-z0-9._-]{0,63}$");
    }
    const opts = {
      model: body.model,
      providerName: body.providerId ?? null,
      system: body.system,
      messages: body.messages,
      maxTokens: body.max_tokens,
      temperature: body.temperature,
      thinking: body.thinking,
      tool: body.tool,
    };
    if (path === "/api/complete") {
      try {
        return json(await oneShotComplete(opts, req.signal));
      } catch (e) {
        return err(502, "upstream_error", String((e as Error)?.message ?? e));
      }
    }
    // /api/complete/stream —— SSE:{type:delta,text} 逐块 → {type:done,usage,stop_reason} 收尾 → {type:error} 失败
    const abort = new AbortController();
    const onRequestAbort = () => abort.abort();
    if (req.signal.aborted) abort.abort();
    else req.signal.addEventListener("abort", onRequestAbort, { once: true });
    let closed = false;
    const sse = new ReadableStream({
      async start(controller) {
        const enc = new TextEncoder();
        const send = (obj: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
          } catch {
            closed = true;
            abort.abort();
          }
        };
        try {
          const r = await oneShotStream(opts, (text) => send({ type: "delta", text }), abort.signal);
          send({ type: "done", usage: r.usage, stop_reason: r.stop_reason });
        } catch (e) {
          if (!abort.signal.aborted) {
            send({ type: "error", message: String((e as Error)?.message ?? e) });
          }
        } finally {
          req.signal.removeEventListener("abort", onRequestAbort);
          if (!closed) {
            closed = true;
            try { controller.close(); } catch { /* consumer already closed */ }
          }
        }
      },
      cancel() {
        closed = true;
        abort.abort();
        req.signal.removeEventListener("abort", onRequestAbort);
      },
    });
    return new Response(sse, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
  }

  // ── 带工具的一轮（SSE）──────────────────────────────────────────
  // 后端喂 history + 工具白名单 + 本轮 ask 上下文；executor 按轮无状态。
  // 帧：{type:delta,text} 正文增量 / {type:tool,name,phase} 工具进度 /
  //     {type:round_discarded} 撤回本轮在途正文（DSML 重打）/
  //     {type:notice,kind,message} 系统提示（如输出截断）/
  //     {type:done,usage,calls} 收尾（带本轮计费合计）/ {type:error,message}
  if (path === "/api/turn/stream" && method === "POST") {
    const body = (await req.json().catch(() => null)) as {
      // 声明成 ModelMessageParam[] 而不是 content:unknown。
      // 这是**一处**收窄断言（body 是外部 JSON，形状由下面的 Array.isArray + 业务面
      // 校验兜住），换掉的是从前那个 `as unknown as TurnInput` ——后者把整个
      // TurnInput 的类型检查一并关掉，连 toolCtx.artifacts 改名都没人吭声。
      // 把不安全的地方缩到一行，好过让它罩住十几个字段。
      messages?: ModelMessageParam[];
      system?: string;
      model?: string;
      allowedTools?: string[];
      sessionId?: string | null;
      /** Trusted authenticated user binding; never included in model-visible tool schemas. */
      userId?: string | number | null;
      /** Trusted durable logical-turn identity; ToolCtx only, never model-visible. */
      turnToken?: string | null;
      /** Trusted per-attempt lease identity; ToolCtx only, never model-visible. */
      claimToken?: string | null;
      askId?: string | null;
      backendUrl?: string | null;
      backendToken?: string | null;
      maxTokens?: number;
      thinking?: { type: string; budget_tokens?: number } | null;
      contextWindow?: number;
      inputBudget?: number;
      /** Existing opaque Agent artifacts replayed by the generic conversation store. */
      artifacts?: AgentArtifact[];
      /** Opaque artifacts available to tools for replay, but not disclosed to the model yet. */
      sealedArtifacts?: AgentArtifact[];
      /** Trusted generic data grants minted by backend from a matched pending action. */
      grants?: AgentGrant[];
      /** 让道长自己能列、能读的技能目录（口径包）。见 skills/loader.ts。 */
      addDirs?: string[];
    } | null;
    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      return err(400, "bad_request", "messages required");
    }
    if (body.model !== undefined && !isValidModelName(body.model)) {
      return err(422, "invalid_model_name", "model must match ^[a-z0-9][a-z0-9._-]{0,63}$");
    }
    const artifactCollections = validateArtifactCollections(body.artifacts, body.sealedArtifacts);
    if (!artifactCollections.ok) {
      return err(artifactCollections.status, artifactCollections.error, artifactCollections.message);
    }
    const replayedArtifacts = artifactCollections.artifacts;
    const sealedArtifacts = artifactCollections.sealedArtifacts;
    if (!getActive()) await hydrateFromBackend();
    const grantCollection = validateAgentGrants(body.grants, body.sessionId);
    if (!grantCollection.ok) {
      return err(grantCollection.status, grantCollection.error, grantCollection.message);
    }
    // 缘主关页面/断网时取消上游请求：不接这个信号，进行中的 LLM 流会一直烧到
    // 工具循环自然收口（最长 24 轮 / 5M token 闸），断连的缘主还占着上游并发。
    const abort = new AbortController();
    req.signal?.addEventListener("abort", () => abort.abort());
    const sse = new ReadableStream({
      async start(controller) {
        const enc = new TextEncoder();
        let closed = false;
        const send = (o: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
          } catch {
            closed = true; // 客户端已断开：停止入队，runTurn 由 abort 信号收尾
            abort.abort();
          }
        };
        // message_complete 不直接透帧：usage/calls 攒下来并进 done 帧，backend 只解析一次
        let turnUsage: unknown = null;
        let turnCalls: unknown = null;
        // 等待层那句话跟着**工具定义**走（registry.ts 的 ToolDef.say），这里只按
        // phase/ok 挑一句放进帧里。backend 那头纯透传、根本不认识工具名——这正是要的：
        // 它从前另存一张「工具名 → 说法」的登记表，漏登记就是缘主屏幕上一段空白，
        // 而漏登记不会报错。奇门与六壬这么漏过，cast_cezi 与 Skill 又差点。
        //
        // 没写 say 的工具不发 label，backend 据此不报（宁可少一行，也不能让它自己编——
        // 编的那一句就是第二份登记表）。
        const traceLabel = (name: string, phase: "start" | "end", ok: boolean): string | undefined => {
          const say = TOOLS_BY_NAME.get(name)?.say;
          if (!say) return undefined;
          if (phase === "start") return say[0];
          // **失败不许报「已完成」。** 排盘 500 了手记还写「四柱已定」，比不写更坏。
          return ok ? say[1] : `${say[0]}未成`;
        };
        const sink = {
          toolStart: (name: string) => send({
            type: "tool", name, phase: "start", label: traceLabel(name, "start", true),
          }),
          // 只有产出 artifact 的工具把控制面结果带出去：backend 做通用协议校验、
          // 持久化与 presentation 转发。领域解释和图形化都已经在 Agent 内完成。
          // 其余工具的结果不透——search_classics 动辄上千字，是内部细节。
          toolEnd: (name: string, _modelContent?: string, ok?: boolean, artifact?: AgentArtifact) => {
            send({
              type: "tool", name, phase: "end", ok: ok !== false,
              label: traceLabel(name, "end", ok !== false),
              ...(artifact ? { artifact } : {}),
            });
          },
          error: (message: string, code?: string) => send({ type: "error", message, code }),
          // turnLoop 内部什么都往 frame 里发（文本增量、工具结果、用量…）。
          // 透出去的只有缘主链路需要的；其余是内部细节，不该进缘主的对话框。
          frame: (f: Record<string, unknown>) => {
            if (f.type === "content_delta" && typeof f.text === "string") {
              send({ type: "delta", text: f.text });
            } else if (f.type === "status" && f.state === "thinking") {
              // 工具往返那几秒没有正文；透一个等待态出去，免得看着像卡死
              send({ type: "status", state: "thinking" });
            } else if (f.type === "choices") {
              send({ type: "choices", items: f.items });
            } else if (f.type === "ask") {
              // 模型请缘主完成仪式：透给 backend，由它发 ask 事件并挂起本轮
              send({
                type: "ask", kind: f.kind, prompt: f.prompt, method: f.method,
                ...(f.subject ? { subject: f.subject } : {}),
                ...(f.state ? { state: f.state } : {}),
                ...(f.client ? { client: f.client } : {}),
                ...(f.policy ? { policy: f.policy } : {}),
                ...(f.replayed ? { replayed: true } : {}),
              });
            } else if (f.type === "chart_verify") {
              // 红线②：Agent 对盘结果。backend 只落库 consistent，不解释 chart。
              send({
                type: "verify",
                consistent: f.consistent,
                status: f.status,
                coverage: f.coverage,
                conflicts: Array.isArray(f.conflicts) ? f.conflicts : [],
              });
            } else if (f.type === "round_discarded") {
              // DSML 熔断重打：让 backend 撤回已播出的残缺前缀，否则缘主会看到
              // 「残缺一段 + 完整重打一段」连着播（history 消毒早已生效，缺的是用户可见面）
              send({ type: "round_discarded" });
            } else if (f.type === "system_notification") {
              // 输出截断等系统提示：如实告诉缘主，而不是让内容悄悄少一截
              send({ type: "notice", kind: f.kind, level: f.level, message: f.message });
            } else if (f.type === "message_complete") {
              turnUsage = f.usage ?? null;
              turnCalls = f.calls ?? null;
            } else if (f.type === "error" && typeof f.message === "string") {
              // 失败轮的 usage/calls 也要透出:多轮工具循环在末轮失败时,前几轮的
              // 上游消耗是真实发生的,只发裸 error 会让 backend 整轮漏记(观测/核算)。
              send({
                type: "error", message: f.message, code: f.code,
                ...(f.usage ? { usage: f.usage, calls: f.calls } : {}),
              });
            }
          },
          // 玄机阁没有权限弹窗：能不能用某个工具在 buildTools 的白名单就定死了，
          // 走到这里的一律放行。留空实现是为了满足 turnLoop 的契约。
          requestPermission: async () => true,
        };
        try {
          const messages = appendArtifactContext(body.messages!, replayedArtifacts);
          const input = {
            sessionId: body.sessionId || "stateless",
            messages,
            modelOverride: body.model,
            // 从前 maxTokens/thinking 在这里被静默丢弃：backend 以为 4096 上限 + 关思考
            // 都生效了，实际每轮 64000 上限 + 上游默认开思考。契约字段必须接线。
            maxOutput: body.maxTokens && body.maxTokens > 0 ? body.maxTokens : undefined,
            thinking: normalizeThinking(body.thinking),
            // 反应式上下文压缩的启用开关：不接线它，长会话溢出直接报错且重试必挂。
            // backend 不再下发这两个数（它们是实现细节，不是运营决策），
            // 缺省一律用应用策略；仍收下显式值只为兼容滚动发布期间的旧 backend。
            ...turnBudgets(body),
            // Agent owns its capability surface.  Backend may still provide a deny-style
            // subset for emergency compatibility.  ?? 只替换 null/undefined：
            // 省略 = 全量注册表；显式 [] = 纯文本轮，不是全开。
            allowedTools: body.allowedTools ?? toolNames(),
            disallowedTools: [],
            // taskBudget / vision 不从这条 HTTP 接线（honestyGuard 那组字段已退休）。
            // 图片走 /api/vision；对话循环不读学术版 DOI 旗标。
            // 技能目录：不给就用镜像里那份。**默认值是有意的**——
            // backend 忘了发、或老版本 backend 不发这个字段时，道长仍然看得见
            // 有哪些术可选；否则选术菜单会静静消失，而那种消失没人看得出来。
            addDirs: body.addDirs?.length ? body.addDirs : [DEFAULT_SKILLS_DIR],
            appendSystemPrompt: body.system,
            allowBash: false,
            net: "none",
            // 工具执行时要用的上下文：受信用户/会话范围 + 排盘幂等键 + backend 地址 + 本轮冻结盘。
            // userId 只沿这条控制面通道进入 ToolCtx，不进入 messages 或工具 input schema。
            toolCtx: {
              addDirs: body.addDirs?.length ? body.addDirs : [DEFAULT_SKILLS_DIR],
              sessionId: body.sessionId ?? null,
              userId: body.userId ?? null,
              turnToken: body.turnToken ?? null,
              claimToken: body.claimToken ?? null,
              askId: body.askId ?? null,
              backendUrl: body.backendUrl ?? null,
              // **优先用自己 env 里的那一把。** backend 从前每一轮都把同一个
              // EXECUTOR_AUTH_TOKEN 塞进请求体递过来，而 agent 自己环境里本来就有
              // （auth.ts / providerStore.ts / data.mjs 都直接读 process.env）。
              // 那份递送不增加任何能力，只让一把等价于千问 API Key 的凭据
              // 多在每一轮对话体里走一遍。仍收 body 里的值，是为了滚动发布窗口里
              // 的旧 backend；两边都没有时才是 null。
              backendToken: process.env.EXECUTOR_AUTH_TOKEN || body.backendToken || null,
              // Sealed artifacts enforce idempotency before a ritual is completed. Keep them
              // on a separate capability channel: analysis tools may read only visible
              // artifacts, while ask_user may consult sealedArtifacts solely to avoid rerolls.
              artifacts: replayedArtifacts,
              sealedArtifacts,
              grants: grantCollection.grants,
            },
            // `satisfies` 而不是 `as unknown as`：后者把类型检查整个关掉，于是
            // toolCtx.artifacts 改个名、挪个层都不会有人吭声——而下游 turnLoop 的
            // chartsOf 拿到 undefined 就 `?? []`，对盘守卫**一声不吭地什么都不验**。
            // satisfies 保留检查、又不把字面量类型拓宽掉。
          } satisfies TurnInput;
          await runTurn(input, sink as never, abort.signal);
          send({ type: "done", usage: turnUsage, calls: turnCalls });
        } catch (e) {
          send({ type: "error", message: String((e as Error)?.message ?? e) });
        } finally {
          closed = true;
          try {
            controller.close();
          } catch {
            /* 客户端先断开时流已进入错误态，close 会抛，无需处理 */
          }
        }
      },
      cancel() {
        // ReadableStream 被消费方取消（客户端断开的另一条通知路径）
        abort.abort();
      },
    });
    return new Response(sse, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
  }

  if (path === "/api/providers" && method === "GET") {
    const { providers, activeId } = listProviders();
    // H5:绝不回吐明文 apiKey；backend 持有真源，无需从 Agent 读回。
    const safe = providers.map(safeProvider);
    return json({ providers: safe, activeId, revision: currentProviderRevision() });
  }

  if (path === "/api/providers" && method === "POST") {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err(400, "bad_request", "invalid json body");
    if (String(body.apiFormat ?? "openai") !== "openai") {
      return err(422, "unsupported_provider_protocol", "only OpenAI-compatible Qwen providers are supported");
    }
    const input = {
      presetId: String(body.presetId ?? "custom"),
      name: String(body.name ?? ""),
      apiKey: String(body.apiKey ?? ""),
      baseUrl: String(body.baseUrl ?? ""),
      apiFormat: "openai",
      authStrategy: String(body.authStrategy ?? "auth_token"),
      revision: normalizeProviderRevision(body.revision),
      model: wireModelName(body),
      // body.qwen（思考/缓存/并行工具/视觉像素那一组）**收下并忽略**：
      // 它们已按官方文档定死在 config/qwenPolicy.ts。旧 backend 还会推这个字段，
      // 为一个即将消失的字段回 422 只会让道长在滚动发布窗口里彻底开不了口。
      notes: body.notes ? String(body.notes) : undefined,
    };
    const problem = qwenProviderProblem(input);
    if (problem) return err(422, "invalid_qwen_provider", problem);
    if (!acceptProviderConfigRevision(input)) {
      return err(409, "stale_provider_revision", "a newer provider configuration is already applied");
    }
    const p = createProvider(input);
    invalidateModelClient();
    log.info("provider created", { provider_id: p.id, name: p.name, base_url: p.baseUrl });
    return json({ provider: safeProvider(p) });
  }

  const provMatch = path.match(/^\/api\/providers\/([^/]+)$/);
  if (provMatch && method === "PUT") {
    const id = decodeURIComponent(provMatch[1]);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err(400, "bad_request", "invalid json body");
    const current = listProviders().providers.find((provider) => provider.id === id);
    if (!current) return err(404, "not_found", "provider not found");
    const patch: Record<string, unknown> = {};
    if (body.name !== undefined) patch.name = String(body.name);
    if (body.apiKey !== undefined) patch.apiKey = String(body.apiKey);
    if (body.baseUrl !== undefined) patch.baseUrl = String(body.baseUrl);
    if (body.apiFormat !== undefined) {
      if (String(body.apiFormat) !== "openai") {
        return err(422, "unsupported_provider_protocol", "only OpenAI-compatible Qwen providers are supported");
      }
      patch.apiFormat = "openai";
    }
    if (body.authStrategy !== undefined) patch.authStrategy = String(body.authStrategy);
    if (body.revision !== undefined) patch.revision = normalizeProviderRevision(body.revision);
    if (body.model !== undefined || body.models !== undefined) {
      patch.model = wireModelName(body);
    }
    if (body.notes !== undefined) patch.notes = String(body.notes);
    const problem = qwenProviderProblem({ ...current, ...patch });
    if (problem) return err(422, "invalid_qwen_provider", problem);
    const revision = normalizeProviderRevision(body.revision ?? current.revision);
    const candidate = { ...current, ...patch, revision };
    if (!acceptProviderConfigRevision(candidate)) {
      return err(409, "stale_provider_revision", "a newer provider configuration is already applied");
    }
    patch.revision = revision;
    const p = updateProvider(id, patch);
    if (!p) return err(404, "not_found", "provider not found");
    invalidateModelClient();
    log.info("provider updated", { provider_id: p.id, name: p.name, base_url: p.baseUrl });
    return json({ provider: safeProvider(p) });
  }

  if (path === "/api/providers/deactivate" && method === "POST") {
    const body = (await req.json().catch(() => null)) as { revision?: unknown } | null;
    if (!deactivateProvider(body?.revision)) {
      return err(409, "stale_provider_revision", "a newer provider configuration is already applied");
    }
    invalidateModelClient();
    log.info("provider deactivated");
    return json({ ok: true });
  }

  const actMatch = path.match(/^\/api\/providers\/([^/]+)\/activate$/);
  if (actMatch && method === "POST") {
    const id = decodeURIComponent(actMatch[1]);
    const body = (await req.json().catch(() => null)) as { revision?: unknown } | null;
    const exists = listProviders().providers.some((provider) => provider.id === id);
    if (!exists) return err(404, "not_found", "provider not found");
    if (!activateProvider(id, body?.revision)) {
      return err(409, "stale_provider_revision", "a newer provider configuration is already applied");
    }
    invalidateModelClient();
    log.info("provider activated", { provider_id: id });
    return json({ ok: true });
  }

  // GET /api/models 已删。它当初存在的理由就是枚举四个 tier 档位，
  // 而档位退休之后它只会返回一条——那一条 GET /api/providers 里本来就有。
  // 全仓零消费方（backend 与前端都只用单数 model）。

  if (path.startsWith("/api/")) {
    return err(501, "not_implemented", "endpoint not implemented yet: " + method + " " + path);
  }

  return err(404, "not_found", "unknown route: " + method + " " + path);
}

// thinking 参数的形状校验：backend 下发 {type:"disabled"} 或 {type:"enabled",budget_tokens:N}。
// 形状不对宁可不传（沿用上游默认），也不能把坏参数捅给上游换来一个 400。
/**
 * 本轮思考档位。**不给就用应用策略，而不是"关"。**
 *
 * 这一条曾经反过来：没给就 undefined，一路传到 adapter 变成 enable_thinking:false。
 * 后台不再下发思考开关之后，那个缺省会把 qwen3.7-flash（thinking-native、
 * 官方默认开思考）整个关掉，而表现只是断法悄悄变浅——没人看得出来。
 * 显式的 {type:"disabled"} 仍然生效：分类、拟一句话这类"答案本就唯一"的调用点
 * 该关就关，那是调用点语义，不是配置。
 */
export function normalizeThinking(
  raw: { type: string; budget_tokens?: number } | null | undefined,
): { type: "disabled" } | { type: "enabled"; budget_tokens: number } {
  const fallback = QWEN_POLICY.thinkingEnabled
    ? { type: "enabled" as const, budget_tokens: QWEN_POLICY.thinkingBudgetTokens }
    : { type: "disabled" as const };
  if (!raw || typeof raw !== "object") return fallback;
  if (raw.type === "disabled") return { type: "disabled" };
  if (raw.type === "enabled") {
    const budget = typeof raw.budget_tokens === "number" && raw.budget_tokens > 0
      ? raw.budget_tokens
      : QWEN_POLICY.thinkingBudgetTokens;
    return { type: "enabled", budget_tokens: budget };
  }
  return fallback;
}


