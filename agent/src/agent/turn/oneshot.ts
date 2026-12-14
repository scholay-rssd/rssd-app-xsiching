// 单次补全(one-shot)—— 无工具、无会话、无 journal,像裸调大模型。
// 项目侧功能(翻译 / 矩阵分析 / 公众号自动回复 / Prism 内联点评)经 backend 的
// POST /api/complete(非流式)与 /api/complete/stream(SSE)复用本模块,取代原「第三方账号 key」。
//
// 模型由调用方(backend modelcatalog 能力绑定解析)**显式指定**;缺省回落 active provider 的那个
// model(单数,无档位)。
// 统一走中性 client.messages.stream(turnLoop 同款)；非流式 = 缓冲该流，
// 不依赖具体厂商 wire 或 SDK。

import { modelClientFromProvider } from "../model/client.ts";
import type { ModelContentBlock, ModelRequest } from "../model/types.ts";
import { resolveModel as activeModel } from "../config/models.ts";

/** 一条 one-shot 消息。
 *
 * content 可以是纯文本，也可以是中性 content block 列表——识图要靠后者
 * （{type:"image", source:{type:"base64", media_type, data}}）。
 * OpenAI 兼容端点由 adapter 转成 image_url data URI。 */
export interface OneShotMessage {
  role: "user" | "assistant";
  content: string | ModelContentBlock[];
}

export interface OneShotOptions {
  /** 显式模型 id(backend 能力绑定解析);空则回落 active provider 的那个 model(单数,无档位)。 */
  model?: string;
  /** 只接受与当前 active provider 同名的值(兼容旧 backend);其它值被 model/client.ts 直接拒绝。空则用 active provider。 */
  providerName?: string | null;
  system?: string;
  /** 仅当 system 是稳定、无用户敏感数据的提示时开启 Qwen ephemeral prefix cache。 */
  cacheSystem?: boolean;
  messages: OneShotMessage[];
  maxTokens?: number;
  temperature?: number;
  /**
   * 思考预算。玄机阁大量调用是「分类/整理/拟一句话」，答案本就唯一，思考纯属浪费。
   * 历史实测（同一句「用四个字问候缘主」）：
   *   不传          2.30s / 170 out tokens / content=[thinking,text]
   *   disabled      0.77s /   4 out tokens / content=[text]
   *   enabled 1024  3.56s / 278 out tokens / content=[thinking,text]
   * 缺省不传（沿用上游默认），由调用方按步骤显式指定。
   */
  thinking?: { type: "disabled" } | { type: "enabled"; budget_tokens: number };
  /** 强制结构化输出：给一个工具并 tool_choice 逼它调，取代「让模型吐 JSON 再解析」。 */
  tool?: { name: string; description?: string; input_schema: Record<string, unknown> };
}

export interface OneShotUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  reasoning_tokens: number;
  image_input_tokens: number;
  video_input_tokens: number;
  model: string;
}

export interface OneShotResult {
  text: string;
  /** 传了 tool 时，这里是模型交回的结构化入参；没调用则为 null。 */
  structured?: unknown;
  usage: OneShotUsage;
  stop_reason: string | null;
}

function resolveModel(opts: OneShotOptions): string {
  const m = (opts.model && opts.model.trim()) || activeModel();
  if (!m) throw new Error("no active provider/model (awaiting PushConfig)");
  return m;
}

function normUsage(u: unknown, model: string): OneShotUsage {
  const x = (u ?? {}) as Record<string, number>;
  return {
    input_tokens: x.input_tokens ?? 0,
    output_tokens: x.output_tokens ?? 0,
    cache_read_tokens: x.cache_read_input_tokens ?? 0,
    cache_creation_tokens: x.cache_creation_input_tokens ?? 0,
    reasoning_tokens: x.reasoning_output_tokens ?? 0,
    image_input_tokens: x.image_input_tokens ?? 0,
    video_input_tokens: x.video_input_tokens ?? 0,
    model,
  };
}

function buildParams(opts: OneShotOptions, model: string): ModelRequest {
  const params: ModelRequest = {
    model,
    max_tokens: opts.maxTokens && opts.maxTokens > 0 ? opts.maxTokens : 2048,
    messages: opts.messages.map((m) => ({ role: m.role, content: m.content })),
  };
  if (opts.system) {
    params.system = opts.cacheSystem
      ? [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }]
      : opts.system;
  }
  if (typeof opts.temperature === "number") params.temperature = opts.temperature;
  if (opts.thinking) params.thinking = opts.thinking;
  if (opts.tool) {
    params.tools = [{
      name: opts.tool.name,
      description: opts.tool.description ?? "",
      input_schema: opts.tool.input_schema,
    }];
    // 逼它必须调这个工具 —— 等价于 PydanticAI 的 ToolOutput，比「请只输出 JSON」可靠得多
    params.tool_choice = { type: "tool", name: opts.tool.name };
  }
  if (process.env.EXECUTOR_DEBUG_PARAMS === "1") {
    // 只打形状，不打 messages 内容（可能含生辰等敏感信息）
    const { messages: _m, system: _s, ...shape } = params;
    console.log("[debug] outgoing params:", JSON.stringify(shape));
  }
  return params;
}

/** 流式单次补全:逐 text_delta 回调 onDelta,并返回全文 + usage(计费用)。 */
export async function oneShotStream(
  opts: OneShotOptions,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<OneShotResult> {
  const model = resolveModel(opts);
  const client = modelClientFromProvider(opts.providerName);
  const stream = client.messages.stream(
    buildParams(opts, model),
    signal ? { signal } : undefined,
  );
  let text = "";
  for await (const ev of stream) {
    if (ev.type === "content_block_delta") {
      const d = ev.delta as { type: string; text?: string };
      if (d.type === "text_delta" && d.text) {
        text += d.text;
        onDelta(d.text);
      }
    }
  }
  const final = await stream.finalMessage();
  // 结构化输出走 tool_use 块；思考块（如果上游给了）不进正文，也不算 text
  const toolBlock = (final.content ?? []).find(
    (b) => (b as { type?: string }).type === "tool_use",
  ) as { input?: unknown } | undefined;
  return {
    text,
    structured: toolBlock?.input ?? null,
    usage: normUsage(final.usage, model),
    stop_reason: final.stop_reason ?? null,
  };
}

/** 非流式单次补全 = 缓冲流式(兼容 OpenAI 出口适配器仅实现 stream)。 */
export async function oneShotComplete(
  opts: OneShotOptions,
  signal?: AbortSignal,
): Promise<OneShotResult> {
  return oneShotStream(opts, () => {}, signal);
}
