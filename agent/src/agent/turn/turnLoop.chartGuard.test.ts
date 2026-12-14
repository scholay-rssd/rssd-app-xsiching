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

function textResponse(text: string, finishReason = "stop"): unknown[] {
  return [
    { choices: [{ delta: { content: text } }] },
    { choices: [{ delta: {}, finish_reason: finishReason }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } },
    "[DONE]",
  ];
}

test("tool-use 轮的错断语在终局对盘前零泄漏，角色纠偏后只发布正确正文", async () => {
  const frames: Record<string, unknown>[] = [];
  const errors: { message: string; code?: string }[] = [];
  const contentCountsAtRequest: number[] = [];
  let request = 0;
  const responses: unknown[][] = [
    [
      { choices: [{ delta: { content: "本卦为家人，" } }] },
      {
        choices: [{
          delta: {
            tool_calls: [{
              index: 0,
              id: "tool-1",
              function: { name: "search_classics", arguments: '{"query":"益卦"}' },
            }],
          },
        }],
      },
      { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } },
      "[DONE]",
    ],
    textResponse("变卦为益。"),
    textResponse("本卦为益，变卦为家人。"),
  ];

  const server = Bun.serve({
    port: 0,
    fetch() {
      contentCountsAtRequest.push(frames.filter((frame) => frame.type === "content_delta").length);
      const response = responses[request++];
      return response ? sse(response) : new Response("unexpected request", { status: 500 });
    },
  });

  try {
    const revision = currentProviderRevision() + 1;
    const provider = createProvider({
      presetId: "test",
      name: `chart-guard-${server.port}`,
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
      sessionId: "chart-guard-turn",
      providerName: provider.name,
      modelOverride: "qwen3.7-flash",
      messages: [{ role: "user", content: "请按盘直断" }],
      allowedTools: ["search_classics"],
      disallowedTools: [],
      workDir: process.cwd(),
      allowBash: false,
      net: "none",
      toolCtx: {
        artifacts: [{
          system: "liuyao",
          chart: {
            primary: { name: "风雷益" },
            changed: { name: "风火家人" },
            day: { ganzhi: "甲子" },
          },
        }],
      },
    } as unknown as TurnInput;

    await runTurn(input, sink);

    // 第二次请求发生在 tool_use 执行之后，第三次发生在错误候选被纠偏之后；两处都不应见正文。
    expect(contentCountsAtRequest).toEqual([0, 0, 0]);
    expect(errors).toEqual([]);
    expect(request).toBe(3);

    const publicText = frames
      .filter((frame) => frame.type === "content_delta" && typeof frame.text === "string")
      .map((frame) => frame.text)
      .join("");
    expect(publicText).toBe("本卦为益，变卦为家人。");
    expect(publicText).not.toContain("本卦为家人");

    const verifies = frames.filter((frame) => frame.type === "chart_verify");
    expect(verifies.map((frame) => frame.status)).toEqual(["conflict", "verified"]);
    expect(verifies[0].conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: "primary", claimed: "家人", expected: ["益"] }),
      expect.objectContaining({ role: "changed", claimed: "益", expected: ["家人"] }),
    ]));
  } finally {
    server.stop(true);
  }
});

test("本轮新盘是唯一核验范围，历史旧盘不能替错误断语背书", async () => {
  const frames: Record<string, unknown>[] = [];
  const contentCountsAtRequest: number[] = [];
  let request = 0;
  const responses: unknown[][] = [
    [
      { choices: [{ delta: { content: "另起一盘再看。" } }] },
      {
        choices: [{
          delta: {
            tool_calls: [{
              index: 0,
              id: "cast-new",
              function: { name: "cast_meihua", arguments: '{"a":4,"b":3}' },
            }],
          },
        }],
      },
      { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } },
      "[DONE]",
    ],
    textResponse("本卦为乾。"),
    textResponse("新盘已定，请以眼下实际行动为准。"),
  ];
  const server = Bun.serve({
    port: 0,
    fetch() {
      contentCountsAtRequest.push(frames.filter((frame) => frame.type === "content_delta").length);
      const response = responses[request++];
      return response ? sse(response) : new Response("unexpected request", { status: 500 });
    },
  });

  try {
    const revision = currentProviderRevision() + 1;
    const provider = createProvider({
      presetId: "test",
      name: `chart-scope-${server.port}`,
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
      error: () => {},
      requestPermission: async () => true,
    };
    const artifacts = [{
      version: "agent-artifact.v1",
      artifactId: "historical-liuyao",
      scopeId: "chart-scope-turn",
      kind: "divination.chart",
      system: "liuyao",
      chart: { primary: { name: "乾为天" }, changed: { name: "坤为地" } },
    }];
    const input = {
      sessionId: "chart-scope-turn",
      providerName: provider.name,
      modelOverride: "qwen3.7-flash",
      messages: [{ role: "user", content: "请另起一盘" }],
      allowedTools: ["cast_meihua"],
      disallowedTools: [],
      workDir: process.cwd(),
      allowBash: false,
      net: "none",
      toolCtx: { artifacts },
    } as unknown as TurnInput;

    await runTurn(input, sink);

    expect(artifacts).toHaveLength(2);
    expect(contentCountsAtRequest).toEqual([0, 0, 0]);
    const verifies = frames.filter((frame) => frame.type === "chart_verify");
    expect(verifies.map((frame) => frame.status)).toEqual(["conflict", "no_detected_claim"]);
    const firstConflict = verifies[0].conflicts as Array<{ claimed: string; expected: string[] }>;
    expect(firstConflict).toEqual(expect.arrayContaining([
      expect.objectContaining({ claimed: "乾" }),
    ]));
    expect(firstConflict.flatMap((item) => item.expected)).not.toContain("乾");

    const publicText = frames
      .filter((frame) => frame.type === "content_delta" && typeof frame.text === "string")
      .map((frame) => frame.text)
      .join("");
    expect(publicText).toBe("新盘已定，请以眼下实际行动为准。");
    expect(publicText).not.toContain("本卦为乾");
  } finally {
    server.stop(true);
  }
});
