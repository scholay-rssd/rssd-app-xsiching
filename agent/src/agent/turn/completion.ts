// 一次性补全(标题生成 / 记忆抽取用)。无工具。
// 内部仍走 Qwen SSE：这样与主 Agent 共用 AbortSignal/首包/空闲超时，
// 避免“上下文压缩”的非流式请求无法被用户 stop 取消。
// prompt 由控制面(Go)给(记忆抽取 spec 是 Go-authored 单一真源);执行器只执行。

import { modelClientFromProvider } from "../model/client.ts";
import { resolveModel } from "../config/models.ts";
import type { CallUsage } from "./turnLoop.ts";
import { estimateTextTokens } from "./context-budget.ts";

// 返回 {text, usage}:这些都是 billable 调用(标题/记忆抽取),usage 必须回传给 Go 计费链(C1)。
export async function fastCompletion(
  system: string,
  user: string,
  maxTokens = 512,
  signal?: AbortSignal,
): Promise<{ text: string; usage: CallUsage }> {
  const model = resolveModel();
  if (!model) throw new Error("no active provider/model");
  const client = modelClientFromProvider();
  const stream = client.messages.stream({
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: user }],
    thinking: { type: "disabled" },
  }, signal ? { signal } : undefined);
  try {
    // 必须完整消费迭代器，finalMessage() 才包含最终文本和 usage。
    for await (const _event of stream) {
      // 快速补全不向前端转发中间帧。
    }
  } catch (error) {
    stream.abort?.();
    throw error;
  }
  const msg = await stream.finalMessage();
  const text = msg.content
    .map((b) => (b.type === "text" ? (b as { text: string }).text : ""))
    .join("")
    .trim();
  const u = msg.usage as unknown as Record<string, number>;
  const usage: CallUsage = {
    input_tokens: u?.input_tokens ?? 0,
    output_tokens: u?.output_tokens ?? 0,
    cache_read_tokens: u?.cache_read_input_tokens ?? 0,
    cache_creation_tokens: u?.cache_creation_input_tokens ?? 0,
    model,
  };
  const hasProviderInput = usage.input_tokens + usage.cache_read_tokens + usage.cache_creation_tokens > 0;
  const hasProviderOutput = usage.output_tokens > 0 || text.length === 0;
  if (!hasProviderInput || !hasProviderOutput) {
    if (!hasProviderInput) {
      usage.input_tokens = Math.max(1, estimateTextTokens(system) + estimateTextTokens(user) + 8);
    }
    if (!hasProviderOutput) usage.output_tokens = estimateTextTokens(text);
    usage.estimated = true;
    usage.usage_unknown = true;
  }
  return { text, usage };
}
