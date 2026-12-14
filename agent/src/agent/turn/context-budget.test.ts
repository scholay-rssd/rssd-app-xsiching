import { expect, test } from "bun:test";

import type { ModelMessageParam } from "../model/types.ts";
import {
  capToolResultsToTokenBudget,
  estimateTextTokens,
  estimateTokens,
  estimateToolResultTokens,
} from "./context-budget.ts";
import { estimatePromptTokens } from "./turnLoop.ts";

test("中文长输入按 Qwen 保守口径估算，不再套用英文 4 字/token", () => {
  expect(estimateTextTokens("卦".repeat(30_000))).toBe(45_000);
  expect(estimateTokens([{ role: "user", content: "卦".repeat(30_000) }])).toBeGreaterThan(32_000);
});

test("工具 schema 也计入实际待发 prompt，中文描述可触发工作窗", () => {
  const tool = {
    name: "cast_bazi",
    description: "这是必须计入上下文的工具描述。".repeat(2_000),
    input_schema: { type: "object", properties: { question: { type: "string" } } },
  };
  expect(estimatePromptTokens([], undefined, [tool])).toBeGreaterThan(32_000);
});

test("压缩巨型工具结果保留 tool_use/tool_result 协议块和调用 id", () => {
  const messages: ModelMessageParam[] = [
    { role: "user", content: "请查询" },
    {
      role: "assistant",
      content: [{ type: "tool_use", id: "call-stable", name: "search_classics", input: { q: "乾卦" } }],
    },
    {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "call-stable", content: "经".repeat(20_000) }],
    },
  ];

  const before = estimateToolResultTokens(messages);
  const capped = capToolResultsToTokenBudget(messages, 256);
  expect(capped.capped).toBe(1);
  expect(estimateToolResultTokens(capped.messages)).toBeLessThanOrEqual(256);
  expect(estimateToolResultTokens(capped.messages)).toBeLessThan(before);
  expect(capped.messages[1]).toEqual(messages[1]);
  const result = (capped.messages[2]!.content as unknown as Array<Record<string, unknown>>)[0]!;
  expect(result.type).toBe("tool_result");
  expect(result.tool_use_id).toBe("call-stable");
  expect(String(result.content)).toContain("工具结果已按输入预算截短");
});
