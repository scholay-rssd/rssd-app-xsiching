// 活跃 provider 用的那个模型。**没有档位，就一个。**
//
// 从前这里是四个 tier 别名（main / haiku / sonnet / opus）——Anthropic 时代
// 「快模型做分类、贵模型写正文」那套的遗迹。切到单一千问之后四个槽位全部解析到
// 同一个字符串，于是它们既不表达选择，也不表达能力，只是让每个调用点都要先想一下
// 「我该报哪个档」，然后得到同一个答案。
//
// 同期退休的还有 listModels() 与它唯一的消费方 GET /api/models：
// 那个端点存在的理由就是枚举四个档位，而档位没了之后它只会返回一条——
// 那一条 GET /api/providers 里本来就有。
//
// 真要再分档，那时加的也该是「按调用点语义选模型」，而不是复活四个空槽位。

import { getActive } from "./providerStore.ts";

/** 活跃 provider 的模型名；没有活跃 provider 时返回 null。 */
export function resolveModel(): string | null {
  return getActive()?.model || null;
}
