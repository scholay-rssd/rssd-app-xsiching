import { afterEach, expect, test } from "bun:test";

import {
  activateProvider,
  createProvider,
  currentProviderRevision,
} from "../config/providerStore.ts";
import { compactMessages } from "./compact.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("用户 stop 会取消仍在响应头阶段的 Qwen 压缩请求，且不会退避重试", async () => {
  let calls = 0;
  let started!: () => void;
  const didStart = new Promise<void>((resolve) => { started = resolve; });
  globalThis.fetch = ((_: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => {
    calls++;
    const signal = init?.signal as AbortSignal | undefined;
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    started();
  })) as never;

  const revision = currentProviderRevision() + 1;
  const provider = createProvider({
    presetId: "test",
    name: `compact-abort-${revision}`,
    apiKey: "test-key",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    apiFormat: "openai",
    authStrategy: "auth_token",
    revision,
    model: "qwen3.7-flash",
  });
  expect(activateProvider(provider.id, revision)).toBe(true);

  const controller = new AbortController();
  const pending = compactMessages([
    { role: "user", content: "较早的问题" },
    { role: "assistant", content: "较早的回答" },
    { role: "user", content: "最新的问题" },
  ], 1, controller.signal);
  await didStart;
  controller.abort();

  await expect(pending).rejects.toThrow();
  expect(calls).toBe(1);
});
