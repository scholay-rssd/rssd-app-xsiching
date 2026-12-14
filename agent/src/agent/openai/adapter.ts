// 阿里云 Qwen OpenAI-compatible Chat Completions 传输层。
//
// 实现 model/types.ts 的 messages.stream() 中性契约；网络出口
// 只有 OpenAI Chat，厂商类型不会渗回工具循环。
//
// 语义映射(有损点均显式):
//   · system 稳定块可带 cache_control:{type:"ephemeral"}，动态记忆放在其后；
//   · assistant 块数组 → {content: text 拼接, tool_calls:[{id,function:{name,arguments:JSON串}}]};
//     **thinking 块剥离**(OpenAI 无对应;跨轮回放带 signature 必 400)
//   · 并行 tool_result → 多条 role:tool 消息，每条在顶层携带对应 tool_call_id；
//   · tools → {type:"function", function:{name,description,parameters: input_schema}}
//   · 流式:delta.content→text_delta;delta.reasoning_content(Qwen 思考输出)→thinking_delta;
//     delta.tool_calls[i](arguments 字符串分片,并行按 index 交错)→ 状态机聚合 →
//     content_block_start(tool_use)/input_json_delta/content_block_stop
//   · finish_reason:tool_calls→tool_use / length→max_tokens / 其它→end_turn
//   · usage(需 stream_options.include_usage):普通输入、cache hit、cache creation、图像与思考分账。
import type { ProviderConfig } from "../config/providerStore.ts";
import {
  QWEN_POLICY,
  resolveOutputTokens,
  resolveThinkingBudget,
} from "../config/qwenPolicy.ts";
import type {
  ModelClient,
  ModelMessage,
  ModelMessageParam,
  ModelMessageStream,
  ModelOutputBlock,
  ModelRequest,
  ModelStreamEvent,
} from "../model/types.ts";
import { log } from "../obs/log.ts";

type AnyBlock = { type: string; [k: string]: unknown };
type CacheControl = { type: "ephemeral" };
type OAContentPart =
  | { type: "text"; text: string; tool_call_id?: string; cache_control?: CacheControl }
  | { type: "image_url"; image_url: { url: string }; max_pixels?: number; cache_control?: CacheControl };
type OAMessage = {
  role: string;
  content: string | null | OAContentPart[];
  tool_call_id?: string;
  tool_calls?: unknown[];
};
type SystemInput = ModelRequest["system"];

/**
 * A Qwen failure safe to cross the transport boundary.
 *
 * The upstream response body is deliberately not retained in message/cause/a property:
 * providers and relays may echo prompt text, images or other sensitive request content.
 * Outer orchestration receives only validated operational metadata and classifications.
 */
export class QwenUpstreamError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly requestId?: string;
  readonly contextOverflow: boolean;

  constructor(options: {
    status: number;
    code?: string;
    requestId?: string;
    contextOverflow?: boolean;
  }) {
    const fields = [
      `Qwen upstream HTTP ${options.status}`,
      ...(options.code ? [`code=${options.code}`] : []),
      ...(options.requestId ? [`request_id=${options.requestId}`] : []),
    ];
    super(fields.join(" "));
    this.name = "QwenUpstreamError";
    this.status = options.status;
    this.code = options.code;
    this.requestId = options.requestId;
    this.contextOverflow = options.contextOverflow === true;
  }
}

const SAFE_UPSTREAM_CODE = /^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/;
const SAFE_REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

function safeMetadataValue(value: unknown, pattern: RegExp): string | undefined {
  return typeof value === "string" && pattern.test(value) ? value : undefined;
}

function detailIndicatesContextOverflow(detail: string): boolean {
  return /prompt is too long|too many tokens|maximum context|context[_ ]?length|context length exceeded|exceeds?.{0,20}context|reduce.{0,12}length|context window|token.{0,6}limit|exceed.{0,20}(?:token|length|limit|context)|range of input length|输入.{0,8}(?:过长|太长|超.{0,4}限|长度超)|超出.{0,8}(?:上下文|长度|token|字数)|上下文.{0,6}(?:超|过长|限制)|(?:输入|提示词|prompt).{0,12}(?:超过|超出).{0,10}(?:限制|上限|长度|窗口)/i.test(
    detail,
  );
}

function safeQwenUpstreamError(response: Response, detail: string): QwenUpstreamError {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(detail);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    // Non-JSON upstream bodies carry no safe metadata; never retain their text.
  }
  const nested = payload.error && typeof payload.error === "object" && !Array.isArray(payload.error)
    ? payload.error as Record<string, unknown>
    : {};
  const code = safeMetadataValue(payload.code ?? nested.code ?? nested.type, SAFE_UPSTREAM_CODE);
  const requestId = safeMetadataValue(
    payload.request_id ?? payload.requestId ?? nested.request_id ??
      response.headers.get("x-request-id") ?? response.headers.get("x-acs-request-id"),
    SAFE_REQUEST_ID,
  );
  return new QwenUpstreamError({
    status: response.status,
    code,
    requestId,
    contextOverflow: detailIndicatesContextOverflow(detail),
  });
}

// base_url → chat/completions 完整地址。Qwen 正式配置固定以 /compatible-mode/v1
// 结尾；这里保留旧兼容拼接规则，便于滚动发布期间明确拒绝/诊断存量地址。规则:
//   ① base_url 已是完整 chat/completions 路径 → 原样用;
//   ② base_url 以任意版本段 /vN 结尾(/v1 /v4 …)→ 只补 /chat/completions;
//   ③ 裸 host(无版本段)→ 补 /v1/chat/completions（兼容兜底，生产后台不会下发）。
export function chatCompletionsURL(baseUrl: string): string {
  const b = baseUrl.replace(/\/+$/, "");
  if (b.endsWith("/chat/completions")) return b;
  return /\/v\d+$/.test(b) ? `${b}/chat/completions` : `${b}/v1/chat/completions`;
}

/** tool_result 内容字符串化(MCP 富内容块数组 → 文本拼接;OpenAI tool 消息只有字符串)。 */
function stringifyResultContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        const blk = b as AnyBlock;
        if (blk?.type === "text" && typeof blk.text === "string") return blk.text;
        try { return JSON.stringify(blk); } catch { return String(blk); }
      })
      .join("\n");
  }
  try { return JSON.stringify(content); } catch { return String(content); }
}

/** 内部 block IR → Qwen OpenAI Chat messages。 */
export function toOpenAIMessages(
  system: SystemInput,
  messages: ModelMessageParam[],
  opts?: { explicitCache?: boolean; visionMaxPixels?: number },
): OAMessage[] {
  const out: OAMessage[] = [];
  if (typeof system === "string" && system.trim()) {
    out.push({ role: "system", content: system });
  } else if (Array.isArray(system)) {
    const parts = system
      .filter((b) => b.type === "text" && typeof b.text === "string" && b.text.trim())
      .map((b) => ({
        type: "text" as const,
        text: String(b.text),
        ...(opts?.explicitCache && b.cache_control
          ? { cache_control: { type: "ephemeral" as const } }
          : {}),
      }));
    if (parts.length) out.push({ role: "system", content: parts });
  }
  for (const m of messages) {
    if (typeof m.content === "string") {
      out.push({ role: m.role, content: m.content });
      continue;
    }
    const blocks = m.content as unknown as AnyBlock[];
    if (m.role === "assistant") {
      const text = blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("");
      const toolCalls = blocks
        .filter((b) => b.type === "tool_use")
        .map((b) => ({
          id: String(b.id ?? ""),
          type: "function",
          function: { name: String(b.name ?? ""), arguments: JSON.stringify(b.input ?? {}) },
        }));
      // Qwen preserve_thinking 固定 false：历史 reasoning 不回放，避免额外输入与计费。
      out.push({
        role: "assistant",
        content: text || null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      });
    } else {
      // tool_result 必须紧跟 assistant.tool_calls。并行调用的结果也必须逐条作为独立
      // Tool Message 回传，并在消息顶层携带对应 tool_call_id；不能为了减少缓存块数
      // 合并消息，否则会破坏 OpenAI/Qwen 的调用-结果关联协议。
      const texts: string[] = [];
      const images: OAContentPart[] = [];
      const toolResults: Array<{ id: string; text: string }> = [];
      for (const b of blocks) {
        if (b.type === "tool_result") {
          const body = stringifyResultContent(b.content);
          toolResults.push({
            id: String(b.tool_use_id ?? ""),
            text: b.is_error ? `[error] ${body}` : body,
          });
        } else if (b.type === "text") {
          texts.push(String(b.text ?? ""));
        } else if (b.type === "image") {
          const src = b.source as { type?: string; media_type?: string; data?: string } | undefined;
          if (src?.type === "base64" && src.data) {
            images.push({
              type: "image_url",
              image_url: { url: `data:${src.media_type ?? "image/png"};base64,${src.data}` },
              ...(opts?.visionMaxPixels ? { max_pixels: opts.visionMaxPixels } : {}),
            });
          }
        }
      }
      for (const result of toolResults) {
        out.push({ role: "tool", tool_call_id: result.id, content: result.text });
      }
      if (images.length) {
        const parts: OAContentPart[] = [];
        if (texts.length) parts.push({ type: "text", text: texts.join("\n") });
        parts.push(...images);
        out.push({ role: "user", content: parts });
      } else if (texts.length) {
        out.push({ role: "user", content: texts.join("\n") });
      }
    }
  }
  return out;
}

export function toOpenAITools(tools: unknown[] | undefined): unknown[] | undefined {
  if (!tools || tools.length === 0) return undefined;
  // buildTools 本身按稳定 registry 顺序产出；这里不按请求动态重排，保证 cache key 字节稳定。
  return (tools as AnyBlock[]).map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description ?? "", parameters: t.input_schema ?? { type: "object" } },
  }));
}

/** Translate the Agent IR tool choice to the OpenAI-compatible dialect. */
export function toOpenAIToolChoice(choice: unknown): unknown {
  if (!choice || typeof choice !== "object") return undefined;
  const value = choice as { type?: unknown; name?: unknown };
  if (value.type === "auto") return "auto";
  if (value.type === "any") return "required";
  if (value.type === "none") return "none";
  if (value.type === "tool" && typeof value.name === "string" && value.name) {
    return { type: "function", function: { name: value.name } };
  }
  return undefined;
}

function mapStopReason(finish: string | null | undefined): string {
  if (finish === "tool_calls") return "tool_use";
  if (finish === "length") return "max_tokens";
  return "end_turn";
}

function normOAUsage(
  u:
    | {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: {
          cached_tokens?: number;
          cache_creation_input_tokens?: number;
          cache_creation?: { ephemeral_5m_input_tokens?: number };
          text_tokens?: number;
          image_tokens?: number;
          video_tokens?: number;
        };
        completion_tokens_details?: { reasoning_tokens?: number; text_tokens?: number };
        cache_creation_input_tokens?: number;
        cached_tokens?: number;
        prompt_cache_hit_tokens?: number;
      }
    | null
    | undefined,
) {
  const prompt = u?.prompt_tokens ?? 0;
  // Qwen 显式缓存创建与命中采用不同价格，必须从普通输入中同时扣掉；否则成本账会
  // 把 125% 创建 token 当成 100% 普通输入。顶层字段只保留作滚动兼容兜底。
  const cached = u?.prompt_tokens_details?.cached_tokens ?? u?.cached_tokens ?? u?.prompt_cache_hit_tokens ?? 0;
  const created =
    u?.prompt_tokens_details?.cache_creation_input_tokens ??
    u?.prompt_tokens_details?.cache_creation?.ephemeral_5m_input_tokens ??
    u?.cache_creation_input_tokens ??
    0;
  return {
    input_tokens: Math.max(0, prompt - cached - created),
    output_tokens: u?.completion_tokens ?? 0,
    cache_read_input_tokens: cached,
    cache_creation_input_tokens: created,
    reasoning_output_tokens: u?.completion_tokens_details?.reasoning_tokens ?? 0,
    text_output_tokens: u?.completion_tokens_details?.text_tokens ?? 0,
    text_input_tokens: u?.prompt_tokens_details?.text_tokens ?? 0,
    image_input_tokens: u?.prompt_tokens_details?.image_tokens ?? 0,
    video_input_tokens: u?.prompt_tokens_details?.video_tokens ?? 0,
  };
}

/** 首字节前的网络级重试:部分中转(实测 cometapi)对 ~100KB+ 请求**随机掐断连接**(非 4xx/5xx,
 *  fetch 直接 throw)。响应头都没回 → 流必然未开始,重试安全。至多 3 发,退避 400ms×n;用户 abort 不重试。 */
async function fetchWithNetRetry(url: string, makeInit: () => RequestInit, signal?: AbortSignal): Promise<Response> {
  const TRIES = 3;
  let lastErr: unknown;
  for (let i = 0; i < TRIES; i++) {
    try {
      return await fetch(url, makeInit());
    } catch (e) {
      lastErr = e;
      // 末次失败直接抛(不再打「retrying」误导日志、不空睡退避);用户 abort 同样立即抛。
      if (signal?.aborted || i === TRIES - 1) throw lastErr;
      log.warn("openai adapter: network error before first byte, retrying", {
        attempt: i + 1, err: String((e as Error)?.message ?? e),
      });
      await abortableSleep(400 * (i + 1), signal);
      if (signal?.aborted) throw lastErr; // 退避期间被 stop → 不再发起下一次
    }
  }
  throw lastErr;
}

// 可中断退避:abort 时立即醒来(否则 stop 响应最长再拖一个退避周期)。
function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener("abort", done);
      clearTimeout(t);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

function transientRetryDelay(response: Response, attempt: number): number {
  const raw = response.headers.get("retry-after")?.trim();
  if (raw) {
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(5_000, Math.ceil(seconds * 1_000));
    const at = Date.parse(raw);
    if (Number.isFinite(at)) return Math.min(5_000, Math.max(0, at - Date.now()));
  }
  return 500 * (attempt + 1);
}

/** POST Qwen chat/completions。
 *
 * 429 / 408 / 5xx 都发生在响应体流开始之前，可安全做至多两次有限重试，并尊重
 * Retry-After（单次最长 5 秒）。400 只保留“厂商明确告知完成上限”这一种修复；正常
 * 请求从第一发起就使用官方推荐的 max_completion_tokens，不再先发送已弃用字段。
 */
async function postChat(p: ProviderConfig, body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
  const url = chatCompletionsURL(p.baseUrl);
  const headers = { "content-type": "application/json", authorization: `Bearer ${p.apiKey}` };
  let cur = body;
  let transientAttempts = 0;
  let repairAttempts = 0;
  for (;;) {
    const resp = await fetchWithNetRetry(url, () => ({ method: "POST", headers, body: JSON.stringify(cur), signal }), signal);
    if ((resp.status === 408 || resp.status === 429 || resp.status >= 500) && transientAttempts < 2) {
      const delayMs = transientRetryDelay(resp, transientAttempts);
      transientAttempts++;
      await resp.body?.cancel().catch(() => undefined);
      log.warn("Qwen upstream transient response, retrying before stream", {
        model: cur.model, status: resp.status, attempt: transientAttempts, delay_ms: delayMs,
      });
      await abortableSleep(delayMs, signal);
      if (signal?.aborted) throw new Error("request aborted");
      continue;
    }
    if (resp.status !== 400 || repairAttempts >= 2) return resp;
    const detail = await resp.clone().text().catch(() => "");
    if (!/max_completion_tokens|max_tokens|最大.{0,6}(?:token|输出|长度)|输出.{0,6}(?:超|上限|限制)/i.test(detail)) return resp;
    const next = { ...cur } as Record<string, unknown>;
    let changed = false;
    // 滚动发布兼容：若旧调用体仍带 max_tokens，且上游明确要求新字段，才在此升级。
    if (/max_completion_tokens/.test(detail) && next.max_tokens !== undefined && next.max_completion_tokens === undefined) {
      next.max_completion_tokens = next.max_tokens;
      delete next.max_tokens;
      changed = true;
    }
    // 完成 token 上限钳制:兼容 at most N / maximum … N / <= N / less than or equal to / 中文「最大/最多/不超过 N」。
    const capMatch =
      detail.match(/at most (\d{2,})/i) ??
      detail.match(/maximum(?:\s+\w+){0,3}\s+(?:is|of)?\s*(\d{2,})/i) ??
      detail.match(/(?:<=|less than or equal to|not exceed(?:ing)?|no more than)\s*(\d{2,})/i) ??
      detail.match(/(?:最大|最多|不超过|至多)[^\d]{0,8}(\d{2,})/);
    const cap = capMatch ? Number(capMatch[1]) : 0;
    // 钳制作用在实际存在的字段上(未换名时仍是 max_tokens)。
    const capField = next.max_completion_tokens !== undefined ? "max_completion_tokens" : "max_tokens";
    const limit = Number((next as Record<string, unknown>)[capField]);
    if (cap > 0 && Number.isFinite(limit) && cap < limit) {
      (next as Record<string, unknown>)[capField] = cap;
      changed = true;
    }
    if (!changed) return resp; // 无可修复项(已是换名+钳制后的形态)→ 把 400 交还上层
    cur = next;
    repairAttempts++;
    log.warn("openai adapter: retrying after max-tokens dialect repair", {
      model: cur.model, max_completion_tokens: cur.max_completion_tokens, attempt: repairAttempts,
    });
  }
}

type StreamParams = ModelRequest;

function hasImage(messages: ModelMessageParam[]): boolean {
  return messages.some((message) =>
    Array.isArray(message.content) &&
    (message.content as unknown as AnyBlock[]).some((block) => block.type === "image"),
  );
}

/** 构造可直接 POST 给百炼的请求体；导出供协议快照测试。 */
export function buildQwenRequestBody(
  provider: ProviderConfig,
  params: StreamParams,
  stream: boolean,
): Record<string, unknown> {
  const tools = toOpenAITools(params.tools);
  const toolChoice = toOpenAIToolChoice(params.tool_choice);
  const forcedTool = toolChoice === "required" || (
    toolChoice !== null && typeof toolChoice === "object"
  );
  // Qwen 思考模式不支持 required / 强制指定工具。结构化 one-shot（视觉等）即使
  // 调用方漏关，也在传输边界确定性关闭，避免一个可预知的 400。
  const thinking = params.thinking;
  const requestedThinking = thinking?.type === "enabled" && !forcedTool;
  // min(调用点请求值, 应用策略 32,768, 厂商硬上限 131,072)。
  // 这条 min 从前的第三项写的是 65,536——一个比厂商真实上限低一半的错值，
  // 它把任何更大的上限悄悄砍半，而后果只表现为「道长话说到一半」。
  const maxCompletion = resolveOutputTokens(params.max_tokens);
  const enableThinking = requestedThinking && maxCompletion > 512;
  const body: Record<string, unknown> = {
    model: params.model,
    max_completion_tokens: maxCompletion,
    messages: toOpenAIMessages(params.system, params.messages, {
      explicitCache: QWEN_POLICY.explicitCache,
      visionMaxPixels: QWEN_POLICY.visionMaxPixels,
    }),
    enable_thinking: enableThinking,
    preserve_thinking: false,
    enable_search: false,
    ...(tools ? { tools } : {}),
    ...(toolChoice !== undefined ? { tool_choice: toolChoice } : {}),
    ...(tools ? { parallel_tool_calls: QWEN_POLICY.parallelToolCalls } : {}),
    ...(stream && tools ? { tool_stream: QWEN_POLICY.toolStream } : {}),
    ...(enableThinking && thinking?.type === "enabled"
      // Qwen 把 reasoning 与可见回答一起计入 max_completion_tokens。给思考吃满整个
      // 完成窗会产出「想完却没字」的空轮，所以在传输边界至少给正文留 512 token。
      ? { thinking_budget: resolveThinkingBudget(thinking.budget_tokens, maxCompletion) }
      : {}),
    ...(typeof params.temperature === "number" ? { temperature: params.temperature } : {}),
    ...(hasImage(params.messages)
      ? { vl_high_resolution_images: QWEN_POLICY.visionHighResolution }
      : {}),
    stream,
    ...(stream ? { stream_options: { include_usage: true } } : {}),
  };
  return body;
}

/** 假 MessageStream:for-await 产 turnLoop 消费的事件;结束后 finalMessage() 可取。 */
class OpenAIFakeStream implements ModelMessageStream {
  private finalMsg: ModelMessage | null = null;
  private err: unknown = null;
  private controller = new AbortController();
  private parentSignal?: AbortSignal;
  private readonly onParentAbort = () => this.abort();

  constructor(
    private provider: ProviderConfig,
    private params: StreamParams,
    signal?: AbortSignal,
  ) {
    this.parentSignal = signal;
    if (signal?.aborted) this.controller.abort();
    else signal?.addEventListener("abort", this.onParentAbort, { once: true });
  }

  abort(): void {
    this.parentSignal?.removeEventListener("abort", this.onParentAbort);
    if (!this.controller.signal.aborted) this.controller.abort();
  }

  private detachParent(): void {
    this.parentSignal?.removeEventListener("abort", this.onParentAbort);
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<ModelStreamEvent> {
    const body = buildQwenRequestBody(this.provider, this.params, true);
    let resp: Response;
    const HEADER_TIMEOUT_MS = Number(process.env.EXECUTOR_STREAM_RESPONSE_HEADER_TIMEOUT_MS || 300_000);
    let headerTimedOut = false;
    const headerTimer = HEADER_TIMEOUT_MS > 0
      ? setTimeout(() => {
          headerTimedOut = true;
          this.abort();
        }, HEADER_TIMEOUT_MS)
      : undefined;
    try {
      resp = await postChat(this.provider, body, this.controller.signal);
    } catch (e) {
      this.err = headerTimedOut
        ? new Error(`upstream response-header timeout (${HEADER_TIMEOUT_MS}ms)`)
        : e;
      this.detachParent();
      throw this.err;
    } finally {
      if (headerTimer) clearTimeout(headerTimer);
    }
    if (!resp.ok || !resp.body) {
      const detail = await resp.text().catch(() => "");
      this.err = safeQwenUpstreamError(resp, detail);
      this.detachParent();
      throw this.err;
    }

    // 流式状态机:text/thinking 块 + 按 OpenAI tool_calls index 聚合的 tool 块。
    let nextBlock = 0;
    let textIdx = -1, thinkIdx = -1;
    let textBuf = "";
    const toolByOAIdx = new Map<number, { block: number; id: string; name: string; args: string }>();
    let finish: string | null = null;
    let usage: ReturnType<typeof normOAUsage> | null = null;

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = "";
    // 流空闲超时(W3-5b):TCP 活着但字节停了(挂死轮 848s/624s 的一种形态)。长思考会持续产
    // reasoning 字节,120s 无任何字节必是死流 —— 比 backend 轮级硬闸更早把用户放出来。0=关闭。
    const IDLE_MS = Number(process.env.EXECUTOR_STREAM_IDLE_TIMEOUT_MS || 120_000);
    // 首字节(TTFB)窗口独立且更宽:大上下文/重推理 provider 的排队+prefill 可能 >120s 才吐第一个
    // 字节,用 inter-byte 的 120s 会把本可成功的请求误杀在 prefill 阶段(审计 [14])。首字节到达后
    // 才收紧到 IDLE_MS 的 inter-byte 空闲窗;IDLE_MS<=0 时两者一并关闭。用户 stop 仍经 AbortSignal 生效。
    const FIRST_BYTE_MS = Number(process.env.EXECUTOR_STREAM_FIRST_BYTE_TIMEOUT_MS || 300_000);
    let firstByteSeen = false;
    const readWithIdleTimeout = async () => {
      const ms = IDLE_MS <= 0 ? 0 : firstByteSeen ? IDLE_MS : FIRST_BYTE_MS;
      if (ms <= 0) return reader.read();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              this.abort();
              reader.cancel().catch(() => {
                /* noop */
              });
              reject(
                new Error(
                  firstByteSeen
                    ? `upstream stream idle timeout (no bytes for ${ms}ms)`
                    : `upstream time-to-first-byte timeout (${ms}ms)`,
                ),
              );
            }, ms);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    try {
      while (true) {
        const { done, value } = await readWithIdleTimeout();
        if (done) break;
        firstByteSeen = true; // 收到首个数据块 → 后续读收紧到 IDLE_MS 的 inter-byte 空闲窗
        sseBuf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = sseBuf.indexOf("\n")) >= 0) {
          const line = sseBuf.slice(0, nl).trim();
          sseBuf = sseBuf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") continue;
          let chunk: any;
          try { chunk = JSON.parse(data); } catch { continue; }
          if (chunk.usage) usage = normOAUsage(chunk.usage);
          const choice = chunk.choices?.[0];
          if (!choice) continue;
          if (choice.finish_reason) finish = choice.finish_reason;
          const delta = choice.delta ?? {};
          const reasoning = delta.reasoning_content ?? delta.reasoning;
          if (typeof reasoning === "string" && reasoning) {
            if (thinkIdx < 0) {
              thinkIdx = nextBlock++;
              yield { type: "content_block_start", index: thinkIdx, content_block: { type: "thinking" } };
            }
            yield { type: "content_block_delta", index: thinkIdx, delta: { type: "thinking_delta", thinking: reasoning } };
          }
          if (typeof delta.content === "string" && delta.content) {
            if (textIdx < 0) {
              textIdx = nextBlock++;
              yield { type: "content_block_start", index: textIdx, content_block: { type: "text" } };
            }
            textBuf += delta.content;
            yield { type: "content_block_delta", index: textIdx, delta: { type: "text_delta", text: delta.content } };
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const oaIdx = typeof tc.index === "number" ? tc.index : 0;
              let st = toolByOAIdx.get(oaIdx);
              if (!st) {
                st = {
                  block: nextBlock++,
                  id: String(tc.id ?? `call_${oaIdx}_${Date.now()}`),
                  name: String(tc.function?.name ?? ""),
                  args: "",
                };
                toolByOAIdx.set(oaIdx, st);
                yield { type: "content_block_start", index: st.block, content_block: { type: "tool_use", id: st.id, name: st.name } };
              } else if (tc.function?.name && !st.name) {
                st.name = String(tc.function.name); // 个别上游 name 迟到:补齐(块已开,名字在 final 里修正)
              }
              const frag = tc.function?.arguments;
              if (typeof frag === "string" && frag) {
                st.args += frag;
                yield { type: "content_block_delta", index: st.block, delta: { type: "input_json_delta", partial_json: frag } };
              }
            }
          }
        }
      }
    } catch (e) {
      this.err = e;
      this.detachParent();
      throw e;
    } finally {
      if (this.controller.signal.aborted) {
        await reader.cancel().catch(() => undefined);
      }
      try { reader.releaseLock(); } catch { /* already released/cancelled */ }
    }

    // 收尾:关闭 tool 块(turnLoop 据 content_block_stop 触发 tool_use_complete 帧)。
    for (const st of toolByOAIdx.values()) {
      yield { type: "content_block_stop", index: st.block };
    }

    // W3-5a 干净断流不再伪装 end_turn(2026-07 审计 P0-3 最大来源):中转对长思考轮耗尽空闲窗后
    // FIN 关流(无错误、无 [DONE]、无 finish_reason)→ 旧行为 mapStopReason(null)="end_turn" 把
    // 零产出轮标成 complete,前端零提示吞掉用户消息。改为如实抛错 → turnLoop 统一 error 终帧。
    // 有正文的变体保留现状(正文已流给用户,救内容优先),仅 log 留痕。
    if (finish === null && toolByOAIdx.size === 0 && !textBuf) {
      this.err = new Error("upstream stream ended without finish_reason (connection cut by relay)");
      this.detachParent();
      throw this.err;
    }
    if (finish === null) {
      log.warn("openai adapter: stream ended without finish_reason but content exists (keeping)", {
        model: this.params.model, text_len: textBuf.length, tools: toolByOAIdx.size,
      });
    }

    if (!usage) log.warn("openai adapter: upstream sent no usage; caller will record a marked estimate", {
      model: this.params.model,
    });
    const content: ModelOutputBlock[] = [];
    // reasoning 只作为在途状态发送，绝不写回 history；preserve_thinking=false 才真正省下后续输入。
    if (textBuf) content.push({ type: "text", text: textBuf });
    // W3-5a tool args 半截 JSON 不再吞成 input={}(旧行为:执行必失败且症状漂移 —— Write 缺参 →
    // 道歉轮 → 幻影交付)。finish=length(上游明确说截断)→ 丢弃坏块并留痕,交 turnLoop 的
    // max_tokens 分支处理;其它情形(中转掐断 mid-args)→ 如实抛错。
    let droppedTruncatedTools = 0;
    for (const st of toolByOAIdx.values()) {
      let input: unknown = {};
      if (st.args) {
        try {
          input = JSON.parse(st.args);
        } catch {
          if (finish === "length") {
            // W3-5c 联动(审计 [4]):不丢弃截断的 tool_use。计入 droppedTruncatedTools 使 validTools
            // 排除它 → stop_reason 落 max_tokens;但仍推一个 input={} 占位块进 content,让 turnLoop 的
            // max_tokens 恢复分支看到 pending tool_use → 回 is_error tool_result(解决前端幻影工具卡)
            // + 注入分段写指令重打。否则丢块后 pendingTools 为空,W3-5c 自恢复对整个 OpenAI 兼容道全失效。
            droppedTruncatedTools++;
            log.warn("openai adapter: keeping truncated tool_use as placeholder (finish=length)", { name: st.name });
            content.push({ type: "tool_use", id: st.id, name: st.name, input: {} });
            continue;
          }
          this.err = new Error(`tool arguments truncated by upstream: ${st.name}`);
          this.detachParent();
          throw this.err;
        }
      }
      content.push({ type: "tool_use", id: st.id, name: st.name, input });
    }
    const validTools = toolByOAIdx.size - droppedTruncatedTools;
    this.finalMsg = {
      id: "oa_" + Date.now(),
      type: "message",
      role: "assistant",
      model: this.params.model,
      content,
      // 有**有效** tool_calls 一律判 tool_use(个别上游 finish_reason 报 stop):turnLoop 据此进入工具轮。
      // 全部 tool args 被截断丢弃时按 finish 原义(length→max_tokens)走 turnLoop 截断分支。
      stop_reason: validTools > 0 ? "tool_use" : mapStopReason(finish),
      stop_sequence: null,
      usage: usage ?? normOAUsage(null),
    };
    this.detachParent();
  }

  async finalMessage(): Promise<ModelMessage> {
    if (this.err) throw this.err;
    if (this.finalMsg) return this.finalMsg;
    throw new Error("openai adapter: stream not fully consumed");
  }
}

/** 中性 model client：全部调用统一走可取消的 Qwen SSE 入口。 */
export function openAIAdapterClient(p: ProviderConfig): ModelClient {
  const client: ModelClient = {
    messages: {
      stream(params: StreamParams, opts?: { signal?: AbortSignal }) {
        return new OpenAIFakeStream(p, params, opts?.signal);
      },
    },
  };
  return client;
}
