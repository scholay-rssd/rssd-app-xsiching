// 千问运行策略 —— **整个系统里这些数字只有这一份**。
//
// 从前它们是后台可填的表单项：最大输入、最大输出、思考开关、思考预算、缓存模式、
// 并行工具、工具流式、视觉像素、高分辨率……九项，分散在
// backend/app/harness/config.py 的 _EDITABLE、schemas.py 的字段校验、
// AdminHarness.jsx 的输入框、executor/client.py 的 wire shape、
// providerStore 的 QwenOptions、adapter 的 buildQwenRequestBody 六处各 clamp 一遍。
//
// **这是一个只会配错、不会配对的面。** 它要求管理员知道「思考与正文共用同一个完成窗」
// 「显式缓存边界是消息级」「强制工具选择时千问不接受思考」这类只有读过实现才知道的事；
// 而配错的表现全是静默的——道长少想两步、缓存命中率掉一半、长会话提前截断，
// 界面上一切正常。这些不是运营决策，是实现细节，属于代码。
//
// 于是收成一句话：**后台只填「连哪儿、用哪个模型、拿什么密钥」，其余按官方文档在这里定死。**
//
// 官方规格来源（2026-08 核对）：
//   https://help.aliyun.com/zh/model-studio/qwen3-7-flash        模型规格
//   https://help.aliyun.com/zh/model-studio/deep-thinking        思考参数
//   https://help.aliyun.com/zh/model-studio/vision               视觉像素
//
// 改这里的任何一个数之前先读一遍下面那条理由；理由不成立了再改数。

/**
 * 默认模型。后台可以改填别的千问模型名，这只是没填时的兜底。
 *
 * **下面这套数是照 qwen3.7-flash 这一档的规格定的**（1M 上下文 / 131k 输出 /
 * 262k 思维链）。换成同档的千问模型（qwen3.7-plus、带日期的快照）没问题；
 * 换成一个窗口小得多的模型，200k 软窗和 32k 输出上限就可能超出它的真实能力。
 *
 * 那种情况**不会静默算错**，会走已有的两条路显性暴露：
 *   · 输入超窗 → 上游回 context 溢出 → turnLoop 的反应式压缩按 contextWindow 重压后重试；
 *   · 输出上限超模型上限 → 上游回一个带明确上限的 400 → adapter 做一次有界钳制重试。
 * 两条都比「悄悄少想两步」好查。但要长期跑一个小窗模型，该改的是这个文件，不是后台。
 */
export const DEFAULT_QWEN_MODEL = "qwen3.7-flash";

/**
 * 模型名形状。与 backend `harness/config.py` 的 `_MODEL_NAME` 同一条规则。
 *
 * 只校验形状，不查白名单——白名单挡不住任何安全问题（密钥去向已由端点校验锁死在
 * 阿里云百炼），只会挡住新模型：百炼每出一版新 flash 就要改代码发版才能用。
 *
 * 但**形状还是要校验**。此前 `body.model` 在三条路径上全裸奔（/api/turn/stream、
 * /api/complete、PushConfig 的 normalizeModels），任意字符串能一路落到上游请求的
 * `model:` 字段，指向任意百炼模型——账单与后台配置脱钩，且不留痕。
 */
export const QWEN_MODEL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function isValidModelName(value: unknown): boolean {
  return QWEN_MODEL_NAME.test(String(value ?? "").trim());
}

/**
 * 厂商硬规格。**只作钳制天花板，不作默认值**——不能因为模型有 1M 窗口
 * 就把整卷历史全回传，那是账单不是能力。
 */
export const QWEN_SPEC = {
  /** 上下文窗口（输入 + 输出）。 */
  contextWindow: 1_000_000,
  /** 非思考模式最大输入。 */
  maxInputTokens: 991_808,
  /** 思考模式最大输入（比上面低 8,192）。 */
  maxThinkingInputTokens: 983_616,
  /**
   * 最大输出（含思考链 + 可见正文）。
   *
   * 这里从前写的是 65,536，注释说「官方中英文页 65,536/131,072 冲突，取保守交集」。
   * 2026-08 复核官方模型页：131,072，中英文页已一致。65,536 是个真会咬人的错值——
   * 它是 min() 里最小的那一项，任何更大的请求上限都被它悄悄砍半，
   * 而 stop_reason=max_tokens 只会表现为「道长话说到一半」。
   */
  maxOutputTokens: 131_072,
  /** 最大思维链长度（模型规格）。 */
  maxThinkingChainTokens: 262_144,
  /** thinking_budget 这个**参数**本身的取值范围上限（deep-thinking 文档：1~32768）。 */
  maxThinkingBudget: 32_768,
} as const;

/**
 * 应用软策略。这是道长实际跑的那套数。
 *
 * 上下文口径：**软窗 200,000 = 输入软预算 + 单轮输出上限**，两者相加恰好等于软窗，
 * 这个恒等式被 turnLoop 的压缩墙直接使用（reactiveBudget = contextWindow - outputCap），
 * 破坏它就会出现「压缩后仍溢出、重试还溢出」的死循环。改任何一项都要保持相加为 200,000。
 */
export const QWEN_POLICY = {
  /**
   * 应用上下文软窗。刻意收在 200k 而不是厂商的 1M：
   * 1M 窗口的价值在一次性长文档，而道长是多轮对话——把整卷历史每轮全量回传，
   * 换来的不是更聪明，是线性增长的账单和越来越慢的首字。
   */
  contextWindow: 200_000,

  /**
   * 单轮输出上限（思考 + 可见正文合计，千问把两者算在同一个完成窗里）。
   *
   * 32,768 ≈ 两万字中文，远超任何一篇断语；留这么宽是为了长卦盘解读不被腰斩，
   * 而不是真打算写这么长——它是上限不是配额，实际只按生成量计费。
   */
  maxOutputTokens: 32_768,

  /**
   * 输入软预算 = contextWindow - maxOutputTokens。超过即主动 prune/摘要/截工具结果，
   * 都压不下才在打出去之前拒绝（turnLoop 的 input_budget 分支）。
   */
  get inputBudgetTokens(): number {
    return this.contextWindow - this.maxOutputTokens;
  },

  /**
   * 思考模式。qwen3.7-flash 是 thinking-native 模型，官方默认 enable_thinking=true，
   * 全关会牺牲断法推理质量；所以开着，但取**最小档预算**。
   *
   * 1,024 token 够它把「此事该用六爻还是梅花」想明白，又不至于每轮多烧一整段思考链。
   * 注意 adapter 仍会做两件事：强制工具选择时确定性关闭思考（千问不支持），
   * 以及保证 thinking_budget ≤ maxOutput - 512，给可见正文留话。
   */
  thinkingEnabled: true,
  thinkingBudgetTokens: 1_024,

  /**
   * 显式上下文缓存：在稳定 system 前缀（语言纪律 + 随镜像发布的口径包）上打
   * cache_control:{type:"ephemeral"}。缓存只省费用和时延，**不从上下文占用里扣 token**。
   * 千问的缓存截断粒度是消息级，所以动态内容（日期、记忆、轮内指令）必须在 marker 之后，
   * 这条纪律由 turnLoop.appendUncachedPlatformContext 保证，不是这里的开关能管的。
   */
  explicitCache: true,

  /** 允许一轮并行调多个互不依赖的工具；执行层会把记忆写自动串行。 */
  parallelToolCalls: true,

  /**
   * 工具参数不流式。道长的工具参数里有大 object/array（盘面、断语结构），
   * 流式分片重组出格式错误的概率明显高于省下的那点首字时延。
   */
  toolStream: false,

  /**
   * 单图最大像素。官方默认 2,621,440 = 2560 × 32 × 32（每视觉 token ≈ 32×32 像素，
   * 约 2,560 token/图）。超过会被自动缩放，不会报错——所以这个值的意义是
   * 「一张图最多值多少 token」，不是「能不能传」。
   */
  visionMaxPixels: 2_621_440,

  /**
   * 高分辨率视觉模式。开启会忽略上面的像素上限、把单图视觉预算抬到 16k token。
   * 道长看的是手相、面相、罗盘照片这类，2,560 token 足够；开着等于每张图贵六倍。
   */
  visionHighResolution: false,
} as const;

/** 本轮实际输出上限 = min(应用策略, 调用点请求值, 厂商硬上限)。 */
export function resolveOutputTokens(requested?: number | null): number {
  const wanted = typeof requested === "number" && Number.isFinite(requested) && requested > 0
    ? Math.trunc(requested)
    : QWEN_POLICY.maxOutputTokens;
  return Math.max(1, Math.min(wanted, QWEN_POLICY.maxOutputTokens, QWEN_SPEC.maxOutputTokens));
}

/**
 * 本轮上下文软窗 / 输入软预算：**调用点只能往小压，压不上去。**
 *
 * 这两个数从前是从请求体裸取的（`body.inputBudget > 0 ? body.inputBudget : 策略值`），
 * 没有 Math.min。那等于把刚关掉的第二真源又开了一条缝，而且是最贵的那条：
 * inputBudget 是 turnLoop 主动压缩墙**唯一**的阈值来源（turnLoop 的 input_budget 分支），
 * 把它抬上去，四道主动墙一起失效，单次 prompt 的真实天花板变成厂商的 991,808，
 * 账单按接近 1M 档走——而后台什么都看不到，界面全绿。
 *
 * 保留「收下显式值」是为了滚动发布窗口里的旧 backend，但那个兼容只该允许更保守，
 * 不该允许更放肆。
 */
export function resolveContextWindow(requested?: number | null): number {
  const wanted = typeof requested === "number" && Number.isFinite(requested) && requested > 0
    ? Math.trunc(requested)
    : QWEN_POLICY.contextWindow;
  return Math.max(1, Math.min(wanted, QWEN_POLICY.contextWindow));
}

export function resolveInputBudget(requested?: number | null): number {
  const wanted = typeof requested === "number" && Number.isFinite(requested) && requested > 0
    ? Math.trunc(requested)
    : QWEN_POLICY.inputBudgetTokens;
  return Math.max(1, Math.min(wanted, QWEN_POLICY.inputBudgetTokens));
}

/** 思考预算钳制：受参数上限、思维链上限，以及「给可见正文留 512」三条约束。 */
export function resolveThinkingBudget(requested: number, outputTokens: number): number {
  return Math.max(1, Math.min(
    Math.trunc(requested),
    QWEN_SPEC.maxThinkingBudget,
    QWEN_SPEC.maxThinkingChainTokens,
    outputTokens - 512,
  ));
}
