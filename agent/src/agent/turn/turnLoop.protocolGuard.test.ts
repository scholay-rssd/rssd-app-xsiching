// 「模型把工具调用写成正文」的端到端回归。
//
// 线上现场（梅花起卦）：道长说完「请报三个数字来起卦」，后面挂了一串
// `[prompt="请报三个数字", kind="meihua_numbers"]`，而**报数卡片从未出现**——
// 仪式没起、缘主无从作答，对话就停在那里。
//
// 这条测的不是「那串字符有没有被剪掉」（那只是让它不难看），而是
// **仪式最终有没有真的发起**——剪干净但卡片不出，对缘主来说和没修一样。
import { expect, test } from "bun:test";

import {
  activateProvider,
  createProvider,
  currentProviderRevision,
} from "../config/providerStore.ts";
import { runTurn } from "./turnLoop.ts";
import type { EventSink, TurnInput } from "./types.ts";

function sse(lines: unknown[]): Response {
  const body = lines
    .map((line) => `data: ${typeof line === "string" ? line : JSON.stringify(line)}\n\n`)
    .join("");
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

test("短正文泄漏：走既有的作废重打，仪式照常发起", async () => {
  const frames: Record<string, unknown>[] = [];
  const errors: { message: string; code?: string }[] = [];
  const sentBodies: string[] = [];
  let request = 0;

  // ① 现场原文：一段正经的话 + 抄成正文的入参，且**没有任何 tool_call**。
  const leaked =
    "缘主好。问一时之机，贫道以为梅花易数最灵。\n\n" +
    "这样吧，请您平复一下心绪，想着事业的迷茫与走向，随口感应报出三个数字来起卦。\n\n" +
    '[prompt="请报三个数字",\nkind="meihua_numbers"]';

  const responses: unknown[][] = [
    [
      { choices: [{ delta: { content: leaked } }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } },
      "[DONE]",
    ],
    // ② 纠偏轮：这一次它真的调了 ask_user。
    [
      {
        choices: [{
          delta: {
            tool_calls: [{
              index: 0,
              id: "ask-1",
              function: {
                name: "ask_user",
                arguments: '{"kind":"meihua_numbers","prompt":"请报三个数字","method":"meihua"}',
              },
            }],
          },
        }],
      },
      { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } },
      "[DONE]",
    ],
    // ③ ask 收尾轮：去掉工具后写一句短收尾。
    [
      { choices: [{ delta: { content: "报好数字告诉我，贫道接着看。" } }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } },
      "[DONE]",
    ],
  ];

  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      sentBodies.push(await req.text());
      const response = responses[request++];
      return response ? sse(response) : new Response("unexpected", { status: 500 });
    },
  });

  try {
    const revision = currentProviderRevision() + 1;
    const provider = createProvider({
      presetId: "test",
      name: `protocol-guard-${server.port}`,
      apiKey: "test-key",
      baseUrl: `http://127.0.0.1:${server.port}/v1`,
      apiFormat: "openai",
      authStrategy: "auth_token",
      revision,
      model: "qwen3.7-flash",
    });
    expect(activateProvider(provider.id, revision)).toBe(true);

    const sink: EventSink = {
      frame: (frame) => frames.push(frame),
      error: (message, code) => errors.push({ message, code }),
      requestPermission: async () => true,
    };
    const input = {
      sessionId: "protocol-guard-turn",
      providerName: provider.name,
      modelOverride: "qwen3.7-flash",
      messages: [{ role: "user", content: "最近事业上有些迷茫" }],
      allowedTools: ["ask_user"],
      disallowedTools: [],
      allowBash: false,
      net: "none",
      toolCtx: { sessionId: "protocol-guard-turn" },
    } as unknown as TurnInput;

    await runTurn(input, sink);

    // —— 这条测试的重点：仪式真的发起了 ——
    const asks = frames.filter((f) => f.type === "ask");
    expect(asks.length, "报数卡片必须发出去；只把残渣剪掉不算修好").toBe(1);
    expect((asks[0] as { kind?: string }).kind).toBe("meihua_numbers");

    // 纠偏确实发生过（三次请求：泄漏轮 → 纠偏轮 → ask 收尾轮）
    expect(request).toBe(3);
    // 纠偏指令进了第二次请求的 body
    // 泄漏前只放行了约 70 字（<200），命中的是既有的「作废本轮、原样重打」那条路：
    // 客户端一个字都没收到过，所以撤回是干净的，污染内容也不进 history。
    expect(frames.some((f) => f.type === "round_discarded")).toBe(true);
    expect(sentBodies[1]).not.toContain("并没有真正发生");

    // 缘主看到的正文里，一个协议残渣都没有
    const publicText = frames
      .filter((f) => f.type === "content_delta" && typeof f.text === "string")
      .map((f) => f.text)
      .join("");
    expect(publicText).not.toContain("meihua_numbers");
    expect(publicText).not.toContain("prompt=");
    expect(publicText).not.toContain("[");
    // 这条路径下暂存区被回滚，缘主看到的只有重打之后那句收尾。
    expect(publicText).toContain("报好数字告诉我");
    expect(errors).toEqual([]);
  } finally {
    server.stop(true);
  }
});


test("长正文泄漏（截图那种）：纠偏轮把它变成真的调用，且道长那段话不丢", async () => {
  // 截图现场是「一整段像样的回答 + 末尾一串抄成正文的入参」。正文远超 200 字，
  // 便宜的「作废重打」按设计不该触发——重打一整段是白烧一次钱，而且那段话本身没毛病。
  // 这一条守的就是那条路：留着正文，压一条指令让它**真的调**工具。
  const frames: Record<string, unknown>[] = [];
  const errors: { message: string; code?: string }[] = [];
  const sentBodies: string[] = [];
  let request = 0;

  const longProse =
    "缘主好。问一时之机，贫道以为梅花易数最灵。它不凭年月，只凭你心念一动那一瞬的感应，" +
    "能极快地看出当下的局。\n\n" +
    "事业上的迷茫，多半不是路没有，而是路太多、心不定。你说的「方向与时机」，" +
    "在术数里恰好是两件事：方向看体用生克，时机看动爻应期。这两样都要落到一个具体的卦上，" +
    "空谈无益。\n\n" +
    "梅花起卦不必备器具，也不看生辰，最合眼下这种「想问就问」的局面。" +
    "起卦之前请先把事想清楚——想得越具体，卦象越贴。\n\n" +
    "这样吧，请您平复一下心绪，想着事业的迷茫与走向，随口感应报出三个数字（1到3个字均可）来起卦。\n\n";
  const leaked = longProse + '[prompt="请报三个数字",\nkind="meihua_numbers"]';

  const responses: unknown[][] = [
    [
      { choices: [{ delta: { content: leaked } }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } },
      "[DONE]",
    ],
    [
      {
        choices: [{
          delta: {
            tool_calls: [{
              index: 0,
              id: "ask-1",
              function: {
                name: "ask_user",
                arguments: '{"kind":"meihua_numbers","prompt":"请报三个数字","method":"meihua"}',
              },
            }],
          },
        }],
      },
      { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } },
      "[DONE]",
    ],
    [
      { choices: [{ delta: { content: "报好数字告诉我，贫道接着看。" } }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } },
      "[DONE]",
    ],
  ];

  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      sentBodies.push(await req.text());
      const response = responses[request++];
      return response ? sse(response) : new Response("unexpected", { status: 500 });
    },
  });

  try {
    const revision = currentProviderRevision() + 1;
    const provider = createProvider({
      presetId: "test",
      name: `protocol-long-${server.port}`,
      apiKey: "test-key",
      baseUrl: `http://127.0.0.1:${server.port}/v1`,
      apiFormat: "openai",
      authStrategy: "auth_token",
      revision,
      model: "qwen3.7-flash",
    });
    expect(activateProvider(provider.id, revision)).toBe(true);

    const sink: EventSink = {
      frame: (frame) => frames.push(frame),
      error: (message, code) => errors.push({ message, code }),
      requestPermission: async () => true,
    };
    await runTurn({
      sessionId: "protocol-long-turn",
      providerName: provider.name,
      modelOverride: "qwen3.7-flash",
      messages: [{ role: "user", content: "最近事业上有些迷茫，想请您帮我理一理方向与时机。" }],
      allowedTools: ["ask_user"],
      disallowedTools: [],
      allowBash: false,
      net: "none",
      toolCtx: { sessionId: "protocol-long-turn" },
    } as unknown as TurnInput, sink);

    // ① 仪式真的发起了——这是整条修复的意义所在
    const asks = frames.filter((f) => f.type === "ask");
    expect(asks.length, "报数卡片必须发出去；只把残渣剪掉不算修好").toBe(1);
    expect((asks[0] as { kind?: string }).kind).toBe("meihua_numbers");

    // ② 走的是纠偏轮，不是作废重打：正文没被丢，指令进了第二次请求
    expect(frames.some((f) => f.type === "round_discarded")).toBe(false);
    expect(sentBodies[1]).toContain("并没有真正发生");
    expect(request).toBe(3);

    // ③ 缘主看到的：那段像样的回答留着，协议残渣一个字都没有
    const publicText = frames
      .filter((f) => f.type === "content_delta" && typeof f.text === "string")
      .map((f) => f.text)
      .join("");
    expect(publicText).toContain("随口感应报出三个数字");
    expect(publicText).toContain("梅花易数最灵");
    expect(publicText).not.toContain("meihua_numbers");
    expect(publicText).not.toContain("prompt=");
    expect(publicText).not.toContain("[");
    // ④ 纠偏指令是内部的，绝不许漏给缘主
    expect(publicText).not.toContain("并没有真正发生");
    expect(publicText).not.toContain("纠偏");
    expect(errors).toEqual([]);
  } finally {
    server.stop(true);
  }
});
