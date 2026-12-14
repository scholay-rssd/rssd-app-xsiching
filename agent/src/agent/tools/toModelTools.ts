// 构建本轮发给模型的 tools[]。
//
// 学术版这里要合并 MCP 工具、再按 per-feature denylist 过滤。玄机阁没有 MCP，
// 工具面也不按 feature 分档——只有一份注册表（排盘 + 只读检索 + 受控长期记忆），
// 由调用方用 allowedTools **白名单**再收一次。
//
// 白名单而不是黑名单：新增工具时默认不暴露，要显式开。反过来的话，
// 哪天谁往 registry 里加了个写操作，不改这里它就自动进了模型上下文。
import { TOOLS_BY_NAME } from "./registry.ts";
import type { ModelTool } from "../model/types.ts";
import type { TurnInput } from "../turn/types.ts";

export async function buildTools(input: TurnInput): Promise<ModelTool[]> {
  const allow = input.allowedTools;
  const out: ModelTool[] = [];
  for (const [name, t] of TOOLS_BY_NAME) {
    // 未给白名单 = 一个工具都不开（纯文本轮）。要开就显式列。
    if (!allow || !allow.includes(name)) continue;
    out.push({ name: t.name, description: t.description, input_schema: t.input_schema });
  }
  return out;
}
