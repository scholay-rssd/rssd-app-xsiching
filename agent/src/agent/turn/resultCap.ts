// tool_result 单条体积上限(2026-07 审计:spam 论文单条 abstract 6.7 万字符回喂下一 round
// 全量请求,撞中转 ~100KB+ 掐大请求 → 整轮 failed)。落在 runTools 的合流点一处截断,
// 下游只剩一个 —— 回喂 messages(下一 round 请求体)。截断带显式标注:模型知道数据
// 被截,不会把截断当完整(顺带压「假装读全了」面)。env 双旋钮可调;BLOCK_MAX=0 整体关闭。

// 单块/合计上限(export 只为单测取用)。
export const PER_BLOCK_MAX = Number(process.env.EXECUTOR_TOOL_RESULT_BLOCK_MAX || 20_000); // 单 text 块
export const TOTAL_MAX = Number(process.env.EXECUTOR_TOOL_RESULT_TOTAL_MAX || 60_000); // 单 tool_result 合计

// **Read / ReadDocument 这两个工具与它们的 self-bound 常量在玄机阁都不存在**,下面这张表
// 恒不命中,留作将来真接整文件读取工具时的天花板位。原意:刻意整文件读取的工具自身已
// self-bound,不是 spam 向量,绝不能共用 20K 紧上限 —— 否则模型被要求「通读」却只拿到 1/6,
// 且二进制文档无分页回补路径(审计 [6])。
const WHOLE_READ_CEILING: Record<string, number> = { Read: 256_000, ReadDocument: 400_000 };

function capText(t: string, max: number): string {
  return t.length <= max
    ? t
    : t.slice(0, max) + `\n\n[内容过长已截断:原始 ${t.length} 字符,以上为前 ${max} 字符]`;
}

/**
 * Never cut a JSON document in the middle.  A syntactically valid truncation
 * receipt is more useful than a larger fragment that looks like structured
 * data but cannot be parsed by the model/provider adapter.
 */
function capJson(t: string, max: number): string {
  const receipt = JSON.stringify({
    _truncated: true,
    original_chars: t.length,
    message: "结构化工具结果超过模型通道上限；完整产物已交控制面保存。",
  });
  // `null` is the smallest useful valid JSON fallback.  Keep validity even if
  // an operator configured an unrealistically tiny positive cap.
  return receipt.length <= max ? receipt : "null";
}

function capTextPreservingJson(t: string, max: number): string {
  if (t.length <= max) return t;
  return isCompleteJson(t) ? capJson(t, max) : capText(t, max);
}

// 是否为完整 JSON 文本块。识别出来后即使超限也只换成合法 JSON 截断回执，绝不钝切成
// 非法 JSON；否则模型会把半截结构误当成完整事实，provider adapter 也无法可靠解析。
function isCompleteJson(t: string): boolean {
  const s = t.trimStart();
  if (s[0] !== "{" && s[0] !== "[") return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

export function capToolResult(content: unknown, toolName?: string): unknown {
  if (PER_BLOCK_MAX <= 0) return content;
  const wholeCeil = toolName ? WHOLE_READ_CEILING[toolName] : undefined;
  const perBlock = wholeCeil ?? PER_BLOCK_MAX;
  const total = wholeCeil ?? TOTAL_MAX;

  if (typeof content === "string") return capTextPreservingJson(content, Math.min(perBlock, total));
  if (!Array.isArray(content)) return content;
  let budget = total;
  const out: unknown[] = [];
  for (let i = 0; i < content.length; i++) {
    const b = content[i] as { type?: string; text?: string };
    if (b?.type !== "text" || typeof b.text !== "string") {
      out.push(b);
      continue;
    }
    if (budget <= 0) {
      out.push({ type: "text", text: `[结果过大,后续 ${content.length - i} 个结果块已省略]` });
      break;
    }
    const limit = Math.min(perBlock, budget);
    const capped = capTextPreservingJson(b.text, limit);
    budget = Math.max(0, budget - capped.length);
    out.push(capped === b.text ? b : { type: "text", text: capped });
  }
  return out;
}
