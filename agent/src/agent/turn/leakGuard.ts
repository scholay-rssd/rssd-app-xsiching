// DSML/内部协议标记的流式泄漏熔断(2026-07 审计 P0-5:deepseek 把 <｜｜DSML｜｜tool_calls>
// 原文吐进用户可见正文,7 会话、6/7 在末轮 = 终稿损坏)。
//
// 机制:两条 delta 通路(text/thinking)在 turnLoop 汇合点各挂一个 ProtocolLeakGuard;
// delta 分帧会把 marker 切碎,故持 holdback 尾巴跨帧匹配。命中即「熔断」:该 content 块
// 余下文本全部吞掉(**绝不下发给前端/journal**),置 tripped 由 turnLoop 做轮级裁决
// (history 消毒 + 有界重试或如实报错)。误伤面 = 正文真的在讨论这些特殊 token(极小众,
// 且只截断讨论文本、不炸轮)。

// 这张表守的是**一类**故障，不是某一次事故里见过的那几个字符串。
//
// 上一版只列了 DeepSeek 的 DSML 家族——因为 P0-5 那次它吐的正好是那几个。
// 后来同一个模型（deepseek 走 api.deepseek.com/anthropic 兼容端点）改吐
// Anthropic 风格的 `<invoke name="offer_choices">…</invoke>`，一个字符都不沾 DSML，
// 于是整条防线视而不见，XML 一路穿到缘主眼前。
//
// 结论：模型**用哪种语法**把工具调用写成正文，是它和上游兼容层的事，我们猜不准。
// 所以这里按「市面上的工具调用协议长什么样」全列一遍；新接一个 provider 就来加一行，
// 并在 leakGuard.test.ts 里补一条样例。
const MARKERS = [
  // DeepSeek DSML（P0-5 现场）
  "<｜DSML｜",
  "<｜｜DSML｜｜",
  "<|DSML|",
  "<|｜DSML｜|",
  "<｜tool▁calls▁begin｜",
  "<｜tool▁call▁begin｜",
  "<｜tool_calls_begin｜",
  "<|tool▁calls▁begin|",
  "<|tool▁call▁begin|",
  "<|tool_calls_begin|",
  // Anthropic 风格函数调用 XML。一律取**最短稳定前缀**（不写完整标签）：
  // 属性、空白、命名空间前缀都会变，写死 `</invoke>` 就会被 `</invoke >` 绕过。
  // 收尾标签必须单列：模型常常只把尾巴漏出来（起手那半截被当成真 tool_use 解析掉了），
  // 线上那个孤零零的 `</invoke>` 正是这一半。
  "<function_calls",
  "</function_calls",
  "<function_results",
  "</function_results",
  "<invoke",
  "</invoke",
  "<parameter name=",
  "</parameter",
  // 其它模型家族的工具调用包裹。当前上游已收口为 Qwen OpenAI-compatible，
  // 但历史消息和模型退化仍可能泄出这些字面，因此熔断表保留跨家族防御。
  // 只收**不可能出现在自然语言里**的形态——`<|…|>` 这类逐条写全名，
  // 不用 `"<|"` 当前缀，那会把正文里的数学/箭头写法误伤掉。
  "<tool_call>",
  "</tool_call>",
  "<|python_tag|>",
  "<|tool▁sep|>",
  "<｜tool▁sep｜>",
  "<|tool_calls_section_begin|>",
  "<|tool_call_begin|>",
  "<|tool_call_argument_begin|>",
  "<|im_start|>",
  "<|im_end|>",
  "<|start_header_id|>",
  "<|end_header_id|>",
  "<|eom_id|>",
  "<|eot_id|>",
  "<|observation|>",
  // OpenAI harmony：`<|channel|>commentary to=functions.x<|message|>`
  "<|channel|>",
  "<|constrain|>",
  "<|call|>",
  // Qwen-Agent 的函数调用分隔符
  "✿FUNCTION✿:",
  "✿ARGS✿:",
  // 方括号属性表：`[prompt="请报三个数字", kind="meihua_numbers"]`
  //
  // 线上现场（梅花起卦）：模型把 ask_user 的入参**照着 schema 抄成了正文**，
  // 于是缘主看到的是一段道长的话后面挂着一串英文键值对，而那张报数卡片从未出现——
  // 仪式没起、对话就停在那里。
  //
  // 为什么既有两道防线都没拦住：
  //   · agent 侧这张表当时只收 XML / DSML / <|…|> 这几类**包裹型**语法；
  //   · backend 的 _TOOL_BRACKET_RE 认的是「方括号里一个蛇形标识符」
  //     （offer_choices 那种），而 `prompt` / `kind` 里**一个下划线都没有**，
  //     且它写成了跨行的 key="value" 对，正则的 [^\n] 也不跨行。
  //
  // 取**最短稳定前缀** `[键="`：键名后面跟等号再跟双引号，这个形状不可能出现在
  // 断语里——中文正文里的方括号写的是卦名、爻位、书名，不会带 ASCII 键名和 `="`。
  // 只列 ask_user 的四个入参：它是唯一一个「模型正在对缘主说话」的工具，
  // 也就是最容易从调用滑进叙述的那个。别的工具要是也漏了，照这里加一行。
  '[prompt="',
  '[kind="',
  '[method="',
  '[topic="',
  '【prompt="',
  '【kind="',
  '【method="',
  '【topic="',
];
const MAX_HOLD = Math.max(...MARKERS.map((m) => m.length)) - 1;

function firstMarkerIndex(s: string): number {
  let min = -1;
  for (const m of MARKERS) {
    const i = s.indexOf(m);
    if (i >= 0 && (min < 0 || i < min)) min = i;
  }
  return min;
}

// buf 尾部「可能是某 marker 前缀」的最长后缀(至多 maxLen):跨帧匹配的 holdback。
function longestMarkerPrefixSuffix(buf: string, maxLen: number): string {
  const upper = Math.min(maxLen, buf.length);
  for (let len = upper; len > 0; len--) {
    const tail = buf.slice(buf.length - len);
    for (const m of MARKERS) {
      if (m.length > len && m.startsWith(tail)) return tail;
    }
  }
  return "";
}

export class ProtocolLeakGuard {
  private tail = "";
  tripped = false;
  passedChars = 0; // 熔断前已放行的干净字符数(turnLoop 重试决策用)

  // 返回可安全下发的部分;tripped 后恒返 ""(余下全吞)。
  feed(text: string): string {
    if (this.tripped) return "";
    const buf = this.tail + text;
    const hit = firstMarkerIndex(buf);
    if (hit >= 0) {
      this.tripped = true;
      const clean = buf.slice(0, hit);
      this.tail = "";
      this.passedChars += clean.length;
      return clean;
    }
    const keep = longestMarkerPrefixSuffix(buf, MAX_HOLD);
    this.tail = keep;
    const out = buf.slice(0, buf.length - keep.length);
    this.passedChars += out.length;
    return out;
  }

  // 块/流结束时放出无害尾巴(未构成完整 marker 的前缀是正常文本)。
  flush(): string {
    if (this.tripped) return "";
    const t = this.tail;
    this.tail = "";
    this.passedChars += t.length;
    return t;
  }
}

// history 消毒:marker 起一刀切 —— 其后是协议载荷,不是给人看的,也绝不回喂下一 round/seed。
export function stripProtocolMarkers(text: string): string {
  const i = firstMarkerIndex(text);
  return i >= 0 ? text.slice(0, i) : text;
}

export function containsProtocolMarker(text: string): boolean {
  return firstMarkerIndex(text) >= 0;
}
