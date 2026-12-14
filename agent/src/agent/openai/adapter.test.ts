// Qwen OpenAI-compatible 出口单测:请求策略 + SSE 流式状态机 + finalMessage 组装。
// 跑法:cd agent && bun test src/agent/openai/
import { describe, expect, test, afterEach } from "bun:test";
import {
  toOpenAIMessages,
  toOpenAIToolChoice,
  openAIAdapterClient,
  chatCompletionsURL,
  buildQwenRequestBody,
  QwenUpstreamError,
} from "./adapter.ts";
import type { ProviderConfig } from "../config/providerStore.ts";
import { isContextOverflow } from "../turn/turnLoop.ts";

const P: ProviderConfig = {
  id: "prov_t", presetId: "custom", name: "t", apiKey: "sk-t",
  baseUrl: "https://up.example.com", apiFormat: "openai", authStrategy: "auth_token",
  model: "qwen3.7-flash",
};

describe("chatCompletionsURL", () => {
  test("各厂商版本段:/v1 与 /v4 都只补 /chat/completions,裸 host 补 /v1", () => {
    // DashScope(qwen):以 /v1 结尾
    expect(chatCompletionsURL("https://dashscope.aliyuncs.com/compatible-mode/v1")).toBe(
      "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
    );
    // 智谱 GLM:以 /v4 结尾 —— 不能被拼成 /v4/v1/chat/completions(2026-07 线上 404 事故)
    expect(chatCompletionsURL("https://open.bigmodel.cn/api/paas/v4")).toBe(
      "https://open.bigmodel.cn/api/paas/v4/chat/completions",
    );
    // MiniMax / Kimi:以 /v1 结尾
    expect(chatCompletionsURL("https://api.minimaxi.com/v1")).toBe("https://api.minimaxi.com/v1/chat/completions");
    // 裸 host(无版本段)→ 补 /v1/chat/completions
    expect(chatCompletionsURL("https://api.example.com")).toBe("https://api.example.com/v1/chat/completions");
    // 已是完整路径 → 原样;尾部多余斜杠先清
    expect(chatCompletionsURL("https://x.com/api/paas/v4/chat/completions")).toBe(
      "https://x.com/api/paas/v4/chat/completions",
    );
    expect(chatCompletionsURL("https://api.minimaxi.com/v1/")).toBe("https://api.minimaxi.com/v1/chat/completions");
  });
});

describe("toOpenAIMessages", () => {
  test("system/thinking 剥离/tool_use→tool_calls/tool_result→role:tool", () => {
    const out = toOpenAIMessages("SYS", [
      { role: "user", content: "hi" },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "内心戏", signature: "sig" },
          { type: "text", text: "我来查" },
          { type: "tool_use", id: "tu1", name: "search", input: { q: "llm" } },
        ] as never,
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "tu1", content: [{ type: "text", text: "结果A" }], is_error: false },
          { type: "text", text: "继续" },
        ] as never,
      },
    ]);
    expect(out[0]).toEqual({ role: "system", content: "SYS" });
    expect(out[1]).toEqual({ role: "user", content: "hi" });
    const asst = out[2] as any;
    expect(asst.content).toBe("我来查");
    expect(asst.tool_calls[0].function).toEqual({ name: "search", arguments: '{"q":"llm"}' });
    expect(JSON.stringify(asst)).not.toContain("内心戏"); // thinking 剥离
    expect(out[3]).toEqual({ role: "tool", tool_call_id: "tu1", content: "结果A" });
    expect(out[4]).toEqual({ role: "user", content: "继续" });
  });

  test("is_error 前缀", () => {
    const out = toOpenAIMessages(undefined, [
      { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: "boom", is_error: true }] as never },
    ]);
    expect((out[0] as any).content).toBe("[error] boom");
  });

  test("同批并行工具结果按 Qwen 协议拆成多条带 tool_call_id 的 Tool Message", () => {
    const out = toOpenAIMessages(undefined, [{
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "call_a", content: "A" },
        { type: "tool_result", tool_use_id: "call_b", content: "B" },
      ] as never,
    }]);
    expect(out).toEqual([
      { role: "tool", tool_call_id: "call_a", content: "A" },
      { role: "tool", tool_call_id: "call_b", content: "B" },
    ]);
  });
});

test("内部强制工具选择会翻成 OpenAI function tool_choice", () => {
  expect(toOpenAIToolChoice({ type: "tool", name: "submit_vision_observation" })).toEqual({
    type: "function",
    function: { name: "submit_vision_observation" },
  });
  expect(toOpenAIToolChoice({ type: "any" })).toBe("required");
  expect(toOpenAIToolChoice({ type: "invalid" })).toBeUndefined();
});

describe("Qwen 请求策略", () => {
  const tools = [{
    name: "search",
    description: "查询资料",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["q"],
      properties: { q: { type: "string" } },
    },
  }];

  test("流式工具轮使用 max_completion_tokens，并显式传入思考、并行工具和缓存策略", () => {
    const body = buildQwenRequestBody(P, {
      model: "qwen3.7-flash",
      max_tokens: 12_000,
      system: [{
        type: "text",
        text: "稳定 system 前缀",
        cache_control: { type: "ephemeral" },
      }] as never,
      messages: [{ role: "user", content: "请查询" }],
      tools,
      tool_choice: { type: "auto" },
      temperature: 0.2,
      thinking: { type: "enabled", budget_tokens: 2_048 },
    }, true);

    expect(body).toMatchObject({
      model: "qwen3.7-flash",
      // 调用点请求的 12,000 原样生效：它低于应用策略 32,768，也低于厂商 131,072。
      // 从前这里被后台可配的 maxCompletionTokens 二次钳到 8,192——
      // 后台显示一个数、实际发出去另一个数，正是这次收敛要消掉的那类不一致。
      max_completion_tokens: 12_000,
      enable_thinking: true,
      thinking_budget: 2_048,
      preserve_thinking: false,
      enable_search: false,
      temperature: 0.2,
      tool_choice: "auto",
      parallel_tool_calls: true,
      tool_stream: false,
      stream: true,
      stream_options: { include_usage: true },
    });
    expect(body).not.toHaveProperty("max_tokens");

    const messages = body.messages as Array<{ role: string; content: unknown }>;
    expect(messages[0]).toEqual({
      role: "system",
      content: [{
        type: "text",
        text: "稳定 system 前缀",
        cache_control: { type: "ephemeral" },
      }],
    });
  });

  test("超过应用策略的输出请求被钳到 32,768，而不是厂商的 131,072", () => {
    // 应用软窗 200,000 = 输入软预算 167,232 + 单轮输出 32,768（qwenPolicy.ts）。
    // 输出上限一旦越过 32,768，压缩墙给输入预留的空间就对不上了。
    const body = buildQwenRequestBody(P, {
      model: "qwen3.7-flash",
      max_tokens: 999_999,
      messages: [{ role: "user", content: "写长断语" }],
      thinking: { type: "enabled", budget_tokens: 1_024 },
    }, false);
    expect(body.max_completion_tokens).toBe(32_768);
    expect(body.thinking_budget).toBe(1_024);
  });

  test("强制指定工具时在输出边界自动关闭 thinking，避免 Qwen 400", () => {
    const body = buildQwenRequestBody(P, {
      model: "qwen3.7-flash",
      max_tokens: 1_800,
      messages: [{ role: "user", content: "提交结构化观察" }],
      tools,
      tool_choice: { type: "tool", name: "search" },
      thinking: { type: "enabled", budget_tokens: 1_024 },
    }, true);

    expect(body.tool_choice).toEqual({
      type: "function",
      function: { name: "search" },
    });
    expect(body.enable_thinking).toBe(false);
    expect(body.preserve_thinking).toBe(false);
    expect(body).not.toHaveProperty("thinking_budget");
    expect(body.parallel_tool_calls).toBe(true);
    expect(body.tool_stream).toBe(false);
  });

  test("思考预算不会吃满 max_completion_tokens，始终给可见回答留空间", () => {
    const body = buildQwenRequestBody(P, {
      model: "qwen3.7-flash",
      max_tokens: 2_048,
      messages: [{ role: "user", content: "请分析" }],
      thinking: { type: "enabled", budget_tokens: 99_999 },
    }, true);
    expect(body.max_completion_tokens).toBe(2_048);
    expect(body.thinking_budget).toBe(1_536);
  });

  test("完成窗只有 512 时强制关闭思考，完整保留最低可见回答空间", () => {
    const body = buildQwenRequestBody(P, {
      model: "qwen3.7-flash",
      max_tokens: 512,
      messages: [{ role: "user", content: "请分析" }],
      thinking: { type: "enabled", budget_tokens: 1 },
    }, true);
    expect(body.max_completion_tokens).toBe(512);
    expect(body.enable_thinking).toBe(false);
    expect(body).not.toHaveProperty("thinking_budget");
  });
});

function sse(lines: unknown[]): Response {
  const body = lines.map((l) => `data: ${typeof l === "string" ? l : JSON.stringify(l)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

describe("image 块翻译(P2 图片通道)", () => {
  test("user 消息含 image 块 → OpenAI 多模态 content 数组，并携带 Qwen max_pixels", () => {
    const msgs = toOpenAIMessages(undefined, [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
          { type: "text", text: '@"/x/a.png" 看看这张图' },
        ] as never,
      },
    ], { visionMaxPixels: 2_621_440 });
    expect(msgs).toHaveLength(1);
    const parts = msgs[0].content as {
      type: string;
      text?: string;
      image_url?: { url: string };
      max_pixels?: number;
    }[];
    expect(Array.isArray(parts)).toBe(true);
    expect(parts[0]).toEqual({ type: "text", text: '@"/x/a.png" 看看这张图' });
    expect(parts[1].type).toBe("image_url");
    expect(parts[1].image_url!.url).toBe("data:image/png;base64,AAAA");
    expect(parts[1].max_pixels).toBe(2_621_440);
  });

  test("纯文本 user 消息保持 string content(不无谓升级数组形)", () => {
    const msgs = toOpenAIMessages(undefined, [{ role: "user", content: [{ type: "text", text: "hi" }] as never }]);
    expect(msgs[0].content).toBe("hi");
  });
});

describe("stream 状态机", () => {
  test("stream.abort 会真正取消仍在等待响应头的 Qwen fetch", async () => {
    let aborted = false;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    globalThis.fetch = ((_: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => {
      const signal = init?.signal as AbortSignal | undefined;
      const onAbort = () => {
        aborted = true;
        reject(new Error("fetch aborted"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) onAbort();
      markStarted();
    })) as never;

    const client = openAIAdapterClient(P) as any;
    const stream = client.messages.stream({
      model: "qwen3.7-flash",
      max_tokens: 10,
      messages: [{ role: "user", content: "q" }],
    });
    const drain = (async () => {
      for await (const _ of stream) { /* wait for abort */ }
    })();
    await started;
    stream.abort();
    await expect(drain).rejects.toThrow("fetch aborted");
    expect(aborted).toBe(true);
  });

  test("Qwen 4xx 只暴露白名单元数据，原始生辰内容不进入 Error 且保留溢出分类", async () => {
    const sentinel = "生辰敏感哨兵-1990年正月初一子时";
    globalThis.fetch = (async () => new Response(JSON.stringify({
      code: "InvalidParameter",
      message: `prompt is too long; echoed input=${sentinel}`,
      request_id: "req_context_7f31",
    }), {
      status: 400,
      headers: { "content-type": "application/json" },
    })) as never;

    const client = openAIAdapterClient(P) as any;
    const stream = client.messages.stream({
      model: "qwen3.7-flash",
      max_tokens: 128,
      messages: [{ role: "user", content: sentinel }],
    });
    let failure: unknown;
    try {
      for await (const _ of stream) { /* expect failure before SSE */ }
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(QwenUpstreamError);
    const safe = failure as QwenUpstreamError;
    expect(safe.status).toBe(400);
    expect(safe.code).toBe("InvalidParameter");
    expect(safe.requestId).toBe("req_context_7f31");
    expect(safe.message).toBe(
      "Qwen upstream HTTP 400 code=InvalidParameter request_id=req_context_7f31",
    );
    expect(JSON.stringify({ ...safe, message: safe.message })).not.toContain(sentinel);
    expect(isContextOverflow(safe)).toBe(true);
  });

  test("文本+reasoning+并行 tool_calls 分片+usage → 事件与 finalMessage", async () => {
    globalThis.fetch = (async () =>
      sse([
        { choices: [{ delta: { reasoning_content: "想一下" } }] },
        { choices: [{ delta: { content: "好的" } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "c0", function: { name: "a", arguments: '{"x"' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 1, id: "c1", function: { name: "b", arguments: '{"y":2}' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ":1}" } }] } }] },
        { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
        {
          choices: [],
          usage: {
            prompt_tokens: 160,
            completion_tokens: 7,
            prompt_tokens_details: {
              cached_tokens: 60,
              cache_creation_input_tokens: 50,
              image_tokens: 12,
            },
            completion_tokens_details: { reasoning_tokens: 3, text_tokens: 4 },
          },
        },
        "[DONE]",
      ])) as never;

    const client = openAIAdapterClient(P) as any;
    const stream = client.messages.stream({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "q" }] });
    const evs: any[] = [];
    for await (const ev of stream) evs.push(ev);

    // thinking / text / 两个 tool 块都开了;tool 分片按块 index 归位;结束有 stop。
    expect(evs.find((e) => e.content_block?.type === "thinking")).toBeTruthy();
    expect(evs.filter((e) => e.content_block?.type === "tool_use").length).toBe(2);
    const stops = evs.filter((e) => e.type === "content_block_stop").length;
    expect(stops).toBe(2);

    const msg = await stream.finalMessage();
    expect(msg.stop_reason).toBe("tool_use");
    const tools = (msg.content as any[]).filter((b) => b.type === "tool_use");
    expect(tools[0].input).toEqual({ x: 1 }); // 交错分片正确聚合
    expect(tools[1].input).toEqual({ y: 2 });
    expect((msg.content as any[])[0]).toEqual({ type: "text", text: "好的" });
    expect(JSON.stringify(msg.content)).not.toContain("想一下"); // final 不含 thinking
    // usage 归一:普通 input = prompt−cache hit−cache creation，输出不重复加 reasoning。
    expect(msg.usage.input_tokens).toBe(50);
    expect(msg.usage.output_tokens).toBe(7);
    expect((msg.usage as any).cache_read_input_tokens).toBe(60);
    expect((msg.usage as any).cache_creation_input_tokens).toBe(50);
    expect((msg.usage as any).reasoning_output_tokens).toBe(3);
    expect((msg.usage as any).text_output_tokens).toBe(4);
    expect((msg.usage as any).image_input_tokens).toBe(12);
  });

  test("上游无 usage → 全 0 不炸;纯文本 stop→end_turn", async () => {
    globalThis.fetch = (async () =>
      sse([{ choices: [{ delta: { content: "hi" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }, "[DONE]"])) as never;
    const client = openAIAdapterClient(P) as any;
    const stream = client.messages.stream({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "q" }] });
    for await (const _ of stream) { /* drain */ }
    const msg = await stream.finalMessage();
    expect(msg.stop_reason).toBe("end_turn");
    expect(msg.usage.input_tokens).toBe(0);
  });

  test("首字节前 429 按 Retry-After 有界重试，成功后不重复业务层调用", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      if (calls === 1) {
        return new Response("rate limited", { status: 429, headers: { "retry-after": "0" } });
      }
      return sse([
        { choices: [{ delta: { content: "已恢复" } }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
        { choices: [], usage: { prompt_tokens: 2, completion_tokens: 1 } },
        "[DONE]",
      ]);
    }) as never;
    const client = openAIAdapterClient(P) as any;
    const stream = client.messages.stream({
      model: "qwen3.7-flash", max_tokens: 128, messages: [{ role: "user", content: "q" }],
    });
    for await (const _ of stream) { /* drain */ }
    const msg = await stream.finalMessage();
    expect(calls).toBe(2);
    expect((msg.content as any[])[0].text).toBe("已恢复");
  });
});
