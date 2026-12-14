import { expect, test } from "bun:test";

import { PER_BLOCK_MAX, capToolResult } from "./resultCap.ts";

test("oversized JSON becomes a small valid JSON receipt, never a broken fragment", () => {
  const raw = JSON.stringify({ chart: { data: "x".repeat(PER_BLOCK_MAX + 10_000) } });
  const result = capToolResult([{ type: "text", text: raw }], "cast_ziwei") as Array<{
    type: string;
    text: string;
  }>;
  expect(result).toHaveLength(1);
  expect(result[0].text.length).toBeLessThan(raw.length);
  expect(() => JSON.parse(result[0].text)).not.toThrow();
  expect(JSON.parse(result[0].text)._truncated).toBe(true);
});
