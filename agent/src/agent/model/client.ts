// 唯一上游客户端工厂：阿里云 Qwen OpenAI-compatible Chat Completions。
//
// turnLoop 只依赖 model/types.ts 的中性 block/event IR；厂商 wire 形状封在
// OpenAI 兼容适配器里，编排层不知道也不需要知道 SDK。

import { getActive } from "../config/providerStore.ts";
import { openAIAdapterClient } from "../openai/adapter.ts";
import type { ModelClient } from "./types.ts";

const cache = new Map<string, ModelClient>();

export function modelClientFromProvider(providerName?: string | null): ModelClient {
  const provider = getActive();
  if (!provider) throw new Error("no active provider configured (awaiting PushConfig)");
  if (providerName && providerName !== provider.name) {
    throw new Error("provider override rejected: only the active Qwen provider is available");
  }
  if (provider.apiFormat !== "openai") {
    throw new Error("legacy provider protocol rejected: configure Qwen OpenAI-compatible Chat Completions");
  }
  const key = [
    provider.id,
    provider.baseUrl,
    provider.apiKey,
    provider.model,
  ].join("|");
  const hit = cache.get(key);
  if (hit) return hit;
  const client = openAIAdapterClient(provider);
  cache.set(key, client);
  return client;
}

export function invalidateModelClient(): void {
  cache.clear();
}
