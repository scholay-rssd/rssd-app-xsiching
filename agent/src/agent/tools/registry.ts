// 玄机阁工具注册表。
//
// 原学术版这里是 981 行的 Read/Write/Edit/Bash/Glob/Grep + 文档转换 + 出 PPT，
// 整份换掉：玄机阁不执行任意代码、不读写文件系统，那些工具一个都不该存在。
//
// 这里只开放三类受控能力：
//   · **排盘类**（cast_*）—— 调 agent/ 那个确定性引擎，纯计算
//   · **只读类**（search_classics 等）—— 查经典，不改任何业务事实
//   · **长期记忆类**（read_user_archive / remember_* / save_conversation_recap）
//     —— 由 Agent 判断记什么，但只能经 backend 的专用受控 API 保存，绝不开放任意写库
//
// ── 为什么排盘可以给模型，起卦不能 ────────────────────────────────
// 排盘是纯函数：给定输入必得同一盘，模型多调一次也没有额外权力。
// 起卦不是——它掷出爻值。一旦模型能重掷，「这卦不好、再摇一次」就成立了，
// 而占卜一旦可以重摇，产品本身就不成立（这跟合规无关，是产品立不立得住）。
//
// 所以不靠提示词说「不许重摇」，而是**结构上让它不可能**：
// 每次排盘按**会话**记账（sessionId 优先，无会话的测试/兼容调用才退到 askId），
// 同一会话内第二次调回同一个盘。不拿 askId 当主键：askId 每轮都换，
// 缘主尚未完成仪式时发一条普通文字就会生成新 askId，从而可重摇（见 scopeOf）。
// 工具照常暴露，重摇拿不到不同结果。
import { log } from "../obs/log.ts";
import { executeEngine } from "../server/engine.ts";
import { projectArtifactForModel } from "../server/artifactBoundary.ts";
import { projectGuideForModel } from "../skills/loader.ts";
import { buildArtifactPresentation } from "./presentation.ts";

export interface AgentArtifact {
  version: "agent-artifact.v1";
  artifactId: string;
  /** Stable trusted scope supplied by the turn runtime; carried opaquely by storage. */
  scopeId: string;
  kind: "divination.chart";
  system: string;
  chart: Record<string, unknown>;
  /** Agent-owned public rendering envelope. FastAPI persists and forwards it unchanged. */
  presentation?: {
    card_type: string;
    payload: Record<string, unknown>;
  };
  /** Optional presentation-only data.  It is never interpreted by FastAPI. */
  client?: Record<string, unknown>;
}

/**
 * Tool output has two deliberately separate audiences.
 *
 * `modelContent` is bounded by runTools and becomes a neutral model tool_result.
 * `artifact` bypasses model context and travels only through EventSink.toolEnd
 * to the generic persistence/control plane.
 */
export interface ToolExecutionResult {
  modelContent: string;
  artifact?: AgentArtifact;
}

/**
 * A short-lived capability minted by the trusted conversation service after a
 * user answers the exact pending interaction and, when required, consents.
 *
 * Grants are deliberately bound to data class + conversation scope + ask +
 * concrete tool.  A model cannot turn consent for one form into permission to
 * call every tool that happens to consume the same class of data.
 */
export interface AgentGrant {
  dataClass: string;
  scopeId: string;
  askId: string;
  allowedTools: string[];
}

export interface ToolDef {
  name: string;
  description: string;
  /**
   * 这一步在缘主眼里是什么事：[进行时, 完成时]。
   *
   * **文案跟着工具定义走。** 从前它在 backend 的一张 `_TRACE_STEPS` 登记表里，
   * 于是「加一个工具」和「让缘主看见它」变成两个仓里的两件事——漏登记不会报错，
   * 只在缘主屏幕上留一段空白：奇门与六壬这么漏过（backend 注释里记着），
   * cast_cezi 与 Skill 这一轮又差点漏。写在这里，加工具的人躲不开。
   *
   * 只报动作，不报参数：入参里有生辰这类东西（PIPL 最小化），不该在等待层上晃。
   * **留空 = 这一步不报**：offer_choices 是瞬时的，报出去只让手记闪一下。
   */
  say?: readonly [string, string];
  input_schema: { [k: string]: unknown; type: "object"; properties?: Record<string, unknown>; required?: string[] };
  /** 执行。模型内容与控制面 artifact 必须分通道返回。 */
  run: (args: Record<string, unknown>, ctx: ToolCtx) => Promise<ToolExecutionResult>;
}

/** 模型发起交互的工具名。turnLoop 见到它就收尾本轮，等缘主在卡片上作答。 */
export const ASK_USER_TOOL = "ask_user";

/** The only Agent capabilities permitted to mutate durable user/conversation memory. */
export const MEMORY_TOOL_NAMES = [
  "read_user_archive",
  "remember_user_fact",
  "remember_user_note",
  "remember_user_relationship",
  "remember_birth_profile",
  "save_conversation_recap",
  "save_case_summary",
  "record_prophecy",
] as const;
const MEMORY_WRITE_TOOL_NAMES = new Set<string>(MEMORY_TOOL_NAMES.slice(1));

export function isMemoryWriteTool(name: string): boolean {
  return MEMORY_WRITE_TOOL_NAMES.has(name);
}

export interface ToolCtx {
  /** 让工具往外发帧（ask 请求要透到前端）。runOne 注入。 */
  emit?: (frame: Record<string, unknown>) => void;
  /** 本轮所属的 ask；无会话的调用才拿它当排盘幂等键兜底（见 scopeOf）。 */
  askId?: string | null;
  /** 通用会话标识。全部排盘（含随机型能力）以它为记账主键，复用本卷既有结果，防重摇。 */
  sessionId?: string | null;
  /**
   * 受信调用方绑定的缘主标识。只存在于工具运行上下文，绝不能出现在模型工具参数中。
   * 数字主键可由 JSON number 或规范十进制 string 承载；回调 backend 时保持原类型。
   */
  userId?: string | number | null;
  /** Durable turn identity, injected by backend/executor and never exposed to the model. */
  turnToken?: string | null;
  /** Per-attempt lease claim; changes whenever another worker resumes the logical turn. */
  claimToken?: string | null;
  /** 后端只提供需要数据库的数据能力（经典检索、受控档案 API），不参与选术或排盘。 */
  backendUrl?: string | null;
  backendToken?: string | null;
  /** Backend 按原样回放、已经对模型公开的既有 Agent 工具产物。 */
  artifacts?: AgentArtifact[];
  /** 尚未完成用户交互的密封产物；只能用于随机仪式防重放，不能用于解读。 */
  sealedArtifacts?: AgentArtifact[];
  /** Backend 从已保存 policy + 对号应答签出的范围授权；模型不能写入。 */
  grants?: AgentGrant[];
  /** 技能目录：Skill 工具从这里读口径包正文。菜单由 skills/loader.ts 拼进 system。 */
  addDirs?: string[];
}

// ── 排盘幂等账本 ──────────────────────────────────────────────
// 进程内只是同轮缓存 + 并发 single-flight。真源是 backend 回放的 artifacts /
// sealedArtifacts（Casting 与 pending_ask.agent_state）。换副本或重启后，
// 先读回放再读这本账，不能只靠内存。
//
// 键跟仪式一样优先 sessionId：一卷一事。askId 每轮都换，用它当键等于没有防重摇。
// 无会话的测试/兼容调用才退到 askId（见 scopeOf）。
//
// 有界：每条存的是一份完整盘 JSON，executor 是常驻进程，不封顶就是一条慢性泄漏。
const LEDGER_MAX = 512;
const castLedger = new Map<string, ToolExecutionResult>();
const ritualFlights = new Map<string, Promise<ToolExecutionResult>>();

function rememberCast(key: string, out: ToolExecutionResult): void {
  castLedger.set(key, out);
  while (castLedger.size > LEDGER_MAX) {
    const oldest = castLedger.keys().next();
    if (oldest.done) break;
    castLedger.delete(oldest.value);
  }
}

function ledgerKey(system: string, ctx: ToolCtx): string | null {
  const scope = scopeOf(ctx);
  return scope ? `${system}:${scope}` : null;
}

function resultFromArtifact(artifact: AgentArtifact): ToolExecutionResult {
  return {
    modelContent: JSON.stringify(projectArtifactForModel(artifact)),
    artifact,
  };
}

function scopeOf(ctx: ToolCtx): string | null {
  // 一卷一事：sessionId 是跨轮稳定作用域；askId 只在无会话的测试/兼容调用中兜底。
  // 若优先 askId，缘主尚未完成仪式时发一条普通文字就会生成新 askId，从而可重摇。
  return ctx.sessionId || ctx.askId || null;
}

function hasGrant(ctx: ToolCtx, dataClass: string, toolName: string): boolean {
  const scopeId = scopeOf(ctx);
  if (!scopeId || !ctx.askId) return false;
  return (ctx.grants ?? []).some((grant) =>
    grant?.dataClass === dataClass
      && grant.scopeId === scopeId
      && grant.askId === ctx.askId
      && Array.isArray(grant.allowedTools)
      && grant.allowedTools.includes(toolName));
}

function ritualLedgerKey(system: string, ctx: ToolCtx): string | null {
  const scope = scopeOf(ctx);
  return scope ? `ritual:${system}:${scope}` : null;
}

/** 排盘回包里的盘。拿不到（报错回包、非 JSON）返回 null——用来分辨成功与失败。 */
export function chartOf(out: ToolExecutionResult): unknown | null {
  return out.artifact?.chart ?? null;
}

function modelOnly(modelContent: string): ToolExecutionResult {
  return { modelContent };
}

async function callBackend(
  ctx: ToolCtx,
  path: string,
  body: Record<string, unknown>,
  options: { strict?: boolean } = {},
): Promise<string> {
  if (!ctx.backendUrl) {
    if (options.strict) throw new Error("backend_unavailable: 受控数据能力未注入");
    return JSON.stringify({ error: "backend 未注入，工具不可用" });
  }
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (ctx.backendToken) headers["Authorization"] = `Bearer ${ctx.backendToken}`;
  const r = await fetch(`${ctx.backendUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) {
    log.warn("tool backend call failed", { path, status: r.status });
    if (options.strict) {
      throw new Error(`backend_memory_failed: ${r.status} ${text.slice(0, 300)}`);
    }
    return JSON.stringify({ error: `backend ${r.status}`, detail: text.slice(0, 300) });
  }
  return text;
}

type TrustedUserId = string | number;
type TrustedMemoryScope = {
  userId: TrustedUserId;
  scopeId: string;
  turnToken?: string;
  claimToken?: string;
};

/**
 * Resolve the identity/scope stamped by the authenticated conversation service.
 * These values never come from model arguments.  Memory operations fail closed if
 * either binding is absent, so a model cannot create a cross-user or unscoped write.
 */
function trustedMemoryScope(ctx: ToolCtx): TrustedMemoryScope {
  const userId = ctx.userId;
  const validUserId = typeof userId === "number"
    ? Number.isSafeInteger(userId) && userId > 0
    : typeof userId === "string" && /^[1-9]\d{0,18}$/.test(userId.trim());
  const scopeId = typeof ctx.sessionId === "string" ? ctx.sessionId.trim() : "";
  if (!validUserId || !scopeId) {
    throw new Error("trusted_context_required: 缺少受信的缘主或会话范围，不能读取或保存长期档案");
  }
  const turnToken = typeof ctx.turnToken === "string" ? ctx.turnToken.trim() : "";
  const claimToken = typeof ctx.claimToken === "string" ? ctx.claimToken.trim() : "";
  if (Boolean(turnToken) !== Boolean(claimToken)
    || (turnToken && !/^[a-f0-9]{32}$/i.test(turnToken))
    || (claimToken && !/^[a-f0-9]{32}$/i.test(claimToken))) {
    throw new Error("trusted_context_required: 对话轮执行权凭据不完整");
  }
  return {
    userId: userId as TrustedUserId,
    scopeId,
    ...(turnToken && claimToken ? { turnToken, claimToken } : {}),
  };
}

async function callMemoryBackend(
  ctx: ToolCtx,
  path: string,
  payload: Record<string, unknown>,
  responseKind: "context" | "fact" | "note" | "relationship" | "birth" | "recap" | "summary",
): Promise<ToolExecutionResult> {
  // Trusted bindings are spread last deliberately.  Even if a future caller passes
  // colliding keys, model-controlled payload can never overwrite identity, scope or
  // the durable per-attempt lease claim.
  const trusted = trustedMemoryScope(ctx);
  const raw = await callBackend(ctx, path, { ...payload, ...trusted }, { strict: true });
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("backend_memory_protocol: non-JSON response");
  }
  const body = asRecord(parsed);
  if (body.ok !== true) throw new Error("backend_memory_protocol: operation was not accepted");

  if (responseKind === "context") {
    const profileOK = body.profile === null || body.profile === undefined
      || Object.keys(asRecord(body.profile)).length > 0;
    if (body.scopeId !== trusted.scopeId || !profileOK
      || !Array.isArray(body.facts) || !Array.isArray(body.relationships)
      || !Array.isArray(body.notes) || Object.keys(asRecord(body.limits)).length === 0) {
      throw new Error("backend_memory_protocol: invalid context response");
    }
  } else if (responseKind === "recap") {
    if (typeof body.stored !== "boolean" || !Number.isInteger(body.chars)
      || Number(body.chars) < 0) {
      throw new Error("backend_memory_protocol: invalid recap response");
    }
  } else if (responseKind === "summary") {
    if (typeof body.stored !== "boolean"
      || Object.keys(asRecord(body.summary)).length === 0) {
      throw new Error("backend_memory_protocol: invalid case summary response");
    }
  } else {
    const objectKey = responseKind === "fact"
      ? "fact"
      : responseKind === "note"
        ? "note"
        : responseKind === "relationship"
          ? "relationship"
          : "profile";
    const objectValue = body[objectKey];
    const record = asRecord(objectValue);
    if (typeof body.stored !== "boolean"
      || typeof body.outcome !== "string" || !body.outcome.trim()
      || (body.stored === true && Object.keys(record).length === 0)
      || (objectValue !== undefined && objectValue !== null
        && Object.keys(record).length === 0)) {
      throw new Error(`backend_memory_protocol: invalid ${responseKind} response`);
    }
  }
  return modelOnly(JSON.stringify(body));
}

function requiredText(
  args: Record<string, unknown>,
  key: string,
  maxLength: number,
  options: { preserveEdges?: boolean; minLength?: number } = {},
): string {
  const raw = typeof args[key] === "string" ? args[key] as string : "";
  const minimum = options.minLength ?? 1;
  if (raw.trim().length < minimum) {
    throw new Error(`invalid_input: ${key} must contain at least ${minimum} characters`);
  }
  if (raw.length > maxLength) throw new Error(`invalid_input: ${key} exceeds ${maxLength} characters`);
  return options.preserveEdges ? raw : raw.trim();
}

function optionalText(
  args: Record<string, unknown>,
  key: string,
  maxLength: number,
): string | undefined {
  if (args[key] === undefined || args[key] === null) return undefined;
  if (typeof args[key] !== "string") throw new Error(`invalid_input: ${key} must be a string`);
  const value = (args[key] as string).trim();
  if (!value) return undefined;   // 给了空串等于没给，别往后端塞一个空字段
  if (value.length > maxLength) {
    throw new Error(`invalid_input: ${key} exceeds ${maxLength} characters`);
  }
  return value;
}

/** 短句列表（发现/建议这类）：逐条限长、整体限条数，空条丢掉。 */
function boundedLines(
  args: Record<string, unknown>,
  key: string,
  maxItems: number,
  maxLength: number,
): string[] {
  const raw = args[key];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error(`invalid_input: ${key} must be an array`);
  if (raw.length > maxItems) {
    throw new Error(`invalid_input: ${key} exceeds ${maxItems} items`);
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") throw new Error(`invalid_input: ${key} must contain strings`);
    const line = item.trim();
    if (!line) continue;
    if (line.length > maxLength) {
      throw new Error(`invalid_input: ${key} item exceeds ${maxLength} characters`);
    }
    out.push(line);
  }
  return out;
}

function optionalBoundedInteger(
  args: Record<string, unknown>,
  key: string,
  minimum: number,
  maximum: number,
): number | undefined {
  if (args[key] === undefined || args[key] === null) return undefined;
  const value = Number(args[key]);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`invalid_input: ${key} must be an integer from ${minimum} to ${maximum}`);
  }
  return value;
}

type CanonicalGender = "男" | "女";

/**
 * 表单 wire 值用 male/female，术数引擎用男/女。只在受信工具入口做一次归一化，
 * 这样 Agent 无需重新抄写/翻译敏感资料，也不会把未知值静默猜成男命。
 */
function normalizedGender(
  raw: unknown,
  options: { required?: boolean } = {},
): CanonicalGender | undefined {
  if (raw === undefined || raw === null) {
    if (options.required) throw new Error("invalid_input: gender is required and must be male/female/男/女");
    return undefined;
  }
  if (typeof raw !== "string") {
    throw new Error("invalid_input: gender must be male/female/男/女");
  }
  const value = raw.trim();
  if (value === "男" || value.toLowerCase() === "male") return "男";
  if (value === "女" || value.toLowerCase() === "female") return "女";
  if (!value || ["未知", "不详", "unknown"].includes(value.toLowerCase())) {
    if (options.required) throw new Error("invalid_input: gender is unknown; do not guess");
    return undefined;
  }
  throw new Error("invalid_input: gender must be male/female/男/女; unknown values must not be guessed");
}

function requiredBirthHour(args: Record<string, unknown>, system: "bazi" | "ziwei"): number {
  const raw = args.hour;
  if (raw === undefined || raw === null
    || (typeof raw === "string" && ["", "未知", "不详", "unknown"].includes(raw.trim().toLowerCase()))) {
    const method = system === "bazi" ? "八字" : "紫微";
    throw new Error(
      `invalid_input: ${method}排盘需要明确出生时辰；未知时辰不得默认成午时，请追问或改用不依赖生时的术法`,
    );
  }
  return optionalBoundedInteger(args, "hour", 0, 23)!;
}

function optionalBirthMinute(args: Record<string, unknown>): number {
  return optionalBoundedInteger(args, "minute", 0, 59) ?? 0;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function minimizeBirthChart(system: string, raw: unknown): Record<string, unknown> {
  const chart = structuredClone(asRecord(raw));
  if (system === "bazi") {
    delete chart.input;
    // trueSolar 整个删掉是不行的：盘上的 notes 明写着「盘上 trueSolar.longitudeProvided=false」，
    // 删了它这句话就指着一个不存在的字段，道长也就无从知道这张八字的时辰是按缘主报的出生地算的
    // 还是按标准经线估的——而这正是 KB 05 §4.1 要求显示出来的那一条。
    // 只留两个布尔：经度、真太阳日期、归日后取的那一日都还是生辰信息，跟 input 一起去掉。
    const ts = asRecord(chart.trueSolar);
    if (Object.keys(ts).length) {
      chart.trueSolar = {
        longitudeProvided: Boolean(ts.longitudeProvided),
        shiftedDay: Boolean(ts.shiftedDay),
      };
    }
    // 断法不是盘面：强弱/用神走 analyze_bazi。冻进 chart 会让模型以为可以跳过工具。
    delete chart.duanfa;
  } else if (system === "ziwei") {
    delete chart.lunar;
    const ts = asRecord(chart.trueSolar);
    if (Object.keys(ts).length) {
      chart.trueSolar = {
        applied: Boolean(ts.applied),
        longitudeProvided: Boolean(ts.longitudeProvided),
        shiftedDay: Boolean(ts.shiftedDay),
        note: ts.note,
      };
    }
    delete chart.duanfa;
  } else if (system === "fengshui") {
    delete chart.input;
  }
  return chart;
}

function artifactResult(
  system: string,
  rawChart: unknown,
  ctx: ToolCtx,
  client?: Record<string, unknown>,
): ToolExecutionResult {
  const scopeId = scopeOf(ctx);
  if (!scopeId) throw new Error("missing_scope: artifact requires sessionId or askId");
  const chart = ["bazi", "ziwei", "fengshui"].includes(system)
    ? minimizeBirthChart(system, rawChart)
    : asRecord(rawChart);
  const artifact: AgentArtifact = {
    version: "agent-artifact.v1",
    artifactId: crypto.randomUUID(),
    scopeId,
    kind: "divination.chart",
    system,
    chart,
    presentation: {
      card_type: system === "huangli" ? "huangli" : "chart",
      payload: buildArtifactPresentation(system, chart) as unknown as Record<string, unknown>,
    },
    ...(client ? { client } : {}),
  };
  return {
    // Presentation/client are control-plane data and must never be duplicated into
    // the model tool result.  One canonical chart is enough for interpretation.
    modelContent: JSON.stringify(projectArtifactForModel(artifact)),
    artifact,
  };
}

function nowParts(): { year: number; month: number; day: number; hour: number; minute: number } {
  const d = new Date();
  return {
    year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
    hour: d.getHours(), minute: d.getMinutes(),
  };
}

async function executeCast(
  system: string,
  args: Record<string, unknown>,
  ctx: ToolCtx,
): Promise<ToolExecutionResult> {
  const now = nowParts();
  let chart: unknown;
  switch (system) {
    case "meihua":
      chart = await executeEngine("/meihua/numbers", { a: args.a, b: args.b });
      break;
    case "bazi": {
      const hour = requiredBirthHour(args, "bazi");
      chart = await executeEngine("/bazi/dayun", {
        year: args.year, month: args.month, day: args.day,
        hour, minute: optionalBirthMinute(args),
        // 不在这里补 ?? 120：引擎缺经度本来就按 120°E 估，但它要靠 longitude 是否给了
        // 才能在盘上标出「时辰是估的」。这里替缘主填上，那句提示就永远说不出口了。
        longitude: args.longitude, gender: normalizedGender(args.gender),
      });
      break;
    }
    case "ziwei": {
      const hour = requiredBirthHour(args, "ziwei");
      chart = await executeEngine("/ziwei/daxian", {
        year: args.year, month: args.month, day: args.day,
        hour, minute: optionalBirthMinute(args),
        longitude: args.longitude, gender: normalizedGender(args.gender),
      });
      break;
    }
    case "huangli": {
      const rawDate = args.date;
      if (rawDate === undefined || rawDate === null
        || (typeof rawDate === "string" && !rawDate.trim())) {
        // 「今日」以 Agent 服务配置的本地时区为准（生产 TZ），不走 Date 的 UTC 字符串解析。
        chart = await executeEngine("/huangli/day", {
          year: now.year, month: now.month, day: now.day,
        });
        break;
      }
      if (typeof rawDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate.trim())) {
        throw new Error("invalid_input: date must be YYYY-MM-DD or omitted for local today");
      }
      const [year, month, day] = rawDate.trim().split("-").map(Number);
      const check = new Date(Date.UTC(year, month - 1, day));
      if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) {
        throw new Error("invalid_input: date is not a valid calendar day");
      }
      chart = await executeEngine("/huangli/day", { year, month, day });
      break;
    }
    case "fengshui":
      chart = await executeEngine("/fengshui", {
        ...args,
        gender: normalizedGender(args.gender, { required: true }),
      });
      break;
    case "cezi":
      chart = await executeEngine("/cezi", args);
      break;
    case "xingming":
      chart = await executeEngine("/xingming", args);
      break;
    case "qimen":
      chart = await executeEngine("/qimen", {
        year: args.year ?? now.year, month: args.month ?? now.month,
        day: args.day ?? now.day, hour: args.hour ?? now.hour,
        minute: args.minute ?? now.minute,
      });
      break;
    case "liuren":
      chart = await executeEngine("/liuren", {
        year: args.year ?? now.year, month: args.month ?? now.month,
        day: args.day ?? now.day, hour: args.hour ?? now.hour,
      });
      break;
    default:
      throw new Error(`unknown_capability: ${system}`);
  }
  return artifactResult(system, chart, ctx);
}

function artifactFor(ctx: ToolCtx, system: string): AgentArtifact | null {
  const scopeId = scopeOf(ctx);
  if (!scopeId) return null;
  return (ctx.artifacts ?? []).find(
    (item) => item?.kind === "divination.chart"
      && item.system === system
      && item.scopeId === scopeId
      && item.chart,
  ) ?? null;
}

function ritualArtifactFor(ctx: ToolCtx, system: string): AgentArtifact | null {
  const visible = artifactFor(ctx, system);
  if (visible) return visible;
  const scopeId = scopeOf(ctx);
  if (!scopeId) return null;
  return (ctx.sealedArtifacts ?? []).find(
    (item) => item?.kind === "divination.chart"
      && item.system === system
      && item.scopeId === scopeId
      && item.chart,
  ) ?? null;
}

async function prepareRitualArtifact(
  system: "liuyao" | "qiufu",
  ctx: ToolCtx,
  topic: string,
): Promise<{ artifact: AgentArtifact; replayed: boolean }> {
  const existing = ritualArtifactFor(ctx, system);
  if (existing) return { artifact: existing, replayed: true };

  const key = ritualLedgerKey(system, ctx);
  if (!key) throw new Error("missing_scope: random ritual requires sessionId or askId");
  if (key && castLedger.has(key)) {
    const artifact = castLedger.get(key)!.artifact;
    if (!artifact) throw new Error("random ritual ledger entry has no artifact");
    return { artifact, replayed: true };
  }

  // Two tool calls can be dispatched in the same batch.  Without single-flight both
  // calls pass the empty-ledger check and consume independent entropy.
  if (key && ritualFlights.has(key)) {
    const out = await ritualFlights.get(key)!;
    if (!out.artifact) throw new Error("random ritual flight has no artifact");
    return { artifact: out.artifact, replayed: true };
  }

  const generate = async (): Promise<ToolExecutionResult> => {
    let out: ToolExecutionResult;
    if (system === "liuyao") {
      const prepared = asRecord(await executeEngine("/liuyao/prepare", { question: topic }));
      const lines = Array.isArray(prepared.lines) ? prepared.lines : [];
      if (lines.length !== 6 || !prepared.chart) throw new Error("六爻工具没有生成完整盘面");
      out = artifactResult("liuyao", prepared.chart, ctx, { lines });
    } else {
      out = artifactResult("qiufu", await executeEngine("/qiufu", {}), ctx);
    }
    if (key) rememberCast(key, out);
    return out;
  };
  const flight = generate();
  if (key) ritualFlights.set(key, flight);
  let out: ToolExecutionResult;
  try {
    out = await flight;
  } finally {
    if (key && ritualFlights.get(key) === flight) ritualFlights.delete(key);
  }
  if (!out.artifact) throw new Error("random ritual generated no artifact");
  return { artifact: out.artifact, replayed: false };
}

/** 排盘：给定输入 → 盘面。同一会话内重复调用回同一结果（sessionId 优先，无会话时退到 askId；防重摇）。 */
function castTool(system: string, description: string, schema: ToolDef["input_schema"],
                  say: readonly [string, string]): ToolDef {
  const toolName = `cast_${system}`;
  return {
    name: toolName,
    description,
    say,
    input_schema: schema,
    async run(args, ctx) {
      const requiredGrant = ["bazi", "ziwei", "fengshui"].includes(system)
        ? "sensitive.birth"
        : null;
      if (requiredGrant && !hasGrant(ctx, requiredGrant, toolName)) {
        throw new Error(
          "consent_required: 请先通过 ask_user 获取本次资料及明确同意；不要猜测或从聊天正文绕过。",
        );
      }
      const key = ledgerKey(system, ctx);
      if (key && castLedger.has(key)) {
        log.info("cast replayed from ledger (拒绝重摇)", { system, scope: scopeOf(ctx) });
        return castLedger.get(key)!;
      }
      const existing = artifactFor(ctx, system);
      if (existing) {
        const replayed = resultFromArtifact(existing);
        if (key) rememberCast(key, replayed);
        log.info("cast replayed from artifact (拒绝重摇)", { system, scope: scopeOf(ctx) });
        return replayed;
      }
      let out: ToolExecutionResult;
      try {
        out = await executeCast(system, args, ctx);
      } catch (e) {
        // 抛给 runTools 形成 is_error tool_result；失败不进账，Agent 可修正参数后重试。
        const message = String((e as Error)?.message ?? e).slice(0, 300);
        throw new Error(message.startsWith("invalid_input:") ? message : `invalid_input: ${message}`);
      }
      // **只记成功的那一盘。** 账本防重跑，不妨碍 Agent 修正错误参数后重试。
      if (key && chartOf(out)) rememberCast(key, out);
      try {
        const artifact = out.artifact;
        if (artifact && ctx.artifacts && !ctx.artifacts.some((x) => x.artifactId === artifact.artifactId)) {
          ctx.artifacts.push(artifact);
        }
      } catch { /* invalid/error envelopes are intentionally not remembered */ }
      return out;
    },
  };
}

const NUM = { type: "integer" } as const;

export const TOOLS: ToolDef[] = [
  castTool("meihua", "梅花易数排盘：缘主报的三个数（或时间起卦分量）→ 本卦/互卦/变卦与体用。", {
    type: "object",
    additionalProperties: false,
    required: ["a", "b"],
    properties: { a: NUM, b: NUM, c: NUM },
  },
    ["凝神起梅花卦", "卦已成象"]),
  castTool("bazi",
    "八字四柱排盘：出生公历年月日时 + 出生地经度 → 四柱十神藏干五行，**并一并算出大运**。" +
    "出生时辰必填；不知道时辰时不要默认成 12 点，应向缘主说明并改用不依赖生时的术法。" +
    "（顺逆、起运岁数、十步）。强弱与用神不在这张盘上，解读前必须再调 analyze_bazi。" +
    "大运顺逆要看性别，所以 gender 尽量给。", {
    type: "object",
    additionalProperties: false,
    required: ["year", "month", "day", "hour"],
    properties: {
      year: NUM, month: NUM, day: NUM, hour: NUM, minute: NUM,
      longitude: { type: "number" },
      gender: { enum: ["男", "女", "male", "female"], description: "大运顺逆据此定（阳男阴女顺、阴男阳女逆）。接受表单 wire 值 male/female 或中文男/女，工具会统一归一化。**不知道就别填，也不要猜**——缺了它盘上会如实标「未排大运」，四柱十神照常给；填错则整条时间轴反向且看不出来。缘主没说男女就先问一句。" },
    },
  },
    ["排四柱八字", "四柱已定"]),
  castTool("ziwei",
    "紫微斗数排盘：出生公历年月日时分 + 出生地经度 → 十二宫命盘、生年四化，**并一并算出十二步大限**。" +
    "出生时辰必填；不知道时辰时不要默认成 12 点，应向缘主说明并改用不依赖生时的术法。" +
    "庙旺与三方四正不在这张盘上，解读前必须再调 analyze_ziwei。" +
    "大限顺逆要看性别，所以 gender 尽量给。", {
    type: "object",
    additionalProperties: false,
    required: ["year", "month", "day", "hour"],
    properties: {
      // minute/longitude 必须收：斗数的生时与八字的时柱是同一个十二时辰、同一条真太阳时轴
      // （见 computeZiwei）。这两个字段从前只有 cast_bazi 有，于是同一份生辰、同一次问卦，
      // 八字按缘主报的出生地算、斗数只能按 120°E 估——正是「一校一不校」那个老毛病换了个楼层。
      // 实测 1990-05-01 07:20：报乌鲁木齐/拉萨/成都时八字时支已是卯、斗数仍作辰，命宫整格挪。
      year: NUM, month: NUM, day: NUM, hour: NUM, minute: NUM,
      longitude: { type: "number", description: "出生地东经。缘主报得出出生地就填，能给多准给多准；不知道就别填，盘上会如实标「按标准经线估」。" },
      gender: { enum: ["男", "女", "male", "female"], description: "大限顺逆据此定（阳男阴女顺、阴男阳女逆）。接受表单 wire 值 male/female 或中文男/女，工具会统一归一化。**不知道就别填，也不要猜**——缺了它盘上会如实标「未排大限」，星曜四化照常给。" },
    },
  },
    ["布紫微星盘", "星盘已布"]),
  castTool("huangli", "查询指定日期的黄历：公历日期 → 建除十二神与宜忌；不填日期时查询今天。", {
    type: "object",
    additionalProperties: false,
    properties: { date: { type: "string", description: "YYYY-MM-DD；留空取今日" } },
  },
    ["翻开黄历", "宜忌已明"]),
  castTool("fengshui",
    "八宅风水：出生年份 + 性别（+ 可选出生月日、坐向）→ 命卦与九宫游年八星。" +
    "**命卦按立春换年**：缘主报得出出生月日就一并填，" +
    "生在 1 月 1 日到立春之间的人不调整会命卦翻反；只有年份时盘上会标明未调整。", {
    type: "object",
    additionalProperties: false,
    required: ["year", "gender"],
    properties: {
      year: NUM, month: NUM, day: NUM,
      gender: { enum: ["男", "女", "male", "female"] }, facing: { type: "string" },
    },
  },
    ["定宅之坐向", "方位已定"]),
  // 测字与旁的术不一样：熵源是**缘主自己写下的那个字**（他选什么字本身就是占），
  // 服务端不掷；而「怎么拆」是字形字义的判断，是你的活，不是查表算得出来的。
  // 所以这个工具只替你做一件你做不了的事：把笔画折成卦——**并且在笔画没有权威底本时拒绝折**。
  // 折不出来是常态（笔画表只收姓名常用字），那就按字象断，那才是测字正法。
  castTool("cezi",
    "测字排盘：缘主写下的字 + 你拆出的两半 → 字象记录，笔画收录时另折出卦。" +
    "**不要自己数笔画**：康熙笔画与现代笔画在偏旁上就不一样，数错一画换一个卦，而卦面照样自洽。",
    {
      type: "object",
      additionalProperties: false,
      required: ["char"],
      properties: {
        char: { type: "string", maxLength: 8, description: "缘主所测的字，原样填" },
        upper: { type: "string", maxLength: 8, description: "拆出的上半或左半，如「相」的「木」。拆不开就不填" },
        lower: { type: "string", maxLength: 8, description: "拆出的下半或右半，如「相」的「目」" },
        note: { type: "string", maxLength: 200, description: "你依何拆、看出什么字象，会记进盘面备查" },
      },
    },
    ["端详所测之字", "字象已明"]),
  castTool("xingming", "姓名五格三才：姓 + 名 → 五格数理与三才配置。", {
    type: "object",
    additionalProperties: false,
    required: ["surname", "given"],
    properties: {
      surname: { type: "string" }, given: { type: "string" },
      gender: { type: "string" },
    },
  },
    ["拆姓名字形", "字形已拆"]),
  // 奇门与大六壬**以占时起课**——起课的那一刻就是时辰，这是这两术的规矩，
  // 不是缺省值。所以入参全部留空直接调即可，**绝不要向缘主要时间**。
  // 实测过：不写死这一条，模型会问「那件事发生在什么年月日时」，
  // 缘主报一个回忆里的时辰回来，起出来的课根本不是他此刻问的这一课。
  //
  // 这两术从前只在问卜殿那条路上排得出来：引擎、图形、View 都齐，独独没进对话工具面，
  // 于是道长在聊天里选不了它们，缘主问「往哪个方向去」也只能拿别的术凑。
  castTool("qimen", "时家奇门遁甲：九宫三奇六仪、八门九星八神、值符值使。" +
    "问「往哪个方向去、避开哪边」「此刻宜动宜静」用它。" +
    "**以占时起局——直接空参调用即可，不要向缘主要时间。**", {
    type: "object",
    additionalProperties: false,
    properties: {
      year: NUM, month: NUM, day: NUM,
      hour: { type: "integer", description: "24 小时制。**除非缘主主动指定了别的时刻，否则一律留空**" },
    },
  },
    ["布奇门局", "局已布定"]),
  castTool("liuren", "大六壬：月将加时起课 → 四课、九宗门课体、三传。" +
    "问一件具体事的来龙去脉与走向用它——三传正是「起因-过程-结局」。" +
    "**以占时起课——直接空参调用即可，不要向缘主要时间。** " +
    "所问之事发生在何时不影响起课，起课看的是他此刻来问的这一刻。", {
    type: "object",
    additionalProperties: false,
    properties: {
      year: NUM, month: NUM, day: NUM,
      hour: { type: "integer", description: "24 小时制。**除非缘主主动指定了别的时刻，否则一律留空**" },
    },
  },
    ["起六壬课", "三传已定"]),
  {
    name: ASK_USER_TOOL,
    say: ["备下器具", "器具已备"],
    description:
      "请缘主亲手完成起卦动作或补齐结构化资料。**以下五类交互必须调它**：" +
      "摇六爻（liuyao_shake）、报三个数（meihua_numbers）、摇签筒（qian_tube）、" +
      "报生辰（birth_form）、报出生年份、出生性别与可选住宅朝向（fengshui_form）。" +
      "测字、姓名、面相和手相没有对应卡片；缺少输入时请缘主直接输入文字或上传照片。" +
      "调完本轮就结束，等缘主作答后你会收到他的回复再继续——不要自己替他编数字或生辰。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["kind", "prompt"],
      properties: {
        kind: {
          enum: ["liuyao_shake", "meihua_numbers", "qian_tube", "birth_form", "fengshui_form"],
          description: "交互卡片类型，前端据此渲染对应的仪式界面",
        },
        prompt: {
          type: "string", maxLength: 120,
          description: "引导缘主的那一句，用道长的口吻说，别像系统提示",
        },
        method: { type: "string", description: "本次要起的术，如 liuyao / bazi" },
        topic: {
          type: "string", maxLength: 200,
          description: "缘主真正所问的事；随机型仪式据此把问题写入盘面。不要写成引导语。",
        },
      },
    },
    async run(args, ctx) {
      const kind = String(args.kind ?? "");
      const prompt = String(args.prompt ?? "");
      const method = args.method ? String(args.method) : null;
      const supported = new Set([
        "liuyao_shake", "meihua_numbers", "qian_tube", "birth_form", "fengshui_form",
      ]);
      if (!supported.has(kind)) {
        return modelOnly(JSON.stringify({ error: "unsupported_interaction", kind }));
      }

      // 随机型仪式也属于 Agent 工具能力：Agent 决定何时发起；工具运行时用引擎
      // CSPRNG 一次生成并把不透明 state 交给通用后端保存。模型拿不到改写/重摇入口。
      let state: Record<string, unknown> | undefined;
      let client: Record<string, unknown> | undefined;
      let replayed = false;
      if (kind === "liuyao_shake" || kind === "qian_tube") {
        const prepared = await prepareRitualArtifact(
          kind === "liuyao_shake" ? "liuyao" : "qiufu",
          ctx,
          String(args.topic ?? prompt),
        );
        state = { artifacts: [prepared.artifact] };
        client = prepared.artifact.client;
        replayed = prepared.replayed;
      }

      const sensitive = kind === "birth_form" || kind === "fengshui_form";
      const allowedTools = kind === "birth_form" && (method === "bazi" || method === "ziwei")
        ? [`cast_${method}`, "remember_birth_profile"]
        : kind === "fengshui_form" && method === "fengshui"
          ? ["cast_fengshui"]
          : [];
      if (sensitive && allowedTools.length === 0) {
        throw new Error(
          "invalid_interaction: birth_form 的 method 必须是 bazi/ziwei，fengshui_form 的 method 必须是 fengshui",
        );
      }
      ctx.emit?.({
        type: "ask",
        kind,
        prompt,
        method,
        subject: String(args.topic ?? "").slice(0, 500),
        ...(state ? { state } : {}),
        ...(client ? { client } : {}),
        ...(replayed ? { replayed: true } : {}),
        policy: sensitive
          ? {
              sensitive: true,
              requiresConsent: true,
              consentMessage:
                "登录账号会把本次生辰加密关联到你的档案；访客资料仅用于当前轮排盘。是否同意？",
              retention: kind === "birth_form"
                ? "encrypted-account-archive-or-ephemeral-guest"
                : "ephemeral",
              dataClass: "sensitive.birth",
              allowedTools,
              publicFields: kind === "fengshui_form" ? ["facing"] : [],
            }
          : { sensitive: false },
      });
      return modelOnly(JSON.stringify({
        status: "asked",
        note: "已向缘主发出请求。本轮到此为止，等他作答后再继续，不要替他编造答案。",
      }));
    },
  },
  {
    name: "analyze_liuyao",
    say: ["取用神、察旺衰", "断法已理"],
    description:
      "六爻断法：拿已冻结的盘，算出用神、元神忌神仇神、旺相休囚死、月破、进退神、应期候选。" +
      "**解读六爻前必须先调它**——工具返回是本轮断法依据，不自行重算或改写；字段缺失时如实说明限制。" +
      "你只需判定「所问在问哪个六亲」（这一步要读懂人话，只有你能做）：" +
      "求财问妻财、事业官职问官鬼、房产文书学业问父母、子女平安问子孙、朋友合伙问兄弟。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["yongshen"],
      properties: {
        yongshen: {
          enum: ["妻财", "官鬼", "父母", "子孙", "兄弟"],
          description: "你判定的用神六亲。取错用神满盘皆错，所以要贴着缘主所问来定。",
        },
        question: { type: "string", maxLength: 120, description: "缘主所问，供引擎留痕" },
        // 月建从前是这里的一个可选参数，描述还写着「不知道就别填」——
        // 而缺月建时引擎整段不推旺衰与月破，六爻最要紧的两层就此看模型心情。
        // 月建是起卦日期算得出来的（liuyao.mjs 的 resolveMonthZhi，与八字同一口径），
        // 现在直接在盘上，不再问模型要。
      },
    },
    async run(args, ctx) {
      const artifact = artifactFor(ctx, "liuyao");
      if (!artifact) {
        return modelOnly(JSON.stringify({ error: "missing_chart", detail: "本轮没有可用的六爻盘" }));
      }
      return modelOnly(JSON.stringify(await executeEngine("/liuyao/analyze", {
        chart: artifact.chart,
        yongshen: args.yongshen ?? null,
        question: args.question ?? "",
      })));
    },
  },
  {
    name: "analyze_bazi",
    say: ["推日主强弱与用神", "断法已理"],
    description:
      "八字断法：拿已冻结的四柱，算出得令/得地/得势、强弱倾向、扶抑用神候选与调候提示。" +
      "**解读八字前必须先调它**——工具返回是本轮计算依据，不自行重算或改写；字段缺失或存在争议时如实说明。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        question: { type: "string", maxLength: 120, description: "缘主所问，供引擎留痕" },
      },
    },
    async run(args, ctx) {
      const artifact = artifactFor(ctx, "bazi");
      if (!artifact) {
        return modelOnly(JSON.stringify({ error: "missing_chart", detail: "本轮没有可用的八字盘" }));
      }
      return modelOnly(JSON.stringify(await executeEngine("/bazi/analyze", {
        chart: artifact.chart,
        question: args.question ?? "",
      })));
    },
  },
  {
    name: "analyze_ziwei",
    say: ["察庙旺与三方四正", "断法已理"],
    description:
      "紫微断法：拿已冻结的十二宫，算出主星亮度与三方四正宫组。" +
      "**解读紫微前必须先调它**——亮度与宫组是规则推演，你自己数宫会错。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        question: { type: "string", maxLength: 120, description: "缘主所问，供引擎留痕" },
      },
    },
    async run(args, ctx) {
      const artifact = artifactFor(ctx, "ziwei");
      if (!artifact) {
        return modelOnly(JSON.stringify({ error: "missing_chart", detail: "本轮没有可用的紫微盘" }));
      }
      return modelOnly(JSON.stringify(await executeEngine("/ziwei/analyze", {
        chart: artifact.chart,
        question: args.question ?? "",
      })));
    },
  },
  {
    name: "offer_choices",
    // **有意不写 say**：它自己就把选项摆到缘主面前了，
    // 再报一句「正在备选项」是重复的旁白，只让手记闪一下。
    // 这段描述从前和常驻口径**正面打架**：它举的三个例子里，「你想用哪一术」
    // 与「要不要现在起卦」都被 agent-orchestration 明令禁止（选术是你的职责，
    // 不许推回缘主；同一轮说明理由后直接起卦，不要再问一次同意）。
    // 矛盾指令的代价有两层：抬高触发频次，以及让模型在「该不该调」上犹豫——
    // 而犹豫正是它退回「把调用写成正文」的那一刻（线上 [offer_choices] 泄漏现场）。
    description:
      "给缘主几个可点的选项，用在**真正属于他的选择**上——「先看事业还是感情」" +
      "「问眼前这件事，还是看一段时日的走向」这类。手机上点一下比敲一行字容易得多。" +
      "选项文案用缘主的口吻写（他要说的话），不是你的口吻。" +
      "**不要**用它替你选术，也不要用它问「要不要起卦」：那两件是你自己该定的。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["items"],
      properties: {
        items: {
          type: "array", minItems: 2, maxItems: 4,
          items: { type: "string", maxLength: 16 },
          description: "每条是缘主要说的一句话，如「就用六爻」「先看事业」",
        },
      },
    },
    async run(args, ctx) {
      const items = (Array.isArray(args.items) ? args.items : [])
        .map((x) => String(x).trim()).filter(Boolean).slice(0, 4);
      ctx.emit?.({ type: "choices", items });
      return modelOnly(JSON.stringify({
        status: "offered", count: items.length,
        note: "选项已给到缘主。把话说完就收口，等他点。",
      }));
    },
  },
  {
    name: "read_user_archive",
    say: ["翻阅缘主旧档", "旧档已阅"],
    description:
      "读取当前缘主的长期档案与本卷可用记忆。只读。准备更新、替换或避免重复记录前先调用；" +
      "缘主身份和会话范围由运行时受信注入，模型不提供也不能改写。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
    async run(_args, ctx) {
      return callMemoryBackend(ctx, "/api/internal/agent-memory/context", {}, "context");
    },
  },
  {
    name: "remember_user_fact",
    // 完成文案有意保持中性：200 回包也可能是 stored=false（用户墓碑/用户所有）。
    // 模型必须看 stored/outcome 再决定能否说「记住了」。
    say: ["核对缘主所言", "缘主所言已核对"],
    description:
      "把缘主明确说过、长期成立且值得跨卷记住的一条事实写入受控档案。" +
      "quote 必须逐字照抄缘主原话；不得保存你的推断、断语、生辰、敏感资料或临时情绪。" +
      "修改已有事实前先调用 read_user_archive，并用 replace + existing_id 提议替换。" +
      "只有回包 stored=true 才能说本次已保存；stored=false 时按 outcome 如实说明。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["category", "content", "quote"],
      properties: {
        visibility: {
          type: "string",
          enum: ["user", "internal"],
          description:
            "user（默认）＝缘主在档案页看得见、能改能删的事实。" +
            "internal＝**只给你自己用**的长期记忆：会进你的 system prompt，但不在档案页列出。" +
            "用于「怎么跟这位缘主说话」这类判断——他问事习惯先绕两句、上次解释五行没听懂、" +
            "不爱听长篇大论。这类话摆到他的档案页上只会让人不适，" +
            "但对你续接对话很要紧。注意：缘主导出记忆时仍会看到它，清空与注销也照删。",
        },
        operation: {
          enum: ["add", "replace"],
          default: "add",
          description: "新增用 add（默认）；更新档案中已有事实用 replace。",
        },
        existing_id: {
          type: "integer", minimum: 1,
          description: "operation=replace 时填写 read_user_archive 返回的旧事实 id。",
        },
        category: { type: "string", minLength: 1, maxLength: 32 },
        content: {
          type: "string", minLength: 1, maxLength: 160,
          description: "客观、可核对的一句话；不得加入推断。",
        },
        quote: {
          type: "string", minLength: 2, maxLength: 60,
          description: "缘主在本卷说过的精确原话片段，逐字照抄，不得转述。",
        },
        importance: { type: "integer", minimum: 1, maximum: 5 },
        expires_in_days: {
          type: "integer", minimum: 1, maximum: 3650,
          description: "只给确有期限的事实；长期有效则不填。",
        },
      },
    },
    async run(args, ctx) {
      const operation = args.operation ?? "add";
      if (operation !== "add" && operation !== "replace") {
        throw new Error("invalid_input: operation must be add or replace");
      }
      const existingId = optionalBoundedInteger(args, "existing_id", 1, Number.MAX_SAFE_INTEGER);
      if (operation === "replace" && existingId === undefined) {
        throw new Error("invalid_input: replace requires existing_id from read_user_archive");
      }
      const importance = optionalBoundedInteger(args, "importance", 1, 5);
      const expiresInDays = optionalBoundedInteger(args, "expires_in_days", 1, 3650);
      return callMemoryBackend(ctx, "/api/internal/agent-memory/facts", {
        operation,
        ...(operation === "replace" ? { existingId } : {}),
        category: requiredText(args, "category", 32),
        content: requiredText(args, "content", 160),
        quote: requiredText(args, "quote", 60, { preserveEdges: true, minLength: 2 }),
        ...(importance !== undefined ? { importance } : {}),
        ...(expiresInDays !== undefined ? { expiresInDays } : {}),
      }, "fact");
    },
  },
  {
    name: "remember_user_note",
    say: ["核对缘主长记", "缘主长记已核对"],
    description:
      "把缘主原话中适合形成档案节点的长期人物、事件、主题、见解或地点整理成一篇受控笔记。" +
      "只写用户明确说过的内容，quote 必须逐字来自缘主；不得把你的解读或命运推断写入。" +
      "只有回包 stored=true 才能说本次已保存；stored=false 时按 outcome 如实说明。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["title", "kind", "body", "quote"],
      properties: {
        title: { type: "string", minLength: 1, maxLength: 40 },
        kind: { enum: ["person", "event", "topic", "insight", "place"] },
        body: { type: "string", minLength: 1, maxLength: 800 },
        quote: {
          type: "string", minLength: 2, maxLength: 60,
          description: "缘主在本卷说过的精确原话片段，逐字照抄，不得转述。",
        },
        importance: { type: "integer", minimum: 1, maximum: 5 },
      },
    },
    async run(args, ctx) {
      const importance = optionalBoundedInteger(args, "importance", 1, 5);
      const kind = requiredText(args, "kind", 20);
      if (!["person", "event", "topic", "insight", "place"].includes(kind)) {
        throw new Error("invalid_input: unsupported note kind");
      }
      return callMemoryBackend(ctx, "/api/internal/agent-memory/notes", {
        title: requiredText(args, "title", 40),
        kind,
        body: requiredText(args, "body", 800),
        quote: requiredText(args, "quote", 60, { preserveEdges: true, minLength: 2 }),
        ...(importance !== undefined ? { importance } : {}),
      }, "note");
    },
  },
  {
    name: "remember_user_relationship",
    // 自动关系始终以 auto/未验证入档，用户在档案页修改后才提升为 active。
    say: ["核对人物关系", "人物关系已核对"],
    description:
      "把缘主在本卷明确说出的一个人物称谓及其与缘主的关系关联到关系网。" +
      "person_label 与 relation_type 必须来自缘主语义，quote 必须逐字来自缘主原话；" +
      "不得猜真实姓名、合并同名人物或把盘面推断写成关系。称谓不唯一时先读档，再传 person_id。" +
      "只有 stored=true 才能说本次已关联；stored=false 时按 outcome 如实处理。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["person_label", "relation_type", "quote"],
      properties: {
        person_label: {
          type: "string", minLength: 1, maxLength: 80,
          description: "缘主自己的称谓，如‘我妈’‘伴侣’‘合伙人’，不要补真实姓名。",
        },
        relation_type: {
          type: "string", minLength: 1, maxLength: 32,
          description: "缘主明确表达的关系角色；不要从占断推测。",
        },
        quote: {
          type: "string", minLength: 2, maxLength: 60,
          description: "本卷中缘主说过的精确原话片段，逐字照抄。",
        },
        person_id: {
          type: "integer", minimum: 1,
          description: "仅在 read_user_archive 显示同名或要关联既有人物时填写。",
        },
        closeness: {
          type: "integer", minimum: 1, maximum: 5,
          description: "只有缘主明确表达且有充分依据时填写；不要猜。",
        },
      },
    },
    async run(args, ctx) {
      const personId = optionalBoundedInteger(args, "person_id", 1, Number.MAX_SAFE_INTEGER);
      const closeness = optionalBoundedInteger(args, "closeness", 1, 5);
      return callMemoryBackend(ctx, "/api/internal/agent-memory/relationships", {
        personLabel: requiredText(args, "person_label", 80),
        relationType: requiredText(args, "relation_type", 32),
        quote: requiredText(args, "quote", 60, { preserveEdges: true, minLength: 2 }),
        ...(personId !== undefined ? { personId } : {}),
        ...(closeness !== undefined ? { closeness } : {}),
      }, "relationship");
    },
  },
  {
    name: "remember_birth_profile",
    // stored=false 也可能是访客、用户关闭档案或用户档案冲突，不能先报“已保存”。
    say: ["加密归整生辰", "生辰归档已核对"],
    description:
      "把 birth_form 本轮临时资料加密关联到当前登录账号的生辰档；访客会得到未持久化回执。" +
      "仅当表单回包 persist_profile=true 时调用，且必须使用同一份临时资料，不得从聊天正文猜测。" +
      "此能力需要本轮敏感资料授权；只有 stored=true 才能说已归档。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["year", "month", "day"],
      properties: {
        label: { type: "string", minLength: 1, maxLength: 80 },
        is_self: { type: "boolean", description: "本人默认 true；他人资料必须明确获其同意。" },
        year: { type: "integer", minimum: 1800, maximum: 2200 },
        month: { type: "integer", minimum: 1, maximum: 12 },
        day: { type: "integer", minimum: 1, maximum: 31 },
        hour: { type: "integer", minimum: 0, maximum: 23 },
        minute: { type: "integer", minimum: 0, maximum: 59 },
        timezone: { type: "string", minLength: 1, maxLength: 64 },
        longitude: { type: "number", minimum: -180, maximum: 180 },
        gender: { enum: ["男", "女", "male", "female"] },
        place: { type: "string", minLength: 1, maxLength: 120 },
        calendar: { enum: ["solar", "lunar"] },
      },
    },
    async run(args, ctx) {
      if (!hasGrant(ctx, "sensitive.birth", "remember_birth_profile")) {
        throw new Error(
          "consent_required: 只能保存本轮 birth_form 已明确同意的临时资料，不能从聊天正文绕过。",
        );
      }
      const year = optionalBoundedInteger(args, "year", 1800, 2200);
      const month = optionalBoundedInteger(args, "month", 1, 12);
      const day = optionalBoundedInteger(args, "day", 1, 31);
      if (year === undefined || month === undefined || day === undefined) {
        throw new Error("invalid_input: year, month and day are required");
      }
      const hour = optionalBoundedInteger(args, "hour", 0, 23);
      const minute = optionalBoundedInteger(args, "minute", 0, 59);
      if (hour === undefined && minute !== undefined) {
        throw new Error("invalid_input: minute cannot be supplied without hour");
      }
      const longitude = args.longitude === undefined || args.longitude === null
        ? undefined
        : Number(args.longitude);
      if (longitude !== undefined && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
        throw new Error("invalid_input: longitude must be a finite number from -180 to 180");
      }
      const isSelf = args.is_self === undefined ? true : args.is_self;
      if (typeof isSelf !== "boolean") throw new Error("invalid_input: is_self must be boolean");
      const calendar = args.calendar === undefined ? undefined : requiredText(args, "calendar", 8);
      if (calendar !== undefined && !["solar", "lunar"].includes(calendar)) {
        throw new Error("invalid_input: calendar must be solar or lunar");
      }
      const optionalText = (key: string, maximum: number): string | undefined =>
        args[key] === undefined || args[key] === null ? undefined : requiredText(args, key, maximum);
      const timezone = optionalText("timezone", 64);
      const gender = normalizedGender(args.gender);
      const place = optionalText("place", 120);
      return callMemoryBackend(ctx, "/api/internal/agent-memory/birth-profile", {
        // askId is a trusted runtime binding; a spoofed model field is never read.
        askId: ctx.askId as string,
        ...(args.label !== undefined ? { label: requiredText(args, "label", 80) } : {}),
        isSelf,
        year,
        month,
        day,
        ...(hour !== undefined ? { hour } : {}),
        ...(minute !== undefined ? { minute } : {}),
        ...(timezone !== undefined ? { timezone } : {}),
        ...(longitude !== undefined ? { longitude } : {}),
        ...(gender !== undefined ? { gender } : {}),
        ...(place !== undefined ? { place } : {}),
        ...(calendar !== undefined ? { calendar } : {}),
      }, "birth");
    },
  },
  {
    name: "save_conversation_recap",
    say: ["归整本卷脉络", "本卷脉络已归整"],
    description:
      "把较长对话压成当前卷的连续性摘要，供本卷后续轮次衔接。不是永久事实档案；" +
      "不要加入对话中没有的事实、命运结论或敏感原文。只有长卷确有必要时调用。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["summary"],
      properties: {
        summary: {
          type: "string", minLength: 1, maxLength: 600,
          description: "不超过 600 字的本卷事实性摘要。",
        },
      },
    },
    async run(args, ctx) {
      return callMemoryBackend(ctx, "/api/internal/agent-memory/recap", {
        summary: requiredText(args, "summary", 600),
      }, "recap");
    },
  },
  {
    name: "save_case_summary",
    say: ["整理这一卦的记录", "这一卦的记录已整理"],
    description:
      "把这一卦归整成缘主日后翻得懂的一条问卦记录：背景、你看出的发现、你给的建议、" +
      "以及什么时候回头看。缘主在案卷阁「问卦」里读到的就是它。" +
      "与 save_conversation_recap 不同：那个是给你自己接上下文用的，这个是给缘主读的。\n" +
      "何时调用由你判断——已经给出实质断语、这一卦告一段落时写一次即可；" +
      "同一卷后续再调用会覆盖旧内容，所以答完再写、不必每轮都写。" +
      "空谈客套的一轮不必写。只写这一卷里真出现过的东西，不要补写没说过的结论。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["key_findings"],
      properties: {
        question: {
          type: "string", maxLength: 500,
          description: "缘主此番来问的到底是什么，一句话。留空则沿用系统已记下的。",
        },
        context: {
          type: "string", maxLength: 2000,
          description: "问这一卦时的处境（缘主自己讲的，不是你推的）。",
        },
        key_findings: {
          type: "array", minItems: 1, maxItems: 8,
          items: { type: "string", minLength: 1, maxLength: 120 },
          description: "你从盘上看出的要点，一条一句。",
        },
        recommendations: {
          type: "array", maxItems: 8,
          items: { type: "string", minLength: 1, maxLength: 120 },
          description: "你给缘主的可行建议，一条一句。",
        },
        follow_up_at: {
          type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$",
          description: "建议缘主哪一天回头复盘（YYYY-MM-DD）。说不准就不填。",
        },
      },
    },
    async run(args, ctx) {
      const question = optionalText(args, "question", 500);
      const context = optionalText(args, "context", 2000);
      const followUp = optionalText(args, "follow_up_at", 10);
      return callMemoryBackend(ctx, "/api/internal/agent-memory/case-summary", {
        key_findings: boundedLines(args, "key_findings", 8, 120),
        recommendations: boundedLines(args, "recommendations", 8, 120),
        ...(question !== undefined ? { question } : {}),
        ...(context !== undefined ? { context } : {}),
        ...(followUp !== undefined ? { follow_up_at: followUp } : {}),
      }, "summary");
    },
  },
  {
    name: "record_prophecy",
    say: ["立此一言以待日后", "已立此一言"],
    description:
      "把你这一卦里**可以被验证**的那一句立成预言，存进缘主的记忆库等日后核对。" +
      "缘主会亲手给它盖「应验了 / 未应验」的印——所以它必须是能被核对的具体说法，" +
      "不是「宜守不宜进」这类怎么都说得通的话。\n" +
      "必须带 follow_up_at：没有时限的预言，那个印永远盖不下去。\n" +
      "这是三条记忆工具里唯一允许写**你自己的判断**的：remember_user_note 只记缘主说过的话，" +
      "预言恰恰是你说的话。写不出可核对的具体说法时就别立——立一句含糊的比不立更糟。" +
      "一卦通常至多一条；同名会覆盖，不会堆出两条。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["title", "body", "follow_up_at"],
      properties: {
        title: {
          type: "string", minLength: 1, maxLength: 40,
          description: "预言本身，一句话说完，缘主一眼能对照事实。",
        },
        body: {
          type: "string", minLength: 1, maxLength: 800,
          description: "凭什么这么断（依的哪一处盘面），以及怎样算应验、怎样算没应验。",
        },
        follow_up_at: {
          type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$",
          description: "到哪一天就该见分晓（YYYY-MM-DD）。",
        },
        importance: { type: "integer", minimum: 1, maximum: 5 },
      },
    },
    async run(args, ctx) {
      const importance = optionalBoundedInteger(args, "importance", 1, 5);
      return callMemoryBackend(ctx, "/api/internal/agent-memory/prophecy", {
        title: requiredText(args, "title", 40),
        body: requiredText(args, "body", 800),
        follow_up_at: requiredText(args, "follow_up_at", 10),
        ...(importance !== undefined ? { importance } : {}),
      }, "note");
    },
  },
  {
    name: "search_classics",
    say: ["查阅典籍", "典籍已阅"],
    description:
      "检索策展经典与术数知识。回答术理、名词、经典原意或看盘方法时先调。" +
      "只读——不会改变任何盘面或案卷。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: {
        query: { type: "string", minLength: 2, maxLength: 120 },
        system: { type: "string", description: "限定术数，如 liuyao / meihua / bazi" },
        limit: { type: "integer", minimum: 1, maximum: 4 },
      },
    },
    async run(args, ctx) {
      const system = String(args.system ?? "").trim();
      const query = String(args.query ?? "").trim();
      return modelOnly(await callBackend(ctx, "/api/internal/search-classics", {
        // Corpus selection belongs to the Agent capability. Backend only implements
        // a generic namespace filter whose document tags come from corpus metadata.
        query,
        namespace: system || null,
        limit: Math.min(Number(args.limit ?? 3) || 3, 4),
      }));
    },
  },

  // ── 按名加载口径包 ────────────────────────────────────────
  //
  // system 里那份技能菜单（skills/loader.ts 的 buildSkillMenu）只给「有哪些、
  // 各自何时用」；正文要用这个工具按需取。十三份按需口径包合计几万字，全塞进 system
  // 是不可行的，而**按需加载正是它们该有的用法**。
  //
  // 从前口径包由 backend 单方面装：它按「本轮在断哪一术」查库、把那一份拼进
  // system。后果是道长自己没有取用权——追问轮缘主转问别的事、它想改用别术时，
  // 提示词里装的仍是上一卦那一门的口径（新术口径要等它排完盘才由回包搭车送到）。
  {
    name: "Skill",
    say: ["翻查断法口径", "口径已明"],
    description:
      "按名字读一份完整的术数口径（断法次序、盘面上有什么、什么不许说）。" +
      "system 里的技能菜单列了有哪些以及各自何时用；**定了用哪一门就先把它读进来再断**。" +
      "不确定用哪一门时，也可以先读最贴近的那份看看它的适用边界。只读，不改任何东西。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["name"],
      properties: {
        name: {
          type: "string",
          maxLength: 64,
          description: "菜单里那个反引号里的名字，如 reading-liuyao",
        },
      },
    },
    async run(args, ctx) {
      const name = String(args.name ?? "").trim();
      // 只认菜单里给出的那种名字。放开任意路径等于把容器文件系统交出去——
      // 这个工具的用途是读口径包，不是读文件。
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) {
        return modelOnly(`没有叫「${name}」的口径包。名字请照菜单里反引号中的原样填。`);
      }
      const dirs = ctx.addDirs?.length ? ctx.addDirs : [];
      for (const dir of dirs) {
        const raw = await Bun.file(`${dir}/guides/${name}/SKILL.md`).text().catch(() => "");
        if (raw) {
          // Frontmatter 默认仍不可见；只由 loader 的显式允许键投影执行纪律。
          // 因此模型能看到 forbidden / must_cite，却看不到排序、来源、许可或运营文案。
          const body = projectGuideForModel(raw);
          log.info("skill_loaded", { name, chars: body.length });
          return modelOnly(body);
        }
      }
      // **如实说没有，不要退回一份别的**：道长照着错的口径断，盘面还是自洽的，
      // 缘主看不出来。宁可它知道自己没拿到。
      log.warn("skill_not_found", { name, dirs: dirs.length });
      return modelOnly(`没有找到「${name}」这份口径。菜单里列出的才有；` +
        `若菜单是空的，说明口径包没挂进来，请照实告诉缘主你手边没有这一门的断法，不要凭记忆断。`);
    },
  },
];

// **注意这里没有的东西**：任意写库、扣额度、改卦盘等开放式业务工具。
// 长期记忆是刻意收敛的例外：Agent 只能调上面列明的固定契约，身份与 scope 由
// ToolCtx 受信注入；同意、quote 溯源、敏感过滤、权威与幂等仍由 backend 强制。
// 六爻/求签的熵源位于 ask_user 的 Agent 工具实现中：模型能决定发起仪式，不能提供
// 爻值/签号，也不能绕开 session/ask 幂等账本重摇。

export const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export function toolNames(): string[] {
  return TOOLS.map((t) => t.name);
}

/** 测试用：清空幂等账本。生产不调。 */
export function resetCastLedger(): void {
  castLedger.clear();
  ritualFlights.clear();
}
