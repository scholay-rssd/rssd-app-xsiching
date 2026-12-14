// 流空闲看门狗与 thinking 形状校验的单测——Phase 2 契约接线的两块新逻辑。
import { describe, expect, test } from "bun:test";
import { withIdleWatchdog } from "./turnLoop.ts";
import { normalizeThinking } from "../server/http.ts";

async function* emit(items: number[], gapMs: number): AsyncGenerator<number> {
  for (const x of items) {
    await new Promise((r) => setTimeout(r, gapMs));
    yield x;
  }
}

describe("withIdleWatchdog", () => {
  test("正常流原样透传", async () => {
    const out: number[] = [];
    for await (const x of withIdleWatchdog(emit([1, 2, 3], 1), 200)) out.push(x);
    expect(out).toEqual([1, 2, 3]);
  });

  test("事件间隔超时即抛错（上游挂死不再干等）", async () => {
    const out: number[] = [];
    let threw = "";
    try {
      for await (const x of withIdleWatchdog(emit([1, 2], 120), 40)) out.push(x);
    } catch (e) {
      threw = String((e as Error).message);
    }
    expect(threw).toBe("upstream stream idle timeout");
    expect(out).toEqual([]); // 首事件前就超时
  });

  test("idleMs<=0 关闭看门狗", async () => {
    const out: number[] = [];
    for await (const x of withIdleWatchdog(emit([7], 30), 0)) out.push(x);
    expect(out).toEqual([7]);
  });
});

describe("normalizeThinking", () => {
  test("合法形状原样通过", () => {
    expect(normalizeThinking({ type: "disabled" })).toEqual({ type: "disabled" });
    expect(normalizeThinking({ type: "enabled", budget_tokens: 2048 }))
      .toEqual({ type: "enabled", budget_tokens: 2048 });
  });

  test("没给或形状坏掉时落回应用策略，而不是悄悄关掉思考", () => {
    // qwen3.7-flash 是 thinking-native、官方默认开思考的模型。后台不再下发思考
    // 开关之后，「不给 = 关」会把它整个关掉，而表现只是断法悄悄变浅——没人看得出来。
    const policy = { type: "enabled", budget_tokens: 1_024 } as const;
    expect(normalizeThinking(null)).toEqual(policy);
    expect(normalizeThinking(undefined)).toEqual(policy);
    expect(normalizeThinking({ type: "enabled" })).toEqual(policy); // 缺预算 → 用策略预算
    expect(normalizeThinking({ type: "enabled", budget_tokens: -5 })).toEqual(policy);
    expect(normalizeThinking({ type: "whatever" } as never)).toEqual(policy);
  });

  test("显式 disabled 仍然生效——那是调用点语义，不是配置", () => {
    // 分类、拟一句话这类「答案本就唯一」的调用点该关就关。
    expect(normalizeThinking({ type: "disabled" })).toEqual({ type: "disabled" });
  });
});
