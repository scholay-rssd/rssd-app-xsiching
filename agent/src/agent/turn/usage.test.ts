import { expect, test } from "bun:test";

import { interruptedUsage, sumUsage, usageWithFallback } from "./turnLoop.ts";

test("Qwen 在最终 usage chunk 前被中断时记录带标记的保守用量", () => {
  const usage = interruptedUsage(null, 12_345.2, 100, "qwen3.7-flash");
  expect(usage).toMatchObject({
    input_tokens: 12_346,
    output_tokens: 150,
    estimated: true,
    usage_unknown: true,
    model: "qwen3.7-flash",
  });

  const total = sumUsage([
    { input_tokens: 10, output_tokens: 5, cache_read_tokens: 0, cache_creation_tokens: 0, model: "qwen3.7-flash" },
    usage,
  ]);
  expect(total.input_tokens).toBe(12_356);
  expect(total.estimated).toBe(true);
  expect(total.usage_unknown).toBe(true);
});

test("中断时优先保留供应商已经返回的输入 usage，仅估算缺失输出", () => {
  const usage = interruptedUsage(
    { input_tokens: 20, cache_read_input_tokens: 30 },
    99_999,
    10,
    "qwen3.7-flash",
  );
  expect(usage.input_tokens).toBe(20);
  expect(usage.cache_read_tokens).toBe(30);
  expect(usage.output_tokens).toBe(15);
  expect(usage.estimated).toBe(true);
});

test("正常收尾但中转吞掉 usage chunk 时也不会记成 0 token", () => {
  const usage = usageWithFallback(
    {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
    8_000,
    40,
    "qwen3.7-flash",
  );
  expect(usage).toMatchObject({
    input_tokens: 8_000,
    output_tokens: 60,
    estimated: true,
    usage_unknown: true,
  });
});
