// 执行本轮所有 tool_use。能力面靠两道墙:第一道是 buildTools 白名单 —— 白名单外的工具根本不进
// 模型上下文;第二道在下面的 runOne —— TOOLS_BY_NAME 查表落空即回 unknown tool,模型凭空捏一个
// 工具名也执行不到。
// 失败 tool → tool_result{is_error:true},绝不丢(否则模型卡住)。
//
// 2026-07 审计接线(两处,均在本文件的唯一合流点):
//   · capToolResult:工具返回的统一体积上限 —— 下游只剩一个:回喂 messages(下一 round
//     请求体)(P0-3 spam 打崩轮)。
//   · userMessage 双轨(P1-12):失败 tool_result 帧带面向用户的脱敏摘要;给模型的全量修复指引
//     仍在 content 里原样回喂(自愈刚需)。userMessage **绝不回喂模型**(消息体不含它)。

import type { ModelToolResultBlock } from "../model/types.ts";
import {
  ASK_USER_TOOL,
  TOOLS_BY_NAME,
  isMemoryWriteTool,
  type AgentArtifact,
  type ToolCtx,
} from "../tools/registry.ts";
import { capToolResult } from "./resultCap.ts";
import type { EventSink, TurnInput } from "./types.ts";

interface ToolUse {
  id: string;
  name: string;
  input: unknown;
}

export async function runTools(
  toolUses: ToolUse[],
  input: TurnInput,
  sink: EventSink,
  signal?: AbortSignal,
): Promise<ModelToolResultBlock[]> {
  // 用户 stop 后,进行中的工具批直接短路成 aborted(否则串行工具会一路跑完,stop 形同虚设)。
  if (signal?.aborted) {
    return toolUses.map((tu) => errResult(tu.id, "aborted", sink, "已停止"));
  }
  // 一批 tool_use 最多执行一个阻塞式用户交互。模型偶尔会并列发出两个 ask_user；
  // 若都透出去，backend 只能保存最后一个 pending ask，另一个表单会成为无主交互。
  const firstAsk = toolUses.findIndex((tu) => tu.name === ASK_USER_TOOL);
  const runnable = (tu: ToolUse, index: number) => {
    if (tu.name === ASK_USER_TOOL && index !== firstAsk) {
      return Promise.resolve(errResult(
        tu.id,
        "only_one_interaction_per_batch: wait for the current user interaction",
        sink,
        "请先完成眼前这一步。",
      ));
    }
    return runOne(tu, input, sink);
  };

  // 纯读/纯算工具可并行；排盘的幂等账本自己加了锁语义。长期记忆是唯一受控
  // 写入例外：同一批里若既读又改、或连续替换，按模型给出的顺序串行，避免后一个
  // 操作在前一个事务尚未提交时读到旧档案。
  const allParallel = !toolUses.some((tu) => isMemoryWriteTool(tu.name));
  if (allParallel) {
    return Promise.all(toolUses.map(runnable));
  }
  const out: ModelToolResultBlock[] = [];
  for (const [index, tu] of toolUses.entries()) {
    // 每个串行工具前重查 abort:一旦用户中止,剩余工具不再执行,直接回填 aborted。
    if (signal?.aborted) {
      out.push(errResult(tu.id, "aborted", sink, "已停止"));
      continue;
    }
    out.push(await runnable(tu, index));
  }
  return out;
}

async function runOne(tu: ToolUse, input: TurnInput, sink: EventSink): Promise<ModelToolResultBlock> {
  // 第一道墙已在 buildTools：白名单外的工具根本不进模型上下文。
  // 这里是第二道：模型若凭空捏一个工具名，也执行不到。
  const tool = TOOLS_BY_NAME.get(tu.name);
  if (!tool) {
    return errResult(tu.id, `unknown tool: ${tu.name}`, sink, "这一步没有完成，我会尝试其他可用方式。");
  }

  sink.toolStart?.(tu.name);
  let modelContent: string | undefined;
  let controlArtifact: AgentArtifact | undefined;
  let ok = false;
  try {
    // toolCtx 承载受信用户/会话/ask 范围、artifact、授权与 backend 数据能力地址。
    // 排盘和规则引擎在 Agent 进程内；经典检索与受控长期记忆才回调 backend。
    const base = input.toolCtx ?? {};
    // 注入 emit：ask_user 要把交互请求透到前端
    // 注入 addDirs：Skill 工具据此按名读口径包正文（菜单已由 loader 拼进 system，
    // 两者取的是同一批目录，菜单里列得出来的就一定读得到）
    const ctx: ToolCtx = {
      ...base,
      sessionId: base.sessionId ?? input.sessionId,
      addDirs: base.addDirs ?? input.addDirs ?? [],
      emit: (f) => sink.frame(f),
    };
    const execution = await tool.run((tu.input ?? {}) as Record<string, unknown>, ctx);
    modelContent = execution.modelContent;
    controlArtifact = execution.artifact;
    ok = true;
    const content = capToolResult([{ type: "text" as const, text: modelContent }], tu.name);
    sink.frame?.({ type: "tool_result", toolUseId: tu.id, content, isError: false });
    return {
      type: "tool_result",
      tool_use_id: tu.id,
      content: content as ModelToolResultBlock["content"],
      is_error: false,
    };
  } catch (e) {
    // 上游异常体可能巨大且含内部细节：给模型的截断，给用户的走兜底摘要。
    const msg = String((e as Error)?.message ?? e).slice(0, 2000);
    return errResult(tu.id, msg, sink, genericToolUserMessage(tu.name));
  } finally {
    // ok 要跟着走：finally 对成功与抛错都跑，只报一句「已完成」等于向缘主谎报。
    // 排盘 500 了手记还写「四柱已定」，比什么都不写更坏。
    sink.toolEnd?.(tu.name, modelContent, ok, controlArtifact);
  }
}

// 按工具名的用户侧兜底摘要(userMessage 缺省时):中文、脱敏、不含内部报错原文。
function genericToolUserMessage(name: string): string {
  if (name.startsWith("cast_")) return "排盘没有完成。请核对所填资料；资料无误时可稍后重试。";
  if (name === "search_classics") return "暂时没有查到可靠的经典原文；后续解释不会把未核实内容当成出处。";
  if (name === "read_user_archive") return "缘主的旧档这次没有取到，贫道不会据此猜测。";
  if (isMemoryWriteTool(name)) return "这条尚未保存成功，贫道不会说已经记住。";
  return "这一步没有完成；我会说明对结果的影响，以及是否需要你补充资料。";
}

function errResult(
  toolUseId: string,
  msg: string,
  sink: EventSink,
  userMessage?: string,
): ModelToolResultBlock {
  const content = [{ type: "text" as const, text: msg }];
  sink.frame({
    type: "tool_result",
    toolUseId,
    content,
    isError: true,
    ...(userMessage ? { userMessage } : {}),
  });
  return { type: "tool_result", tool_use_id: toolUseId, content, is_error: true };
}
