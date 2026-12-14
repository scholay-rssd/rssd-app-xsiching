// 附件（图片）处理 —— 玄机阁的**空实现**。
//
// 学术版支持用户上传图片进对话。玄机阁的识图（面相/手相）是独立端点
// （backend 的 /api/vision/analyze），不走对话轮。
//
// 同期退休的 limitLiveImages 是零引用的空实现；stripImageBlocks 目前也是恒等函数——
// 对话轮图片走 backend 的 /api/vision/analyze，history 里本不该出现 image 块，
// 它只是给 turnLoop 留的接线位，所以文件留着。
import type { ModelMessageParam } from "../model/types.ts";

export function stripImageBlocks(
  messages: ModelMessageParam[],
  ..._rest: unknown[]
): ModelMessageParam[] {
  return messages;
}
