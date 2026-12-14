// 上下文预算工具(P0/P1,业界成熟模式)。
//
// 七件纯函数。服务分层压缩(compact.ts reduceForWindow)与触发的:
//   - estimateTextTokens / estimateTokens:无 tokenizer 的粗略 token 估算(偏保守,宁可早触发;不参与计费)。
//   - turnStarts:回合起点下标(与 window.ts 同口径,tool 配对安全的切点)。
//   - pruneOldToolResults:把「较早回合」的 tool_result 正文截短(最廉价的第一层降级,不动 LLM)。
//   - keepRecentByTokenBudget:按 token 预算保留最近回合(取代固定回合数 —— 回合 token 差几十倍)。
// 服务 turnLoop 输入预算墙最后一层的:
//   - estimateToolResultTokens:只估 tool_result 正文,算出还能给最近的工具结果留多少。
//   - capToolResultsToTokenBudget:按总预算收紧全部 tool_result 正文,块结构与配对原样保留。
//
// 触发缺口修复(P0):此前触发只看上一轮 usage(lastCtx),重连 seed 大历史 / 首轮时为 0 → 压缩不触发,
// 恰好漏掉「切小模型溢出」立项场景。estimateTokens 让触发不依赖 lastUsage。

import type { ModelContentBlock, ModelMessageParam } from "../model/types.ts";
import { isTurnStart } from "./window.ts";

// Qwen3.7 每视觉 token≈32×32 像素；默认 max_pixels=2,621,440，约 2,560 + 边界 token。
const IMAGE_TOKENS = 2562;

function isCjk(codePoint: number): boolean {
  return (
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0x20000 && codePoint <= 0x323af) ||
    (codePoint >= 0x3040 && codePoint <= 0x30ff) ||
    (codePoint >= 0x31f0 && codePoint <= 0x31ff) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af) ||
    (codePoint >= 0x3100 && codePoint <= 0x312f)
  );
}

/**
 * Qwen tokenizer 不随运行镜像分发时的保守估算。中文绝不能再套“英文约 4 字/token”公式：
 * CJK 按 1.5 token/字、ASCII/JSON 按 3 字/token、emoji/其他 Unicode 按 2 token/码点。
 * 该值只负责提前压缩/闭锁，不参与供应商账单；宁可略早收口，也不能穿透 200,000 应用软窗 /
 * 167,232 输入软预算。
 */
export function estimateTextTokens(text: string): number {
  let ascii = 0;
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint <= 0x7f) ascii++;
    else if (isCjk(codePoint)) cjk++;
    else other++;
  }
  return Math.ceil(cjk * 1.5 + ascii / 3 + other * 2);
}

function toolResultString(block: ModelContentBlock): string | null {
  if ((block as { type?: string }).type !== "tool_result") return null;
  const content = (block as { content?: unknown }).content;
  return typeof content === "string" ? content : JSON.stringify(content ?? "");
}

/** turnStarts:回合起点下标(与 window.ts 同口径,tool 配对安全的切点)。 */
export function turnStarts(messages: ModelMessageParam[]): number[] {
  const s: number[] = [];
  for (let i = 0; i < messages.length; i++) if (isTurnStart(messages[i]!)) s.push(i);
  return s;
}

/** 粗略估算一段消息的 token 数(触发/预算用,非计费)。 */
export function estimateTokens(messages: ModelMessageParam[]): number {
  let tokens = 0;
  const add = (s: string) => {
    tokens += estimateTextTokens(s);
  };
  for (const m of messages) {
    tokens += 4; // role/message framing
    if (typeof m.content === "string") {
      add(m.content);
      continue;
    }
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content as ModelContentBlock[]) {
      tokens += 2; // content-part framing
      const t = (b as { type?: string }).type;
      if (t === "text") add(String((b as { text?: unknown }).text ?? ""));
      else if (t === "tool_use") {
        add(String((b as { name?: unknown }).name ?? ""));
        add(JSON.stringify((b as { input?: unknown }).input ?? {}));
      }
      else if (t === "tool_result") {
        const c = (b as { content?: unknown }).content;
        add(String((b as { tool_use_id?: unknown }).tool_use_id ?? ""));
        add(typeof c === "string" ? c : JSON.stringify(c ?? ""));
      } else if (t === "image") tokens += IMAGE_TOKENS;
    }
  }
  return tokens;
}

/** 只估算 tool_result 正文，供软输入预算为最近工具结果分配剩余空间。 */
export function estimateToolResultTokens(messages: ModelMessageParam[]): number {
  let tokens = 0;
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content as ModelContentBlock[]) {
      const value = toolResultString(block);
      if (value !== null) tokens += estimateTextTokens(value);
    }
  }
  return tokens;
}

function shortenToolResult(raw: string, tokenLimit: number): string {
  if (estimateTextTokens(raw) <= tokenLimit) return raw;
  if (tokenLimit <= 0) return "";
  const marker = "\n[…工具结果已按输入预算截短…]\n";
  if (estimateTextTokens(marker) > tokenLimit) {
    let out = "";
    for (const char of marker) {
      if (estimateTextTokens(out + char) > tokenLimit) break;
      out += char;
    }
    return out;
  }
  // 二分允许保留的字符数；候选始终头 70% + 尾 30%，兼顾结果摘要与末尾状态/引用。
  let low = 0;
  let high = raw.length;
  let best = marker;
  while (low <= high) {
    const keep = Math.floor((low + high) / 2);
    const head = Math.ceil(keep * 0.7);
    const tail = keep - head;
    const candidate = raw.slice(0, head) + marker + (tail > 0 ? raw.slice(-tail) : "");
    if (estimateTextTokens(candidate) <= tokenLimit) {
      best = candidate;
      low = keep + 1;
    } else {
      high = keep - 1;
    }
  }
  return best;
}

/**
 * 在标准滚动摘要仍压不下时，按总 token 预算收紧所有 tool_result 正文。
 *
 * 工具调用/结果块和 tool_use_id 都原样保留，只缩正文；优先给最新结果空间，较早结果
 * 至少先拿一小段。这样单个当前回合的大工具返回不会绕过应用输入软预算（当前 167,232 =
 * 200,000 软窗 − 32,768 输出上限），也不会破坏 OpenAI/Qwen 的 tool_calls ↔ tool message 配对。
 */
export function capToolResultsToTokenBudget(
  messages: ModelMessageParam[],
  tokenBudget: number,
): { messages: ModelMessageParam[]; capped: number } {
  const entries: Array<{ raw: string; tokens: number; cap: number }> = [];
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content as ModelContentBlock[]) {
      const raw = toolResultString(block);
      if (raw !== null) entries.push({ raw, tokens: estimateTextTokens(raw), cap: 0 });
    }
  }
  if (entries.length === 0) return { messages, capped: 0 };

  const originalTokens = entries.reduce((sum, entry) => sum + entry.tokens, 0);
  let remaining = Math.max(0, Math.floor(tokenBudget));
  if (originalTokens <= remaining) return { messages, capped: 0 };

  // 先从新到旧给每条一小段，再把余量继续给最新结果；最近一次工具观察最可能支撑收尾。
  for (let i = entries.length - 1; i >= 0 && remaining > 0; i--) {
    const amount = Math.min(entries[i]!.tokens, 128, remaining);
    entries[i]!.cap += amount;
    remaining -= amount;
  }
  for (let i = entries.length - 1; i >= 0 && remaining > 0; i--) {
    const amount = Math.min(entries[i]!.tokens - entries[i]!.cap, remaining);
    entries[i]!.cap += amount;
    remaining -= amount;
  }

  let cursor = 0;
  let capped = 0;
  const out = messages.map((message) => {
    if (!Array.isArray(message.content)) return message;
    let changed = false;
    const content = (message.content as ModelContentBlock[]).map((block) => {
      const raw = toolResultString(block);
      if (raw === null) return block;
      const limit = entries[cursor++]!.cap;
      if (estimateTextTokens(raw) <= limit) return block;
      changed = true;
      capped++;
      return {
        ...(block as object),
        content: shortenToolResult(raw, limit),
      } as ModelContentBlock;
    });
    return changed ? ({ ...message, content } as ModelMessageParam) : message;
  });
  return { messages: out, capped };
}

/**
 * pruneOldToolResults:把**早于最近 keepRecentTurns 回合**的 tool_result 正文截到 headChars,
 * 保留 tool_result 块结构(tool_use↔tool_result 配对不断)。最近回合的工具结果保持原文。
 * 这是最廉价的降级层(不动 LLM),常常一撞阈值不用摘要就省掉大头。
 * 返回是否有改动 + 截了几个。原对象在无改动时零拷贝。
 */
export function pruneOldToolResults(
  messages: ModelMessageParam[],
  keepRecentTurns: number,
  headChars = 200,
): { messages: ModelMessageParam[]; pruned: number } {
  const starts = turnStarts(messages);
  if (starts.length <= keepRecentTurns) return { messages, pruned: 0 };
  const cut = starts[starts.length - keepRecentTurns]!;
  let pruned = 0;
  const out = messages.map((m, i) => {
    if (i >= cut || m.role !== "user" || !Array.isArray(m.content)) return m;
    let changed = false;
    const content = (m.content as ModelContentBlock[]).map((b) => {
      if ((b as { type?: string }).type !== "tool_result") return b;
      const raw = (b as { content?: unknown }).content;
      const s = typeof raw === "string" ? raw : JSON.stringify(raw ?? "");
      if (s.length <= headChars) return b;
      changed = true;
      pruned++;
      return { ...(b as object), content: s.slice(0, headChars) + "\n[…较早的工具结果已省略以节省上下文]" } as ModelContentBlock;
    });
    return changed ? ({ ...m, content } as ModelMessageParam) : m;
  });
  return pruned > 0 ? { messages: out, pruned } : { messages, pruned: 0 };
}

/**
 * keepRecentByTokenBudget:按 **token 预算**保留最近若干回合(在回合起点切,结构安全)。
 * 从末尾往回累加回合 token,装不下即停;但至少保 minTurns、至多 maxTurns(防极端)。
 * 取代固定 WINDOW_KEEP_TURNS —— token 触发 + 回合数保留错配会「要么浪费要么溢出」。
 */
export function keepRecentByTokenBudget(
  messages: ModelMessageParam[],
  tokenBudget: number,
  minTurns = 4,
  maxTurns = 60,
): ModelMessageParam[] {
  const starts = turnStarts(messages);
  if (starts.length <= minTurns) return messages;
  let keep = 0;
  let acc = 0;
  for (let k = starts.length - 1; k >= 0; k--) {
    const from = starts[k]!;
    const to = k + 1 < starts.length ? starts[k + 1]! : messages.length;
    const turnTokens = estimateTokens(messages.slice(from, to));
    if (keep >= minTurns && acc + turnTokens > tokenBudget) break;
    if (keep >= maxTurns) break;
    acc += turnTokens;
    keep++;
  }
  keep = Math.max(minTurns, keep);
  if (keep >= starts.length) return messages;
  return messages.slice(starts[starts.length - keep]!);
}
