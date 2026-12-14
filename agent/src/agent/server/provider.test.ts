import { describe, expect, test } from "bun:test";

import { handleAgentHTTP } from "./http.ts";

function headers(): Record<string, string> {
  const token = process.env.EXECUTOR_AUTH_TOKEN;
  return {
    "content-type": "application/json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

function request(path: string, method = "GET", body?: unknown): Promise<Response> {
  return handleAgentHTTP(new Request(`http://agent${path}`, {
    method,
    headers: headers(),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
}

const MODEL = "qwen3.7-flash";

describe("Qwen provider control-plane boundary", () => {
  test("POST/PUT/GET 全部脱敏密钥，deactivate 撤销活跃路由", async () => {
    const before = await request("/api/providers");
    const revision = Number(JSON.parse(await before.text()).revision ?? -1) + 1;
    const secret = "sk-qwen-never-return-this";
    const created = await request("/api/providers", "POST", {
      presetId: "test-qwen",
      name: `qwen-provider-${Date.now()}`,
      apiKey: secret,
      baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai",
      authStrategy: "auth_token",
      revision,
      model: MODEL,
    });
    expect(created.status).toBe(200);
    const createdText = await created.text();
    expect(createdText).not.toContain(secret);
    const provider = JSON.parse(createdText).provider as { id: string; apiKey: string };
    expect(provider.apiKey).toBe("***redacted***");

    const updatedRevision = revision + 1;
    const updated = await request(`/api/providers/${provider.id}`, "PUT", {
      notes: "still qwen",
      revision: updatedRevision,
    });
    expect(updated.status).toBe(200);
    const updatedText = await updated.text();
    expect(updatedText).not.toContain(secret);
    expect(JSON.parse(updatedText).provider.apiKey).toBe("***redacted***");

    expect((await request(`/api/providers/${provider.id}/activate`, "POST", {
      revision: updatedRevision,
    })).status).toBe(200);
    expect((await request("/api/providers/deactivate", "POST", {
      revision: updatedRevision + 1,
    })).status).toBe(200);
    expect((await request(`/api/providers/${provider.id}`, "PUT", {
      notes: "stale must not revive",
      revision: updatedRevision,
    })).status).toBe(409);
    expect((await request(`/api/providers/${provider.id}/activate`, "POST", {
      revision: updatedRevision,
    })).status).toBe(409);
    const bypass = await request("/api/complete", "POST", {
      providerId: "xuanji",
      model: "qwen3.7-flash",
      messages: [{ role: "user", content: "must stay disabled" }],
    });
    expect(bypass.status).toBe(422);
    const listedText = await (await request("/api/providers")).text();
    expect(listedText).not.toContain(secret);
    expect(JSON.parse(listedText).activeId).toBeNull();
    expect(JSON.parse(listedText).revision).toBe(updatedRevision + 1);
  });

  test("端点仍然锁死，模型名却是后台可填的一项", async () => {
    const badEndpoint = await request("/api/providers", "POST", {
      name: "bad-endpoint",
      apiKey: "sk-not-routed",
      baseUrl: "https://example.com/v1",
      apiFormat: "openai",
      model: MODEL,
    });
    expect(badEndpoint.status).toBe(422);

    for (const baseUrl of [
      "https://evil.aliyuncs.com/compatible-mode/v1",
      "https://bucket.oss-ap-southeast-1.aliyuncs.com/compatible-mode/v1",
      "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/prefix/compatible-mode/v1",
    ]) {
      const response = await request("/api/providers", "POST", {
        name: `bad-host-${Date.now()}`,
        apiKey: "sk-not-routed",
        baseUrl,
        apiFormat: "openai",
        model: MODEL,
      });
      expect(response.status).toBe(422);
    }

    // 模型名空着仍然是配置错误——那意味着后台那一格没填。
    const blankModel = await request("/api/providers", "POST", {
      name: "blank-model",
      apiKey: "sk-not-routed",
      baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai",
      model: "  ",
    });
    expect(blankModel.status).toBe(422);
    expect(JSON.parse(await blankModel.text()).message).toContain("a Qwen model name is required");

    // 但换成别的千问模型名要收下。Agent 不再持有型号白名单：出一版新 flash
    // 就得改代码发版才能用，那不是安全，是把运营决策焊死在镜像里。
    const revision = Number(JSON.parse(await (await request("/api/providers")).text()).revision ?? 0) + 1;
    const otherModel = "qwen3.7-plus";
    const accepted = await request("/api/providers", "POST", {
      name: `other-qwen-${Date.now()}`,
      apiKey: "sk-not-routed",
      baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai",
      revision,
      model: otherModel,
    });
    expect(accepted.status).toBe(200);
    expect(JSON.parse(await accepted.text()).provider.model).toBe(otherModel);

    // 收下之后不激活，所以调用面仍然没有 active provider——报的是「没配」，
    // 不该再报「模型不对」。这条断言守的就是那句硬拒绝确实被删干净了。
    const complete = await request("/api/complete", "POST", {
      model: otherModel,
      messages: [{ role: "user", content: "hi" }],
    });
    expect(complete.status).toBe(502);
    // 正向断言错误码，而不是「不含某句已经不存在的英文」——后者只有在有人
    // 原样重敲那句话时才会红，等于没测。
    expect(JSON.parse(await complete.text()).error).toBe("upstream_error");
  });

  test("思考、缓存、并行工具、视觉像素不再从控制面下发", async () => {
    // 旧 backend 还会在 payload 里推 qwen 那一组运行参数。收下、忽略、不报错：
    // 滚动发布时新 agent 先于新 backend 上线，为一个即将消失的字段回 422，
    // 换来的是道长在那个窗口里彻底开不了口。
    const revision = Number(JSON.parse(await (await request("/api/providers")).text()).revision ?? 0) + 1;
    const created = await request("/api/providers", "POST", {
      name: `legacy-qwen-opts-${Date.now()}`,
      apiKey: "sk-not-routed",
      baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai",
      revision,
      model: MODEL,
      qwen: {
        explicitCache: false,
        parallelToolCalls: false,
        toolStream: true,
        visionMaxPixels: 65_536,
        visionHighResolution: true,
        maxCompletionTokens: 512,
      },
    });
    expect(created.status).toBe(200);
    // 收下 ≠ 存下：这一组不进 ProviderConfig，运行时只认 config/qwenPolicy.ts。
    expect(JSON.parse(await created.text()).provider).not.toHaveProperty("qwen");
  });

  test("/api/turn/stream 的软窗：调用方只能往小压，缺省用应用策略", async () => {
    // 这条从前是 grep 型：读 http.ts 源码找字面串。把调用换个行它就红，
    // 而真把 contextWindow 在别处覆盖掉它反而看不见——对排版敏感、对行为不敏感。
    // 现在断言 turnBudgets 的返回值。
    const { turnBudgets } = await import("./http.ts");

    // 缺省 = 应用策略（200K = 输入 167,232 + 输出 32,768）。
    expect(turnBudgets({})).toEqual({ contextWindow: 200_000, inputBudget: 167_232 });

    // 显式大值被压回策略值——不这样的话 inputBudget 就是 turnLoop 主动压缩墙
    // 唯一阈值来源上的一个后门，抬上去四道墙一起失效、账单按接近 1M 档走。
    expect(turnBudgets({ contextWindow: 1_000_000, inputBudget: 991_808 }))
      .toEqual({ contextWindow: 200_000, inputBudget: 167_232 });

    // 显式小值原样生效（保守是允许的）。
    expect(turnBudgets({ contextWindow: 120_000, inputBudget: 32_768 }))
      .toEqual({ contextWindow: 120_000, inputBudget: 32_768 });

    // 0 / 负数 / 非数都落回策略值。
    expect(turnBudgets({ contextWindow: 0, inputBudget: -1 }))
      .toEqual({ contextWindow: 200_000, inputBudget: 167_232 });
  });

  test("模型名形状在三条路径上都校验，不是只在 backend 那头", async () => {
    // 从前 body.model 三条路径全裸奔：任意字符串一路落到上游请求的 model 字段，
    // 可指向任意百炼模型，账单与后台配置脱钩且不留痕。backend 那道校验挡不住
    // 直接打 agent 的调用方——两头都要管。
    const bad = "Qwen 3.7 Flash/../etc";

    const push = await request("/api/providers", "POST", {
      name: `bad-shape-${Date.now()}`,
      apiKey: "sk-not-routed", baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai", model: bad,
    });
    expect(push.status).toBe(422);

    const complete = await request("/api/complete", "POST", {
      model: bad, messages: [{ role: "user", content: "hi" }],
    });
    expect(complete.status).toBe(422);
    expect(await complete.text()).toContain("invalid_model_name");

    // 开 SSE 之前就该拒，而不是进流里再报错。
    const turn = await request("/api/turn/stream", "POST", {
      model: bad, messages: [{ role: "user", content: "hi" }],
    });
    expect(turn.status).toBe(422);
    expect(await turn.text()).toContain("invalid_model_name");

    // 合法的新型号照收：形状校验不是白名单。
    for (const good of ["qwen3.7-flash", "qwen3.7-plus", "qwen3.9-flash-2027-01-01"]) {
      const ok = await request("/api/complete", "POST", {
        model: good, messages: [{ role: "user", content: "hi" }],
      });
      expect(ok.status).not.toBe(422);
    }
  });

  test("滚动发布：新旧两种模型 wire 形状都收得下", async () => {
    // 四个 tier 别名退休了，但 backend 镜像不会和 agent 同一秒上线。
    let base = Number(JSON.parse(await (await request("/api/providers")).text()).revision ?? 0);
    const legacy = await request("/api/providers", "POST", {
      name: `legacy-shape-${Date.now()}`,
      apiKey: "sk-not-routed", baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai", revision: base + 1,
      models: { main: "qwen3.7-plus", haiku: "qwen3.7-plus",
                sonnet: "qwen3.7-plus", opus: "qwen3.7-plus" },
    });
    expect(legacy.status).toBe(200);
    const legacyProvider = JSON.parse(await legacy.text()).provider;
    expect(legacyProvider.model).toBe("qwen3.7-plus");
    // 收下 ≠ 存下：内存里只留单数 model。
    expect(legacyProvider).not.toHaveProperty("models");

    // 两个都给时以 model 为准。
    base = Number(JSON.parse(await (await request("/api/providers")).text()).revision ?? 0);
    const modern = await request("/api/providers", "POST", {
      name: `modern-shape-${Date.now()}`,
      apiKey: "sk-not-routed", baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai", revision: base + 1,
      model: "qwen3.7-flash",
      models: { main: "stale-should-lose", haiku: "x", sonnet: "x", opus: "x" },
    });
    expect(modern.status).toBe(200);
    expect(JSON.parse(await modern.text()).provider.model).toBe("qwen3.7-flash");

    // 两个都没给 = 没填模型名。
    base = Number(JSON.parse(await (await request("/api/providers")).text()).revision ?? 0);
    const blank = await request("/api/providers", "POST", {
      name: `no-model-${Date.now()}`,
      apiKey: "sk-not-routed", baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai", revision: base + 1,
    });
    expect(blank.status).toBe(422);
    expect(JSON.parse(await blank.text()).message).toContain("a Qwen model name is required");
  });

  test("resolveModel 真的返回活跃 provider 的模型名", async () => {
    // 重构 B 的核心函数此前**零覆盖**：把它改成返回写死的错型号，194 条单测全绿——
    // 所有 model 相关断言都止步于控制面回显，没有一条摸到「实际打给上游的是哪个模型」。
    const store = await import("../config/providerStore.ts");
    const { resolveModel } = await import("../config/models.ts");
    const model = "qwen3.7-plus";
    const base = Number(JSON.parse(await (await request("/api/providers")).text()).revision ?? 0);
    const wire = {
      presetId: "xuanji", name: `resolve-${Date.now()}`,
      apiKey: "sk-not-routed", baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai", authStrategy: "auth_token",
      revision: base + 1, model,
    };
    expect(store.acceptProviderConfigRevision(wire)).toBe(true);
    const created = store.createProvider(wire);
    expect(store.activateProvider(created.id, base + 1)).toBe(true);
    expect(resolveModel()).toBe(model);
  });

  test("紧急停用之后，惰性补拉既不空转、也不把停用悄悄撤销", async () => {
    const store = await import("../config/providerStore.ts");
    const base = Number(JSON.parse(await (await request("/api/providers")).text()).revision ?? 0);
    const created = store.createProvider({
      presetId: "xuanji", name: `heal-${Date.now()}`,
      apiKey: "sk-not-routed", baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai", authStrategy: "auth_token",
      revision: base + 1, model: "qwen3.7-flash",
    });
    expect(store.acceptProviderConfigRevision({ ...created, revision: base + 1 })).toBe(true);
    expect(store.activateProvider(created.id, base + 1)).toBe(true);

    // deactivateProvider 只把 activeId 置空，**条目仍留在数组里**——
    // 早退条件从前写的是 providers.length > 0，于是补拉在第一行就返回了。
    expect(store.deactivateProvider(base + 2)).toBe(true);
    expect(store.getActive()).toBeNull();

    const realFetch = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push(String(input));
      return realFetch(input as never, init);
    }) as typeof fetch;
    const prevBase = process.env.BACKEND_INTERNAL_URL;
    process.env.BACKEND_INTERNAL_URL = "http://backend-should-not-be-called.invalid";
    try {
      // 人为停用不许自愈：一次惰性补拉不该把管理员的明确意图悄悄撤销。
      store.resetHydrateThrottle();
      expect(await store.hydrateFromBackend()).toBe(false);
      expect(calls.filter((u) => u.includes("provider-config"))).toEqual([]);
      expect(store.getActive()).toBeNull();
    } finally {
      globalThis.fetch = realFetch;
      store.resetHydrateThrottle();
      if (prevBase === undefined) delete process.env.BACKEND_INTERNAL_URL;
      else process.env.BACKEND_INTERNAL_URL = prevBase;
    }
  });

  test("补拉的正向路径：冷启动拉得到、按名复用不产生第二条同名 provider", async () => {
    const store = await import("../config/providerStore.ts");
    const name = `hydrated-${Date.now()}`;
    const wire = (revision: number) => ({
      presetId: "xuanji", name,
      apiKey: "sk-not-routed", baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai", authStrategy: "auth_token",
      revision, model: "qwen3.7-flash",
    });
    const realFetch = globalThis.fetch;
    const prevBase = process.env.BACKEND_INTERNAL_URL;
    process.env.BACKEND_INTERNAL_URL = "http://backend.test";
    let body: unknown = null;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    try {
      const base = Number(JSON.parse(await (await request("/api/providers")).text()).revision ?? 0);

      // ① 拉得到，且真的激活了。先把 intent 拨回 provider：同文件前一条以停用收尾。
      expect(store.acceptProviderConfigRevision(wire(base + 1))).toBe(true);
      store.resetHydrateThrottle();
      body = { providers: [wire(base + 1)], activeName: name };
      expect(await store.hydrateFromBackend()).toBe(true);
      expect(store.getActive()?.name).toBe(name);
      const firstId = store.getActive()!.id;

      // ② 再拉一次——按名复用，不许冒出第二条同名 provider。
      //    无脑 createProvider 会追加一条，而 activeId 指向谁取决于谁后到，
      //    正是线上 prov_1/prov_2 并存那个老问题。
      store.deactivateProvider(base + 2);
      expect(store.acceptProviderConfigRevision(wire(base + 3))).toBe(true);
      store.resetHydrateThrottle();
      body = { providers: [wire(base + 3)], activeName: name };
      expect(await store.hydrateFromBackend()).toBe(true);
      const sameName = store.listProviders().providers.filter((x) => x.name === name);
      expect(sameName.length).toBe(1);
      expect(sameName[0]!.id).toBe(firstId);

      // ③ notes 指纹漂移：内存里那条带 notes，而 backend 的 payload 从不带。
      //    整条替换才能让指纹对上；只打补丁的话 activateProvider 会静默返回 false，
      //    表现是 hydrate 返回 true、日志说「已拉取」、getActive() 却是 null。
      store.updateProvider(firstId, { notes: "手工加的备注" });
      store.deactivateProvider(base + 4);
      expect(store.acceptProviderConfigRevision(wire(base + 5))).toBe(true);
      store.resetHydrateThrottle();
      body = { providers: [wire(base + 5)], activeName: name };
      expect(await store.hydrateFromBackend()).toBe(true);
      expect(store.getActive()?.id).toBe(firstId);
      expect(store.getActive()?.notes).toBeUndefined();
    } finally {
      globalThis.fetch = realFetch;
      store.resetHydrateThrottle();
      if (prevBase === undefined) delete process.env.BACKEND_INTERNAL_URL;
      else process.env.BACKEND_INTERNAL_URL = prevBase;
    }
  });

  test("补拉在途去重 + 失败冷却，不让每一轮都发一次 10 秒外呼", async () => {
    // 早退条件从 providers.length>0 换成 getActive() 之后，「有条目、没 active、
    // 又不是人为停用」这一态下，每个 /api/turn/stream 都会同步阻塞地发一次
    // 带 10s 超时的 fetch。backend 宕机时 N 个并发会话 = N 个并发外呼 + 各等 10 秒。
    const store = await import("../config/providerStore.ts");
    const realFetch = globalThis.fetch;
    const prevBase = process.env.BACKEND_INTERNAL_URL;
    process.env.BACKEND_INTERNAL_URL = "http://backend.test";
    let fetches = 0;
    globalThis.fetch = (async () => {
      fetches += 1;
      await Bun.sleep(20);
      return new Response("{}", { status: 500 });
    }) as unknown as typeof fetch;
    try {
      store.deactivateProvider(9_000_000);
      store.acceptProviderConfigRevision({
        presetId: "x", name: "throttle", apiKey: "k", baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
        apiFormat: "openai", authStrategy: "auth_token",
        revision: 9_000_001, model: "qwen3.7-flash",
      });
      store.resetHydrateThrottle();

      // 三个并发只该打出一次外呼。
      await Promise.all([
        store.hydrateFromBackend(), store.hydrateFromBackend(), store.hydrateFromBackend(),
      ]);
      expect(fetches).toBe(1);

      // 失败之后进入冷却，紧接着的调用不再外呼。
      await store.hydrateFromBackend();
      expect(fetches).toBe(1);
    } finally {
      globalThis.fetch = realFetch;
      store.resetHydrateThrottle();
      if (prevBase === undefined) delete process.env.BACKEND_INTERNAL_URL;
      else process.env.BACKEND_INTERNAL_URL = prevBase;
    }
  });

  test("旧模型形状 push 收得下、pull 也必须收得下——两条路一份协议", async () => {
    // 兼容分支从前只装在 push 一条路上：pull 直接把原始 payload 丢给
    // qwenProviderProblem，而它硬要 model 非空。于是同一份旧配置 push 进得来、
    // pull 进不来。而 pull 正是「agent 单独重启时自愈」那条路——旧 backend 最可能
    // 还在跑的恰恰就是那个场景，兼容做在了用不上的那一边。
    // routers/internal.py 的 docstring 也写着「Push / Pull 不维护两份协议」。
    const store = await import("../config/providerStore.ts");
    expect(store.wireModelName({
      models: { main: "qwen3.7-plus", haiku: "x", sonnet: "x", opus: "x" },
    })).toBe("qwen3.7-plus");
    expect(store.wireModelName({ model: "qwen3.7-flash", models: { main: "stale" } }))
      .toBe("qwen3.7-flash");
    expect(store.wireModelName({})).toBe("");

    const realFetch = globalThis.fetch;
    const prevBase = process.env.BACKEND_INTERNAL_URL;
    process.env.BACKEND_INTERNAL_URL = "http://backend.test";
    try {
      const base = Number(JSON.parse(await (await request("/api/providers")).text()).revision ?? 0);
      const wire = {
        presetId: "xuanji", name: `pull-legacy-${Date.now()}`,
        apiKey: "sk-not-routed", baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
        apiFormat: "openai", authStrategy: "auth_token",
        revision: base + 1,
        // 只有旧形状，没有 model
        models: { main: "qwen3.7-plus", haiku: "qwen3.7-plus",
                  sonnet: "qwen3.7-plus", opus: "qwen3.7-plus" },
      };
      globalThis.fetch = (async () => new Response(
        JSON.stringify({ providers: [wire], activeName: wire.name }), { status: 200 },
      )) as unknown as typeof fetch;
      expect(store.acceptProviderConfigRevision({ ...wire, model: "qwen3.7-plus" })).toBe(true);
      store.resetHydrateThrottle();
      expect(await store.hydrateFromBackend()).toBe(true);
      expect(store.getActive()?.model).toBe("qwen3.7-plus");
    } finally {
      globalThis.fetch = realFetch;
      store.resetHydrateThrottle();
      if (prevBase === undefined) delete process.env.BACKEND_INTERNAL_URL;
      else process.env.BACKEND_INTERNAL_URL = prevBase;
    }
  });

  test("createProvider 只挑认识的字段，不把来路不明的键复制进内存", async () => {
    // 拉取路径（hydrateFromBackend）拿到的是 backend 原样的 JSON，直接进 createProvider。
    // 少了这道挑拣，旧 backend 的 qwen 字段会一路活到 GET /api/providers 的回显里，
    // 看着像还在生效——而运行时早就不读它了。
    const { createProvider, listProviders } = await import("../config/providerStore.ts");
    const created = createProvider({
      presetId: "xuanji",
      name: `hydrated-${Date.now()}`,
      apiKey: "sk-not-routed",
      baseUrl: "https://workspace-id.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      apiFormat: "openai",
      authStrategy: "auth_token",
      revision: 0,
      model: MODEL,
      qwen: { explicitCache: false, maxCompletionTokens: 512 },
      strayField: "should not survive",
    } as never);
    expect(created).not.toHaveProperty("qwen");
    expect(created).not.toHaveProperty("strayField");
    const stored = listProviders().providers.find((p) => p.id === created.id);
    expect(stored).not.toHaveProperty("qwen");
  });
});
