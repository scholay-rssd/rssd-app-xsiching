// turn 执行的输入/输出契约。
//
// 无状态:messages[] 由后端喂(history + 本轮 user);执行器不自管 transcript。
// disallowedTools 是控制面的 **denylist**;执行器只会据此更严(去工具)、绝不拓宽。
// 现状:控制面(server/http.ts)恒传空 denylist,收面完全靠 allowedTools 白名单。

import type { ModelMessageParam } from "../model/types.ts";
import type { AgentArtifact, ToolCtx } from "../tools/registry.ts";

export type SandboxNet = "open" | "none";

export interface TurnInput {
  sessionId: string;
  clientTurnId?: string;
  messages: ModelMessageParam[]; // 后端喂的 history + 本轮 user
  modelOverride?: string; // 具体 model id；不给就用活跃 provider 的那个
  maxOutput?: number; // 模型最大完成 token(目录 max_output 随模型帧下发);>0 时与全局上限取小
  contextWindow?: number; // 模型上下文窗口(P0 反应式压缩:上游 context 溢出时按此有界重试压缩)
  inputBudget?: number; // 应用工作窗软预算；超出时主动 prune/summary，独立于厂商 1M 硬窗
  // 思考预算，适配器翻译成 Qwen 的 enable_thinking / thinking_budget。
  // backend 已不再下发这个字段；省略即按 qwenPolicy 开、预算 1,024 ——
  // qwen3.7-flash 是 thinking-native，缺省关掉会静默牺牲断法质量。
  // 显式 {type:"disabled"} 仍然生效，供 one-shot 分类类调用点使用。
  thinking?: { type: "disabled" } | { type: "enabled"; budget_tokens: number };
  vision?: boolean; // 当前未接线、也未实现过滤;图片走 /api/vision
  // 只允许与当前 active provider 同名(保留只为滚动发布期兼容旧 backend);
  // 其它值被 model/client.ts 直接拒绝。缺省 = 当前 active provider。
  providerName?: string;
  // 工具白名单：传到 TurnInput 之后，缺省或空数组 = 纯文本轮（buildTools 一个都不开）。
  // HTTP 省略本字段时，http.ts 会先填入全量 toolNames()——那是「Agent 自己的能力面」。
  // 紧急收面请显式传白名单。不要传 [] 指望「全开」：空数组会关掉全部工具。
  allowedTools?: string[];
  disallowedTools: string[]; // 控制面 denylist(天花板);执行器只会更严
  appendSystemPrompt?: string; // 规则 + per-user memory,控制面给
  addDirs?: string[]; // --add-dir skill/CLAUDE.md 目录(H6;口径包与 CLAUDE.md 从这里读)
  allowBash: boolean;
  net: SandboxNet;
  // 有界透支预算(SS#2):softRemaining=到日上限还剩多少 token,hardRemaining=到「上限+透支带」还剩多少
  // (均为 raw token 口径,4 类全 1x)。模型据 soft 自我配速,越过 hard 时执行器去工具 + 注入收尾
  // 指令让 agent 自己优雅收尾。backend 目前零下发 → undefined → 无披露无收尾(turnLoop 那头写作
  // 「这两支是预留闸」,同口径)。
  taskBudget?: { softRemaining: number; hardRemaining: number };
  /**
   * 工具执行上下文：受信用户/会话/ask 范围、本轮冻结的盘、授权与 backend 数据能力地址。
   *
   * **这个字段从前不在这里声明**，而 turnLoop 的 chartsOf 与 runTools 都用
   * `as unknown as { toolCtx?: ... }` 硬读它，生产端的生产者又是 `as unknown as TurnInput`。
   * 两头都断了类型，于是 artifacts 改个名就会让对盘守卫静默空转——tsc 还是退出 0。
   * 声明出来，那两处 cast 就能删掉。
   */
  toolCtx?: ToolCtx;
}

// EventSink:执行器发出的中性 wire frame(经 server/http.ts 以 SSE 下发给 backend)。
export interface EventSink {
  /** 工具开始/结束的进度提示。玄机阁用它驱动「道长正在查经典/排盘」的等待态， */
  /** 免得盘面到断语之间那几秒看着像卡死。 */
  toolStart?: (name: string) => void;
  /** result 是工具的原始返回，ok 是它有没有跑通。
   *
   *  result：排盘工具靠它把盘顺同一条流带回调用方——走旁路（调用方另起一个请求去查）
   *  在多 worker 下会落到别的进程，盘就丢了。
   *  ok：这个回调在 finally 里，成功与抛错都会到；不带上它，等待态就会把失败也报成完成。 */
  toolEnd?: (name: string, modelContent?: string, ok?: boolean, artifact?: AgentArtifact) => void;
  frame(f: Record<string, unknown>): void;
  error(message: string, code?: string): void;
  // 权限裁决回调:为满足接口契约保留的桩 —— 唯一实现在 server/http.ts,恒放行。
  // 能力面由 buildTools 的白名单定死,本回调不做第二次裁决。
  requestPermission(req: {
    requestId: string;
    toolName: string;
    toolUseId: string;
    input: unknown;
  }): Promise<boolean>;
}
