import { expect, test } from "bun:test";

import {
  activateProvider,
  createProvider,
  currentProviderRevision,
} from "../config/providerStore.ts";
import { runTurn } from "./turnLoop.ts";
import type { EventSink, TurnInput } from "./types.ts";

function sse(): Response {
  const chunks = [
    { choices: [{ delta: { content: "好的。" } }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 20, completion_tokens: 3 } },
    "[DONE]",
  ];
  const body = chunks.map((item) => `data: ${typeof item === "string" ? item : JSON.stringify(item)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

test("Qwen 显式缓存 marker 只覆盖稳定 system，日期和用户记忆留在其后的 user 消息", async () => {
  const requests: Array<Record<string, unknown>> = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      requests.push(await request.json() as Record<string, unknown>);
      return sse();
    },
  });
  try {
    const revision = currentProviderRevision() + 1;
    const provider = createProvider({
      presetId: "test",
      name: `cache-boundary-${server.port}`,
      apiKey: "test-key",
      baseUrl: `http://127.0.0.1:${server.port}/v1`,
      apiFormat: "openai",
      authStrategy: "auth_token",
      revision,
      model: "qwen3.7-flash",
    });
    expect(activateProvider(provider.id, revision)).toBe(true);

    const frames: Array<Record<string, unknown>> = [];
    const sink: EventSink = {
      frame: (frame) => frames.push(frame),
      error: (message, code) => frames.push({ type: "sink_error", message, code }),
      requestPermission: async () => true,
    };
    const uniqueMemory = "MEMORY_MUST_STAY_AFTER_CACHE_MARKER_7b62";
    await runTurn({
      sessionId: "cache-boundary",
      providerName: provider.name,
      modelOverride: "qwen3.7-flash",
      messages: [{ role: "user", content: "请继续" }],
      allowedTools: [],
      disallowedTools: [],
      appendSystemPrompt: uniqueMemory,
      workDir: process.cwd(),
      allowBash: false,
      net: "none",
      thinking: { type: "disabled" },
    } as TurnInput, sink);

    expect(requests).toHaveLength(1);
    const messages = requests[0]!.messages as Array<{ role: string; content: unknown }>;
    const system = messages.find((message) => message.role === "system")!;
    const systemWire = JSON.stringify(system);
    expect(systemWire).toContain('"cache_control":{"type":"ephemeral"}');
    expect(systemWire).not.toContain(uniqueMemory);
    expect(systemWire).not.toContain("当前日期");

    const afterMarker = JSON.stringify(messages.slice(messages.indexOf(system) + 1));
    expect(afterMarker).toContain(uniqueMemory);
    expect(afterMarker).toContain("当前日期");
    expect(afterMarker).toContain("xuanji_platform_context");
    expect(frames.some((frame) => frame.type === "message_complete")).toBe(true);
  } finally {
    server.stop(true);
  }
});

test("超出应用输入工作窗时在发往 Qwen 前闭锁", async () => {
  let upstreamCalls = 0;
  const server = Bun.serve({
    port: 0,
    fetch() {
      upstreamCalls++;
      return sse();
    },
  });
  try {
    const revision = currentProviderRevision() + 1;
    const provider = createProvider({
      presetId: "test",
      name: `input-budget-${server.port}`,
      apiKey: "test-key",
      baseUrl: `http://127.0.0.1:${server.port}/v1`,
      apiFormat: "openai",
      authStrategy: "auth_token",
      revision,
      model: "qwen3.7-flash",
    });
    expect(activateProvider(provider.id, revision)).toBe(true);

    const frames: Array<Record<string, unknown>> = [];
    const sink: EventSink = {
      frame: (frame) => frames.push(frame),
      error: (message, code) => frames.push({ type: "sink_error", message, code }),
      requestPermission: async () => true,
    };
    await runTurn({
      sessionId: "input-budget-block",
      providerName: provider.name,
      modelOverride: "qwen3.7-flash",
      inputBudget: 32_000,
      messages: [{ role: "user", content: "卦".repeat(30_000) }],
      allowedTools: [],
      disallowedTools: [],
      workDir: process.cwd(),
      allowBash: false,
      net: "none",
      thinking: { type: "disabled" },
    } as TurnInput, sink);

    expect(upstreamCalls).toBe(0);
    expect(frames).toContainEqual(expect.objectContaining({ type: "error", code: "input_budget" }));
  } finally {
    server.stop(true);
  }
});

test("Qwen 4xx 错误日志和用户终帧都不会记录上游回显的生辰内容", async () => {
  const sentinel = "日志敏感哨兵-乙亥年八月初八卯时";
  const server = Bun.serve({
    port: 0,
    fetch() {
      return new Response(JSON.stringify({
        code: "InvalidParameter",
        message: `prompt is too long; echoed input=${sentinel}`,
        request_id: "req_log_boundary_42",
      }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const originalConsoleLog = console.log;
  const logs: string[] = [];
  console.log = (...values: unknown[]) => {
    logs.push(values.map((value) => String(value)).join(" "));
  };
  const frames: Array<Record<string, unknown>> = [];
  try {
    const revision = currentProviderRevision() + 1;
    const provider = createProvider({
      presetId: "test",
      name: `safe-upstream-log-${server.port}`,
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
      error: (message, code) => frames.push({ type: "sink_error", message, code }),
      requestPermission: async () => true,
    };
    await runTurn({
      sessionId: "safe-upstream-log",
      providerName: provider.name,
      modelOverride: "qwen3.7-flash",
      contextWindow: 1_000_000,
      messages: [{ role: "user", content: sentinel }],
      allowedTools: [],
      disallowedTools: [],
      addDirs: [],
      workDir: process.cwd(),
      allowBash: false,
      net: "none",
      thinking: { type: "disabled" },
    } as TurnInput, sink);
  } finally {
    console.log = originalConsoleLog;
    server.stop(true);
  }

  const logText = logs.join("\n");
  expect(logText).toContain(
    "Qwen upstream HTTP 400 code=InvalidParameter request_id=req_log_boundary_42",
  );
  expect(logText).not.toContain(sentinel);
  expect(JSON.stringify(frames)).not.toContain(sentinel);
  expect(frames).toContainEqual(expect.objectContaining({ type: "error", code: "upstream" }));
});
