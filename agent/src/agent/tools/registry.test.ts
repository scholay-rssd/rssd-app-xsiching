// 工具面的守门测试。这几条守的是「模型能干什么」的边界，
// 一旦松掉，产品本身就不成立（不是合规问题，是占卜可以重摇就没意义了）。
import { expect, test, beforeEach } from "bun:test";
import {
  TOOLS,
  TOOLS_BY_NAME,
  toolNames,
  resetCastLedger,
  type AgentGrant,
} from "./registry.ts";
import { buildTools } from "./toModelTools.ts";
import type { TurnInput } from "../turn/types.ts";

beforeEach(() => resetCastLedger());

function grant(scopeId: string, askId: string, tool: string): AgentGrant {
  return {
    dataClass: "sensitive.birth",
    scopeId,
    askId,
    allowedTools: [tool],
  };
}

test("论命断法是独立工具，不跟排盘混在一张盘上", () => {
  expect(toolNames()).toContain("analyze_liuyao");
  expect(toolNames()).toContain("analyze_bazi");
  expect(toolNames()).toContain("analyze_ziwei");
});

test("随机熵源只在受信 ask_user runtime：模型没有可填爻值/签号的工具", () => {
  const names = toolNames();
  expect(names).not.toContain("cast_liuyao");
  expect(names).not.toContain("cast_qiufu");
  expect(names).toContain("ask_user");
});

test("业务写入只开放列明的受控长期记忆工具，没有任意写库能力", () => {
  // 这份名单是**故意**独立于 MEMORY_TOOL_NAMES 手写一遍的：加一个能写库的工具，
  // 就必须先到这里过一道，而不是顺手 import 让守卫自动跟着放行。
  const controlledMemory = new Set([
    "read_user_archive",
    "remember_user_fact",
    "remember_user_note",
    "remember_user_relationship",
    "remember_birth_profile",
    "save_conversation_recap",
    "save_case_summary",   // 写 Conversation.reader_summary（问卦记录摘要）
    "record_prophecy",     // 写 kind=prophecy 的预言记忆，带应验印
  ]);
  for (const name of controlledMemory) expect(toolNames()).toContain(name);
  for (const name of toolNames().filter((item) => !controlledMemory.has(item))) {
    for (const banned of ["write", "save", "settle", "delete", "update_reading", "grant", "database"]) {
      expect(name).not.toContain(banned);
    }
  }
  // 也不该有文件系统/命令执行那一套（学术版带的，玄机阁一个都不要）
  for (const banned of ["Bash", "Read", "Write", "Edit", "Glob", "Grep"]) {
    expect(TOOLS_BY_NAME.has(banned)).toBe(false);
  }
});

test("记忆工具的模型 schema 不暴露受信身份与 turn claim", () => {
  for (const name of [
    "read_user_archive",
    "remember_user_fact",
    "remember_user_note",
    "remember_user_relationship",
    "remember_birth_profile",
    "save_conversation_recap",
    "save_case_summary",
    "record_prophecy",
  ]) {
    const schema = JSON.stringify(TOOLS_BY_NAME.get(name)!.input_schema);
    expect(schema).not.toContain("userId");
    expect(schema).not.toContain("user_id");
    expect(schema).not.toContain("scopeId");
    expect(schema).not.toContain("scope_id");
    expect(schema).not.toContain("askId");
    expect(schema).not.toContain("ask_id");
    expect(schema).not.toContain("turnToken");
    expect(schema).not.toContain("turn_token");
    expect(schema).not.toContain("claimToken");
    expect(schema).not.toContain("claim_token");
  }
});

test("记忆工具只用 ToolCtx 的受信身份，并按固定 camelCase wire 契约回调 backend", async () => {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; body: Record<string, unknown>; authorization: string | null }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const path = new URL(String(input)).pathname;
    calls.push({
      url: String(input),
      body: JSON.parse(String(init?.body ?? "{}")),
      authorization: headers.get("authorization"),
    });
    const response = path.endsWith("/context")
      ? { ok: true, scopeId: "conv-7", profile: null, facts: [], relationships: [], notes: [], limits: { facts: 40 } }
      : path.endsWith("/facts")
        ? { ok: true, stored: true, outcome: "replaced", fact: { id: 12 } }
        : path.endsWith("/notes")
          ? { ok: true, stored: true, outcome: "added", note: { id: 9 } }
          : path.endsWith("/relationships")
            ? { ok: true, stored: true, outcome: "added", relationship: { id: 15 } }
            : path.endsWith("/birth-profile")
              ? { ok: true, stored: true, outcome: "created-auto", profile: { id: 6 } }
              : { ok: true, stored: true, chars: 11 };
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const ctx = {
    userId: 42,
    sessionId: "conv-7",
    turnToken: "a".repeat(32),
    claimToken: "b".repeat(32),
    backendUrl: "http://backend.test",
    backendToken: "trusted-token",
  };
  let contextResult = "";
  let factResult = "";
  let noteResult = "";
  let relationshipResult = "";
  let birthResult = "";
  let recapResult = "";
  try {
    contextResult = (await TOOLS_BY_NAME.get("read_user_archive")!.run({}, ctx)).modelContent;
    factResult = (await TOOLS_BY_NAME.get("remember_user_fact")!.run({
      // Direct invocation includes spoofed fields to prove the implementation ignores
      // them even outside provider-side additionalProperties validation.
      userId: 999,
      scopeId: "attacker-scope",
      turnToken: "c".repeat(32),
      claimToken: "d".repeat(32),
      operation: "replace",
      existing_id: 12,
      category: "表达偏好",
      content: "希望回答更直白",
      quote: "以后说直白一点",
      importance: 4,
      expires_in_days: 30,
    }, ctx)).modelContent;
    noteResult = (await TOOLS_BY_NAME.get("remember_user_note")!.run({
      title: "长期项目",
      kind: "event",
      body: "缘主正在推进一个长期项目。",
      quote: "我接下来半年都在做这个项目",
      importance: 5,
    }, ctx)).modelContent;
    relationshipResult = (await TOOLS_BY_NAME.get("remember_user_relationship")!.run({
      userId: 999,
      scopeId: "attacker-scope",
      person_label: "我妈",
      relation_type: "母亲",
      quote: "我妈最近换了工作",
      closeness: 5,
    }, ctx)).modelContent;
    birthResult = (await TOOLS_BY_NAME.get("remember_birth_profile")!.run({
      userId: 999,
      scopeId: "attacker-scope",
      askId: "attacker-ask",
      label: "我的生辰",
      year: 1990,
      month: 5,
      day: 1,
      hour: 8,
      minute: 30,
      timezone: "Asia/Shanghai",
      gender: "female",
    }, {
      ...ctx,
      askId: "ask-7",
      grants: [grant("conv-7", "ask-7", "remember_birth_profile")],
    })).modelContent;
    recapResult = (await TOOLS_BY_NAME.get("save_conversation_recap")!.run({
      summary: "本卷讨论了长期项目。",
    }, ctx)).modelContent;
  } finally {
    globalThis.fetch = originalFetch;
  }

  expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
    "/api/internal/agent-memory/context",
    "/api/internal/agent-memory/facts",
    "/api/internal/agent-memory/notes",
    "/api/internal/agent-memory/relationships",
    "/api/internal/agent-memory/birth-profile",
    "/api/internal/agent-memory/recap",
  ]);
  expect(calls.every((call) => call.authorization === "Bearer trusted-token")).toBe(true);
  expect(calls.every((call) => call.body.turnToken === "a".repeat(32))).toBe(true);
  expect(calls.every((call) => call.body.claimToken === "b".repeat(32))).toBe(true);
  expect(calls[0].body).toEqual({
    userId: 42,
    scopeId: "conv-7",
    turnToken: "a".repeat(32),
    claimToken: "b".repeat(32),
  });
  expect(calls[1].body).toEqual({
    operation: "replace",
    existingId: 12,
    category: "表达偏好",
    content: "希望回答更直白",
    quote: "以后说直白一点",
    importance: 4,
    expiresInDays: 30,
    userId: 42,
    scopeId: "conv-7",
    turnToken: "a".repeat(32),
    claimToken: "b".repeat(32),
  });
  expect(calls[2].body.userId).toBe(42);
  expect(calls[2].body.scopeId).toBe("conv-7");
  expect(calls[3].body).toEqual({
    personLabel: "我妈",
    relationType: "母亲",
    quote: "我妈最近换了工作",
    closeness: 5,
    userId: 42,
    scopeId: "conv-7",
    turnToken: "a".repeat(32),
    claimToken: "b".repeat(32),
  });
  expect(calls[4].body).toEqual({
    askId: "ask-7",
    label: "我的生辰",
    isSelf: true,
    year: 1990,
    month: 5,
    day: 1,
    hour: 8,
    minute: 30,
    timezone: "Asia/Shanghai",
    gender: "女",
    userId: 42,
    scopeId: "conv-7",
    turnToken: "a".repeat(32),
    claimToken: "b".repeat(32),
  });
  expect(calls[5].body).toEqual({
    summary: "本卷讨论了长期项目。",
    userId: 42,
    scopeId: "conv-7",
    turnToken: "a".repeat(32),
    claimToken: "b".repeat(32),
  });
  expect(JSON.parse(contextResult).scopeId).toBe("conv-7");
  expect(JSON.parse(factResult)).toMatchObject({ ok: true, stored: true, outcome: "replaced" });
  expect(JSON.parse(noteResult)).toMatchObject({ ok: true, stored: true, outcome: "added" });
  expect(JSON.parse(relationshipResult)).toMatchObject({ ok: true, stored: true, outcome: "added" });
  expect(JSON.parse(birthResult)).toMatchObject({ ok: true, stored: true, outcome: "created-auto" });
  expect(JSON.parse(recapResult)).toEqual({ ok: true, stored: true, chars: 11 });
});

test("记忆工具缺受信身份或 backend 拒绝时 fail closed", async () => {
  const fact = TOOLS_BY_NAME.get("remember_user_fact")!;
  const args = { category: "事业", content: "正在创业", quote: "我正在创业" };
  await expect(fact.run(args, {
    sessionId: "conv-1", backendUrl: "http://backend.test",
  })).rejects.toThrow("trusted_context_required");
  await expect(fact.run(args, {
    userId: 1, backendUrl: "http://backend.test",
  })).rejects.toThrow("trusted_context_required");
  await expect(fact.run(args, {
    userId: 1,
    sessionId: "conv-1",
    turnToken: "a".repeat(32),
    backendUrl: "http://backend.test",
  })).rejects.toThrow("执行权凭据不完整");

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"error":"memory_disabled"}', { status: 403 })) as unknown as typeof fetch;
  try {
    await expect(fact.run(args, {
      userId: 1,
      sessionId: "conv-1",
      backendUrl: "http://backend.test",
    })).rejects.toThrow("backend_memory_failed");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("stored=false 原样交给 Agent 判断，工具痕迹不会先虚报已保存", async () => {
  const originalFetch = globalThis.fetch;
  let sent: Record<string, unknown> = {};
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body ?? "{}"));
    return new Response(JSON.stringify({
      ok: true,
      stored: false,
      outcome: "tombstone",
    }), { status: 200 });
  }) as typeof fetch;
  try {
    const fact = TOOLS_BY_NAME.get("remember_user_fact")!;
    const out = await fact.run(
      { category: "事业", content: "正在创业", quote: "我正在创业" },
      { userId: 1, sessionId: "conv-1", backendUrl: "http://backend.test" },
    );
    expect(JSON.parse(out.modelContent)).toEqual({
      ok: true,
      stored: false,
      outcome: "tombstone",
    });
    expect(fact.say?.[1]).toContain("已核对");
    expect(fact.say?.[1]).not.toMatch(/保存|收存|记住/);
    expect(sent.operation).toBe("add");
    expect(sent).not.toHaveProperty("existingId");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("记忆 backend 的畸形 200 回包也 fail closed", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"ok":true}', { status: 200 })) as unknown as typeof fetch;
  try {
    await expect(TOOLS_BY_NAME.get("remember_user_note")!.run(
      { title: "项目", kind: "event", body: "长期项目", quote: "我在做长期项目" },
      { userId: 1, sessionId: "conv-1", backendUrl: "http://backend.test" },
    )).rejects.toThrow("backend_memory_protocol");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("事实与笔记 quote 至少两个字，schema 与 runtime 使用同一边界", async () => {
  for (const name of ["remember_user_fact", "remember_user_note"]) {
    const properties = TOOLS_BY_NAME.get(name)!.input_schema.properties as Record<
      string,
      Record<string, unknown>
    >;
    expect(properties.quote.minLength).toBe(2);
  }
  const ctx = { userId: 1, sessionId: "1", backendUrl: "http://backend.test" };
  await expect(TOOLS_BY_NAME.get("remember_user_fact")!.run(
    { category: "事业", content: "创业", quote: "我" },
    ctx,
  )).rejects.toThrow("at least 2");
  await expect(TOOLS_BY_NAME.get("remember_user_note")!.run(
    { title: "项目", kind: "event", body: "长期项目", quote: "我" },
    ctx,
  )).rejects.toThrow("at least 2");
});

test("工具面是白名单：不显式列出就一个都不开", async () => {
  const base = { messages: [] } as unknown as TurnInput;
  expect(await buildTools(base)).toHaveLength(0);
  expect(await buildTools({ ...base, allowedTools: [] } as TurnInput)).toHaveLength(0);

  const only = await buildTools({ ...base, allowedTools: ["search_classics"] } as TurnInput);
  expect(only.map((t) => t.name)).toEqual(["search_classics"]);

  const memoryOnly = await buildTools({
    ...base,
    allowedTools: ["remember_user_fact", "untrusted_database_write"],
  } as TurnInput);
  expect(memoryOnly.map((t) => t.name)).toEqual(["remember_user_fact"]);
});

test("白名单里的未知名字不会凭空造出工具", async () => {
  const got = await buildTools({
    messages: [], allowedTools: ["cast_liuyao", "Bash", "search_classics"],
  } as unknown as TurnInput);
  expect(got.map((t) => t.name)).toEqual(["search_classics"]);
});

test("排盘按 askId 幂等：同一次 ask 重复调回同一个盘（结构性防重摇）", async () => {
  const tool = TOOLS_BY_NAME.get("cast_meihua")!;
  const ctx = { askId: "ask-1", artifacts: [] };
  const a = await tool.run({ a: 3, b: 7 }, ctx);
  const b = await tool.run({ a: 9, b: 9 }, ctx); // 换了入参也不该换盘
  expect(a).toBe(b);

  // 无会话时 askId 就是 scope：新 ask 才允许新盘（测试/兼容兜底）。
  const c = await tool.run({ a: 9, b: 9 }, { askId: "ask-2", artifacts: [] });
  expect(c).not.toBe(a);
  expect(c.artifact?.artifactId).not.toBe(a.artifact?.artifactId);
  expect(JSON.parse(c.modelContent).presentation).toBeUndefined();
});

test("排盘账本优先 sessionId：一卷一盘，换 ask 或换副本都不得重摇", async () => {
  const tool = TOOLS_BY_NAME.get("cast_meihua")!;
  const first = await tool.run(
    { a: 3, b: 7 },
    { sessionId: "conv-1", askId: "ask-1", artifacts: [] },
  );
  const sameVolume = await tool.run(
    { a: 9, b: 9 },
    { sessionId: "conv-1", askId: "ask-2", artifacts: [] },
  );
  expect(sameVolume.artifact?.artifactId).toBe(first.artifact?.artifactId);

  resetCastLedger();
  const otherReplica = await tool.run(
    { a: 1, b: 1 },
    { sessionId: "conv-1", askId: "ask-3", artifacts: [first.artifact!] },
  );
  expect(otherReplica.artifact?.artifactId).toBe(first.artifact?.artifactId);

  const otherVolume = await tool.run(
    { a: 3, b: 7 },
    { sessionId: "conv-2", askId: "ask-1", artifacts: [] },
  );
  expect(otherVolume.artifact?.artifactId).not.toBe(first.artifact?.artifactId);
});

test("账本只记成功的那一盘：报错回包不入账，模型还能在本轮内改入参重试", async () => {
  const tool = TOOLS_BY_NAME.get("cast_cezi")!;
  const ctx = { askId: "ask-retry", artifacts: [] };
  await expect(tool.run({}, ctx)).rejects.toThrow("invalid_input");

  // 同一轮修正后会真的重算；失败结果没有污染账本。
  const good = await tool.run({ char: "明", upper: "日", lower: "月" }, ctx);
  expect(good.artifact?.system).toBe("cezi");

  // 成功之后才进入幂等账本。
  const again = await tool.run({ char: "家" }, ctx);
  expect(again).toBe(good);
});

test("幂等账本有界：executor 是常驻进程，不封顶就是一条慢性泄漏", async () => {
  const tool = TOOLS_BY_NAME.get("cast_meihua")!;
  const first = await tool.run({ a: 1, b: 1 }, { askId: "ask-0" });

  for (let i = 1; i <= 600; i++) {
    await tool.run({ a: 1, b: 1 }, { askId: `ask-${i}` });
  }
  const replayed = await tool.run({ a: 1, b: 1 }, { askId: "ask-0" });
  expect(replayed).not.toBe(first);

  const recent = await tool.run({ a: 2, b: 2 }, { askId: "ask-600" });
  const again = await tool.run({ a: 3, b: 3 }, { askId: "ask-600" });
  expect(again).toBe(recent);
});

test("随机仪式只把等待状态给模型，完整盘经 state 交控制面且并发只抽一次", async () => {
  const tool = TOOLS_BY_NAME.get("ask_user")!;
  const frames: Record<string, unknown>[] = [];
  const ctx = {
    askId: "ritual-1", sessionId: "conv-1", artifacts: [],
    emit: (frame: Record<string, unknown>) => frames.push(frame),
  };
  const [a, b] = await Promise.all([
    tool.run({ kind: "liuyao_shake", prompt: "请摇六次", topic: "问事业" }, ctx),
    tool.run({ kind: "liuyao_shake", prompt: "请摇六次", topic: "问事业" }, ctx),
  ]);
  expect(a.modelContent).not.toContain("chart");
  expect(a.modelContent).not.toContain("lines");
  expect(b.modelContent).not.toContain("chart");
  expect(a.artifact).toBeUndefined();
  const artifacts = frames.map((frame) =>
    ((frame.state as Record<string, unknown>).artifacts as Record<string, unknown>[])[0]);
  expect(artifacts[0].artifactId).toBe(artifacts[1].artifactId);
  expect(artifacts[0].scopeId).toBe("conv-1");
  expect(((frames[0].client as Record<string, unknown>).lines as unknown[])).toHaveLength(6);
  expect((artifacts[0].presentation as Record<string, unknown>).payload).toBeTruthy();
});

test("随机仪式缺可信 scope 时 fail closed，且不复用其它 scope 的密封盘", async () => {
  const tool = TOOLS_BY_NAME.get("ask_user")!;
  await expect(tool.run(
    { kind: "qian_tube", prompt: "请摇签" },
    { artifacts: [], emit: () => {} },
  )).rejects.toThrow("missing_scope");

  const oldFrames: Record<string, unknown>[] = [];
  await tool.run(
    { kind: "qian_tube", prompt: "请摇签" },
    { sessionId: "old-scope", artifacts: [], emit: (frame) => oldFrames.push(frame) },
  );
  const oldArtifact = ((oldFrames[0].state as Record<string, unknown>).artifacts as Record<string, unknown>[])[0];
  const newFrames: Record<string, unknown>[] = [];
  await tool.run(
    { kind: "qian_tube", prompt: "请摇签" },
    { sessionId: "new-scope", artifacts: [oldArtifact as never], emit: (frame) => newFrames.push(frame) },
  );
  const newArtifact = ((newFrames[0].state as Record<string, unknown>).artifacts as Record<string, unknown>[])[0];
  expect(newArtifact.scopeId).toBe("new-scope");
  expect(newArtifact.artifactId).not.toBe(oldArtifact.artifactId);
});

test("同 scope 的 sealed artifact 仅供 ask_user 防重摇复用", async () => {
  const tool = TOOLS_BY_NAME.get("ask_user")!;
  const firstFrames: Record<string, unknown>[] = [];
  await tool.run(
    { kind: "qian_tube", method: "qiufu", prompt: "请摇签" },
    { sessionId: "sealed-scope", artifacts: [], emit: (frame) => firstFrames.push(frame) },
  );
  const sealed = ((firstFrames[0].state as Record<string, unknown>).artifacts as never[])[0];
  resetCastLedger(); // 模拟 executor 重启，只留下 backend 回放的密封事实。

  const replayFrames: Record<string, unknown>[] = [];
  await tool.run(
    { kind: "qian_tube", method: "qiufu", prompt: "请摇签" },
    {
      sessionId: "sealed-scope",
      artifacts: [],
      sealedArtifacts: [sealed],
      emit: (frame) => replayFrames.push(frame),
    },
  );
  const replayed = ((replayFrames[0].state as Record<string, unknown>).artifacts as Record<string, unknown>[])[0];
  expect(replayed.artifactId).toBe((sealed as Record<string, unknown>).artifactId);
  expect(replayFrames[0].replayed).toBe(true);
});

test("生辰类排盘必须持有 backend 由已对号 consent 签出的通用 grant", async () => {
  const tool = TOOLS_BY_NAME.get("cast_bazi")!;
  await expect(tool.run({ year: 1990, month: 5, day: 1 }, { askId: "no-grant" }))
    .rejects.toThrow("consent_required");
  const out = await tool.run(
    { year: 1990, month: 5, day: 1, hour: 10 },
    { askId: "with-grant", grants: [grant("with-grant", "with-grant", "cast_bazi")] },
  );
  expect(out.artifact?.chart.input).toBeUndefined();
  // 生辰原样回声不留：input 整个删、trueSolar 只剩两个布尔——
  // 经度、真太阳日期、归日后取的那一日都是生辰信息，不进盘面。
  expect(Object.keys(out.artifact?.chart.trueSolar as Record<string, unknown>).sort())
    .toEqual(["longitudeProvided", "shiftedDay"]);
  expect((out.artifact?.chart.trueSolar as Record<string, unknown>).longitudeProvided).toBe(false);
});

test("八字与紫微的 schema 必须收同一套时间入参，否则两术在工具这一层又分成两条轴", () => {
  // 引擎里两术已经共用一条真太阳时轴了，但模型只能填 schema 里有的字段：
  // cast_ziwei 从前没有 minute/longitude，于是同一份生辰、同一次问卦，
  // 八字按缘主报的出生地算、斗数只能按 120°E 估——「一校一不校」换了个楼层又长回来。
  const props = (name: string) =>
    Object.keys(((TOOLS_BY_NAME.get(name)!.input_schema as Record<string, unknown>)
      .properties as Record<string, unknown>));
  for (const key of ["year", "month", "day", "hour", "minute", "longitude"]) {
    expect(props("cast_bazi")).toContain(key);
    expect(props("cast_ziwei")).toContain(key);
  }
  for (const name of ["cast_bazi", "cast_ziwei"]) {
    expect(TOOLS_BY_NAME.get(name)!.input_schema.required).toContain("hour");
  }
});

test("八字与紫微缺时辰都明确失败，绝不静默补成午时，修正后同轮仍可重试", async () => {
  for (const system of ["bazi", "ziwei"] as const) {
    const askId = `unknown-hour-${system}`;
    const tool = TOOLS_BY_NAME.get(`cast_${system}`)!;
    const ctx = {
      askId,
      artifacts: [],
      grants: [grant(askId, askId, `cast_${system}`)],
    };
    await expect(tool.run(
      { year: 1990, month: 5, day: 1, gender: "male" },
      ctx,
    )).rejects.toThrow(/invalid_input:.*时辰/);
    await expect(tool.run(
      { year: 1990, month: 5, day: 1, hour: "未知", gender: "male" },
      ctx,
    )).rejects.toThrow(/invalid_input:.*时辰/);

    const fixed = await tool.run(
      { year: 1990, month: 5, day: 1, hour: 12, gender: "male" },
      ctx,
    );
    expect(fixed.artifact?.system).toBe(system);
  }
});

test("表单 male/female 与中文男/女在工具边界归一化，未知性别不猜方向", async () => {
  const bazi = TOOLS_BY_NAME.get("cast_bazi")!;
  const cases = [
    ["male", "顺排"], ["男", "顺排"], ["female", "逆排"], ["女", "逆排"],
  ] as const;
  for (const [gender, direction] of cases) {
    const askId = `gender-${gender}`;
    const out = await bazi.run(
      { year: 1990, month: 5, day: 20, hour: 10, gender },
      { askId, grants: [grant(askId, askId, "cast_bazi")], artifacts: [] },
    );
    expect((out.artifact!.chart.dayun as Record<string, unknown>).direction).toBe(direction);
  }

  const askId = "gender-unknown";
  const unknown = await bazi.run(
    { year: 1990, month: 5, day: 20, hour: 10, gender: "unknown" },
    { askId, grants: [grant(askId, askId, "cast_bazi")], artifacts: [] },
  );
  expect((unknown.artifact!.chart.dayun as Record<string, unknown>).direction).toBeNull();
  expect((unknown.artifact!.chart.dayun as Record<string, unknown>).dayun).toEqual([]);
});

test("黄历空 date 取 Agent 本地今日，显式日期按公历原值且拒绝无效日期", async () => {
  const localDate = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const before = localDate();
  const today = await TOOLS_BY_NAME.get("cast_huangli")!.run({}, { askId: "huangli-today" });
  const after = localDate();
  expect([before, after]).toContain(String(today.artifact!.chart.date));

  const explicit = await TOOLS_BY_NAME.get("cast_huangli")!.run(
    { date: "2026-08-26" },
    { askId: "huangli-explicit" },
  );
  expect(explicit.artifact!.chart.date).toBe("2026-08-26");
  await expect(TOOLS_BY_NAME.get("cast_huangli")!.run(
    { date: "2026-02-30" },
    { askId: "huangli-invalid" },
  )).rejects.toThrow("invalid_input");
});

test("同一份生辰走两个排盘工具：时支必须一致，报了出生地也一样", async () => {
  // 守的是上一条的实际后果。1990-05-01 07:20 生于乌鲁木齐(87.62°E)：
  // 真太阳时把钟点推早约 129 分，八字时支落卯；斗数若拿不到经度会停在辰，
  // 命宫、身宫、五行局、整张星盘跟着挪一格。
  const shiZhi = async (system: string, args: Record<string, unknown>) => {
    const askId = `axis-${system}-${JSON.stringify(args)}`;
    const out = await TOOLS_BY_NAME.get(`cast_${system}`)!.run(args, {
      askId,
      grants: [grant(askId, askId, `cast_${system}`)],
    });
    const chart = out.artifact!.chart as Record<string, any>;
    return system === "bazi"
      ? (chart.pillars as any[]).find((p) => p.name === "时柱").zhi
      : chart.hourZhi;
  };
  for (const longitude of [undefined, 87.62, 104.07, 126.64]) {
    const args = { year: 1990, month: 5, day: 1, hour: 7, minute: 20, ...(longitude === undefined ? {} : { longitude }) };
    expect(await shiZhi("ziwei", args)).toBe(await shiZhi("bazi", args));
  }
});

test("敏感 grant 同时绑定 scope、ask 与具体工具，不能横向挪用", async () => {
  const bazi = TOOLS_BY_NAME.get("cast_bazi")!;
  const ctx = {
    sessionId: "conv-1",
    askId: "ask-1",
    grants: [grant("conv-1", "ask-1", "cast_ziwei")],
  };
  await expect(bazi.run({ year: 1990, month: 5, day: 1 }, ctx))
    .rejects.toThrow("consent_required");

  ctx.grants = [grant("conv-2", "ask-1", "cast_bazi")];
  await expect(bazi.run({ year: 1990, month: 5, day: 1 }, ctx))
    .rejects.toThrow("consent_required");

  ctx.grants = [grant("conv-1", "another-ask", "cast_bazi")];
  await expect(bazi.run({ year: 1990, month: 5, day: 1 }, ctx))
    .rejects.toThrow("consent_required");
});

test("生辰归档只能使用同一 birth_form 签出的 scope、ask 与工具授权", async () => {
  const birth = TOOLS_BY_NAME.get("remember_birth_profile")!;
  const args = { year: 1990, month: 5, day: 1 };
  await expect(birth.run(args, {
    userId: 1,
    sessionId: "conv-1",
    askId: "ask-1",
    backendUrl: "http://backend.test",
    grants: [grant("conv-1", "ask-1", "cast_bazi")],
  })).rejects.toThrow("consent_required");
  await expect(birth.run(args, {
    userId: 1,
    sessionId: "conv-1",
    askId: "ask-2",
    backendUrl: "http://backend.test",
    grants: [grant("conv-1", "ask-1", "remember_birth_profile")],
  })).rejects.toThrow("consent_required");
});

test("敏感资料 ask 明确声明精确工具白名单及账号归档语义", async () => {
  const tool = TOOLS_BY_NAME.get("ask_user")!;
  const frames: Record<string, unknown>[] = [];
  await tool.run(
    { kind: "birth_form", method: "bazi", prompt: "请报生辰" },
    { sessionId: "conv-1", askId: "ask-1", emit: (frame) => frames.push(frame) },
  );
  const policy = frames[0].policy as Record<string, unknown>;
  expect(policy.allowedTools).toEqual(["cast_bazi", "remember_birth_profile"]);
  expect(policy.retention).toBe("encrypted-account-archive-or-ephemeral-guest");
  expect(String(policy.consentMessage)).toContain("登录账号");
  expect(String(policy.consentMessage)).toContain("加密关联");
  expect(String(policy.consentMessage)).toContain("访客资料仅用于当前轮");

  await expect(tool.run(
    { kind: "birth_form", method: "fengshui", prompt: "请报生辰" },
    { sessionId: "conv-1", askId: "ask-2", emit: () => {} },
  )).rejects.toThrow("invalid_interaction");
});

test("每个工具都有 schema 且禁止模型自造字段", () => {
  for (const t of TOOLS) {
    expect(t.input_schema.type).toBe("object");
    expect(t.input_schema.additionalProperties).toBe(false);
    expect(t.description.length).toBeGreaterThan(10);
  }
});

test("每个会花时间的工具都自带说给缘主听的两句话", () => {
  // 漏登记不会报错，只会在缘主屏幕上留一段空白（奇门/六壬/测字都这么漏过）。
  // 从前这张表在 backend 仓里，加工具的人在这个仓——两个仓的两件事，必漏。
  // 写在工具定义上，加工具的人躲不开；这条测试把「忘了写」变成会报错的事。
  for (const t of TOOLS) {
    if (t.name === "offer_choices") continue; // 瞬时动作，明确不报（见定义处注释）
    expect(t.say, `${t.name} 没写 say —— 缘主等它的那几秒屏幕上会是空的`).toBeTruthy();
    expect(t.say!.length).toBe(2);
    for (const line of t.say!) expect(line.trim().length).toBeGreaterThan(0);
  }
});

test("痕迹里不许漏出内部名字", () => {
  // 「cast_bazi」「Skill」这种名字出现在缘主的手记上，就是把内部实现摊给他看。
  for (const t of TOOLS) {
    for (const line of t.say ?? []) {
      expect(line).not.toContain(t.name);
      expect(line).not.toMatch(/[A-Za-z_]{3,}/);
    }
  }
});
