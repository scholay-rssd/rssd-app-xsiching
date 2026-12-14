// 200K 软窗的看门测试。
//
// 这套数是「后台不再可配」之后唯一生效的那份，而它此前**一条测试都没有**：
// backend 侧的 test_agent_runtime_mirror_matches_the_agent_source 只正则比对常量值，
// 管不到「请求体能不能把它推翻」，也看不见 inputBudgetTokens 这个 getter。
import { describe, expect, test } from "bun:test";
import {
  QWEN_POLICY,
  QWEN_SPEC,
  resolveContextWindow,
  resolveInputBudget,
  resolveOutputTokens,
  resolveThinkingBudget,
} from "./qwenPolicy.ts";

describe("应用软窗恒等式", () => {
  test("输入软预算 + 单轮输出 = 上下文软窗", () => {
    // turnLoop 的压缩墙直接吃这条恒等式（reactiveBudget = contextWindow - outputCap）。
    // 破坏它会出现「压缩后仍溢出、重试还溢出」的死循环。
    // inputBudgetTokens 是 getter，backend 那份正则镜像测试看不见它——只能在这里守。
    expect(QWEN_POLICY.inputBudgetTokens).toBe(
      QWEN_POLICY.contextWindow - QWEN_POLICY.maxOutputTokens,
    );
    expect(QWEN_POLICY.contextWindow).toBe(200_000);
    expect(QWEN_POLICY.maxOutputTokens).toBe(32_768);
    expect(QWEN_POLICY.inputBudgetTokens).toBe(167_232);
  });

  test("应用策略处处不超过厂商硬规格", () => {
    expect(QWEN_POLICY.contextWindow).toBeLessThanOrEqual(QWEN_SPEC.contextWindow);
    expect(QWEN_POLICY.maxOutputTokens).toBeLessThanOrEqual(QWEN_SPEC.maxOutputTokens);
    expect(QWEN_POLICY.inputBudgetTokens).toBeLessThanOrEqual(QWEN_SPEC.maxInputTokens);
    // 思考模式的输入上限比非思考低 8,192；我们开着思考，所以要按低的那条算。
    expect(QWEN_POLICY.inputBudgetTokens).toBeLessThanOrEqual(QWEN_SPEC.maxThinkingInputTokens);
    expect(QWEN_POLICY.thinkingBudgetTokens).toBeLessThanOrEqual(QWEN_SPEC.maxThinkingBudget);
    // 思考与正文共用完成窗，且要给正文留 512。
    expect(QWEN_POLICY.thinkingBudgetTokens).toBeLessThanOrEqual(
      QWEN_POLICY.maxOutputTokens - 512,
    );
  });

  test("厂商硬规格照官方模型页，输出是 131,072 不是 65,536", () => {
    expect(QWEN_SPEC.maxOutputTokens).toBe(131_072);
    expect(QWEN_SPEC.contextWindow).toBe(1_000_000);
    expect(QWEN_SPEC.maxInputTokens).toBe(991_808);
    expect(QWEN_SPEC.maxThinkingInputTokens).toBe(983_616);
  });
});

describe("调用点只能往小压", () => {
  // 这是「配置面收敛」的实际执行点。收敛的意思不只是后台没有那个输入框了，
  // 还得是**没有任何一条路能把策略值顶上去**——否则第二真源只是换了个入口。
  test("inputBudget：显式大值被压回策略值", () => {
    expect(resolveInputBudget(991_808)).toBe(167_232);
    expect(resolveInputBudget(1_000_000)).toBe(167_232);
  });

  test("inputBudget：显式小值原样生效（保守是允许的）", () => {
    expect(resolveInputBudget(32_768)).toBe(32_768);
  });

  test("inputBudget：没给 / 0 / 负数 / 非数都落回策略值", () => {
    expect(resolveInputBudget(undefined)).toBe(167_232);
    expect(resolveInputBudget(null)).toBe(167_232);
    expect(resolveInputBudget(0)).toBe(167_232);
    expect(resolveInputBudget(-1)).toBe(167_232);
    expect(resolveInputBudget(Number.NaN)).toBe(167_232);
  });

  test("contextWindow：钳到应用软窗 200K，而不是厂商的 1M", () => {
    // 钳错成 QWEN_SPEC.contextWindow 等于没钳——这条断言就是为了守住这个区别。
    expect(resolveContextWindow(1_000_000)).toBe(200_000);
    expect(resolveContextWindow(undefined)).toBe(200_000);
    expect(resolveContextWindow(0)).toBe(200_000);
    expect(resolveContextWindow(120_000)).toBe(120_000);
  });

  test("maxOutput：同样只能往小压", () => {
    expect(resolveOutputTokens(999_999)).toBe(32_768);
    expect(resolveOutputTokens(undefined)).toBe(32_768);
    expect(resolveOutputTokens(4_096)).toBe(4_096);
  });

  test("thinkingBudget：受参数上限与「给正文留 512」双重约束", () => {
    expect(resolveThinkingBudget(1_024, 32_768)).toBe(1_024);
    // 参数上限 32,768（deep-thinking 文档）
    expect(resolveThinkingBudget(262_144, 131_072)).toBe(32_768);
    // 完成窗小时，正文那 512 优先
    expect(resolveThinkingBudget(4_096, 1_024)).toBe(512);
  });
});
