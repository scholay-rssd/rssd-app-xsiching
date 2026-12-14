// Agent Tool 的控制面契约：完整 artifact 随 toolEnd 回到通用存储，失败明确标错；
// 断法只读取 ToolCtx 中受信的既有 artifact，不接受模型自造盘。
import { beforeEach, expect, test } from "bun:test";

import { executeEngine } from "../server/engine.ts";
import { resetCastLedger, type AgentArtifact, type AgentGrant } from "../tools/registry.ts";
import { runTools } from "./runTools.ts";
import type { EventSink, TurnInput } from "./types.ts";

beforeEach(() => resetCastLedger());

function sinkOf() {
  const ends: { name: string; result?: string; ok?: boolean; artifact?: AgentArtifact }[] = [];
  const frames: Record<string, unknown>[] = [];
  const sink = {
    toolStart: () => {},
    toolEnd: (name: string, result?: string, ok?: boolean, artifact?: AgentArtifact) =>
      ends.push({ name, result, ok, artifact }),
    frame: (frame: Record<string, unknown>) => frames.push(frame),
    error: () => {},
    requestPermission: async () => true,
  } as unknown as EventSink;
  return { sink, ends, frames };
}

function inputOf(toolCtx: Record<string, unknown>): TurnInput {
  return { sessionId: "t", messages: [], toolCtx } as unknown as TurnInput;
}

function grant(askId: string, tool: string): AgentGrant {
  return {
    dataClass: "sensitive.birth",
    scopeId: "t",
    askId,
    allowedTools: [tool],
  };
}

test("本地排盘的完整 artifact 顺 toolEnd 回控制面，并写入本轮共享 artifacts", async () => {
  const { sink, ends } = sinkOf();
  const artifacts: Record<string, unknown>[] = [];
  await runTools(
    [{ id: "t1", name: "cast_bazi", input: { year: 1990, month: 5, day: 20, hour: 10 } }],
    inputOf({ askId: "a1", grants: [grant("a1", "cast_bazi")], artifacts }),
    sink,
  );
  expect(ends).toHaveLength(1);
  expect(ends[0].ok).toBe(true);
  const modelProjection = JSON.parse(ends[0].result!);
  expect(modelProjection.system).toBe("bazi");
  expect(modelProjection.presentation).toBeUndefined();
  expect(modelProjection.client).toBeUndefined();
  expect(ends[0].artifact?.presentation?.payload.schema_version).toBe("visual-reading.v1");
  expect(ends[0].artifact?.chart.input).toBeUndefined();
  expect(ends[0].artifact?.chart.duanfa).toBeUndefined();
  expect(ends[0].artifact?.scopeId).toBe("t");
  expect(artifacts).toHaveLength(1);
  expect(artifacts[0].artifactId).toBe(ends[0].artifact?.artifactId);
});

test("紫微大盘给模型的是可解析最小投影，完整 presentation 只走控制面", async () => {
  const { sink, ends } = sinkOf();
  const result = await runTools(
    [{ id: "t-ziwei", name: "cast_ziwei", input: {
      year: 1992, month: 3, day: 15, hour: 7, gender: "男",
    } }],
    inputOf({
      askId: "ziwei-large",
      grants: [grant("ziwei-large", "cast_ziwei")],
      artifacts: [],
    }),
    sink,
  );
  const modelText = (result[0].content as Array<{ text: string }>)[0].text;
  const projection = JSON.parse(modelText);
  expect(projection.system).toBe("ziwei");
  expect(projection.chart.palaces).toHaveLength(12);
  expect(projection.presentation).toBeUndefined();
  expect(projection.client).toBeUndefined();
  expect(ends[0].artifact?.presentation?.payload.schema_version).toBe("visual-reading.v1");
  expect(ends[0].artifact?.chart.palaces).toHaveLength(12);
});

test("缺少可信 grant 时 toolEnd 明确 ok=false，模型仍收到 is_error 结果", async () => {
  const { sink, ends } = sinkOf();
  const out = await runTools(
    [{ id: "t1", name: "cast_bazi", input: { year: 1990, month: 5, day: 20 } }],
    inputOf({ askId: "a2", artifacts: [] }),
    sink,
  );
  expect(ends[0].ok).toBe(false);
  expect(ends[0].result).toBeUndefined();
  expect(out[0].is_error).toBe(true);
});

test("六爻断法直调本地引擎，只读取 ToolCtx 已公开的可信盘", async () => {
  const prepared = await executeEngine("/liuyao/prepare", { question: "问事业" }) as {
    chart: Record<string, unknown>;
  };
  const sealed = {
    version: "agent-artifact.v1",
    artifactId: "sealed-1",
    scopeId: "t",
    kind: "divination.chart",
    system: "liuyao",
    chart: prepared.chart,
  };
  const { sink, ends } = sinkOf();
  const result = await runTools(
    [{
      id: "t1",
      name: "analyze_liuyao",
      input: { yongshen: "官鬼", chart: { primary: { name: "模型伪造盘" } } },
    }],
    inputOf({ askId: "a3", artifacts: [sealed] }),
    sink,
  );
  expect(ends[0].ok).toBe(true);
  const toolResult = JSON.parse((result[0].content as Array<{ text: string }>)[0].text);
  expect(toolResult.chart).toEqual(prepared.chart);
  expect(toolResult.duanfa.yongshen.wanted).toBe("官鬼");
});

test("八字断法必须走 analyze_bazi，不能从排盘 JSON 里读 duanfa", async () => {
  const artifacts: AgentArtifact[] = [];
  const { sink } = sinkOf();
  await runTools(
    [{ id: "c1", name: "cast_bazi", input: { year: 1990, month: 5, day: 20, hour: 10, gender: "男" } }],
    inputOf({ askId: "bazi-an", grants: [grant("bazi-an", "cast_bazi")], artifacts }),
    sink,
  );
  const { sink: analyzeSink } = sinkOf();
  const result = await runTools(
    [{ id: "a1", name: "analyze_bazi", input: {} }],
    inputOf({ askId: "bazi-an", artifacts }),
    analyzeSink,
  );
  const body = JSON.parse((result[0].content as Array<{ text: string }>)[0].text);
  expect(artifacts[0].chart.duanfa).toBeUndefined();
  expect(body.duanfa.engineVersion).toContain("bazi-duanfa");
  expect(body.duanfa.yongshen.candidates.length).toBeGreaterThan(0);
});

test("紫微断法必须走 analyze_ziwei，不能从排盘 JSON 里读 duanfa", async () => {
  const artifacts: AgentArtifact[] = [];
  const { sink } = sinkOf();
  await runTools(
    [{ id: "c1", name: "cast_ziwei", input: { year: 1990, month: 5, day: 20, hour: 10, gender: "女" } }],
    inputOf({ askId: "ziwei-an", grants: [grant("ziwei-an", "cast_ziwei")], artifacts }),
    sink,
  );
  const result = await runTools(
    [{ id: "a1", name: "analyze_ziwei", input: {} }],
    inputOf({ askId: "ziwei-an", artifacts }),
    sinkOf().sink,
  );
  const body = JSON.parse((result[0].content as Array<{ text: string }>)[0].text);
  expect(artifacts[0].chart.duanfa).toBeUndefined();
  expect(body.duanfa.engineVersion).toContain("ziwei-duanfa");
});

test("未完成仪式的 sealed artifact 只能防重摇，断法工具不可提前读取", async () => {
  const prepared = await executeEngine("/liuyao/prepare", { question: "问事业" }) as {
    chart: Record<string, unknown>;
  };
  const sealed: AgentArtifact = {
    version: "agent-artifact.v1",
    artifactId: "sealed-before-answer",
    scopeId: "t",
    kind: "divination.chart",
    system: "liuyao",
    chart: prepared.chart,
  };
  const { sink } = sinkOf();
  const result = await runTools(
    [{ id: "t-sealed", name: "analyze_liuyao", input: { yongshen: "官鬼" } }],
    inputOf({ askId: "a-sealed", artifacts: [], sealedArtifacts: [sealed] }),
    sink,
  );
  const body = JSON.parse((result[0].content as Array<{ text: string }>)[0].text);
  expect(body.error).toBe("missing_chart");
});

test("同一 tool batch 最多发出一个阻塞 ask，避免 pending 交互互相覆盖", async () => {
  const { sink, frames } = sinkOf();
  const result = await runTools(
    [
      { id: "ask-1", name: "ask_user", input: {
        kind: "meihua_numbers", method: "meihua", prompt: "请报三个数",
      } },
      { id: "ask-2", name: "ask_user", input: {
        kind: "qian_tube", method: "qiufu", prompt: "请摇签筒",
      } },
      // 让整批进入记忆写的串行分支；单 ask 约束在两种调度模式都必须成立。
      { id: "memory-after-asks", name: "remember_user_fact", input: {
        category: "偏好", content: "希望简短回答", quote: "简短回答",
      } },
    ],
    inputOf({ askId: "pending-1", userId: 1, sessionId: "t", artifacts: [] }),
    sink,
  );
  expect(frames.filter((frame) => frame.type === "ask")).toHaveLength(1);
  expect(result[0].is_error).toBe(false);
  expect(result[1].is_error).toBe(true);
  expect(result[2].is_error).toBe(true); // 未注入 backend，写入应 fail closed
});

test("长期记忆写入失败时 toolEnd 为失败，且不会给缘主虚报已经保存", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"error":"memory_disabled"}', { status: 403 })) as unknown as typeof fetch;
  try {
    const { sink, ends, frames } = sinkOf();
    const out = await runTools(
      [{ id: "memory-1", name: "remember_user_fact", input: {
        category: "事业", content: "正在创业", quote: "我正在创业",
      } }],
      inputOf({
        userId: 1,
        sessionId: "t",
        backendUrl: "http://backend.test",
      }),
      sink,
    );
    expect(out[0].is_error).toBe(true);
    expect(ends[0].ok).toBe(false);
    const failure = frames.find((frame) => frame.type === "tool_result" && frame.isError === true);
    expect(failure?.userMessage).toContain("尚未保存成功");
    expect(String(failure?.userMessage)).not.toContain("memory_disabled");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("同批长期记忆写入按顺序串行，避免读写竞态", async () => {
  const originalFetch = globalThis.fetch;
  let active = 0;
  let maxActive = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active -= 1;
    const path = new URL(String(input)).pathname;
    return new Response(JSON.stringify(path.endsWith("/facts")
      ? { ok: true, stored: true, outcome: "added", fact: { id: 1 } }
      : { ok: true, stored: true, chars: 8 }), { status: 200 });
  }) as unknown as typeof fetch;
  try {
    const { sink } = sinkOf();
    await runTools(
      [
        { id: "memory-a", name: "remember_user_fact", input: {
          category: "事业", content: "正在创业", quote: "我正在创业",
        } },
        { id: "memory-b", name: "save_conversation_recap", input: {
          summary: "本卷谈到创业。",
        } },
      ],
      inputOf({ userId: 1, sessionId: "t", backendUrl: "http://backend.test" }),
      sink,
    );
    expect(maxActive).toBe(1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
