// 这个文件此前是空白的——而 MARKERS 那张表正因为没人钉，才会随事故漂移：
// P0-5 见到 DSML 就只加 DSML，等同一个模型改吐 Anthropic 的 <invoke> 时整条防线视而不见。
//
// 所以这里钉的是**一类**行为：任何工具调用协议的字面语法都不许流到缘主眼前，
// 而正常的中文断语（含合法的 [情绪|动作] 标签与【卦名】方括号）一个字都不许被吃掉。
import { describe, expect, test } from "bun:test";

import { ProtocolLeakGuard, containsProtocolMarker, stripProtocolMarkers } from "./leakGuard.ts";

/** 一次喂完的便捷断言：返回放行出来的文本。 */
function pass(text: string): { out: string; tripped: boolean } {
  const guard = new ProtocolLeakGuard();
  const out = guard.feed(text) + guard.flush();
  return { out, tripped: guard.tripped };
}

describe("协议泄漏熔断", () => {
  // 每一行都是真实见过、或同族协议里等价的写法。新接 provider 就往这里加。
  const LEAKS: [string, string][] = [
    ["DeepSeek DSML", "<｜｜DSML｜｜tool_calls>"],
    ["DeepSeek 工具起手", "<｜tool▁calls▁begin｜>"],
    ["DeepSeek 半角变体", "<|tool_calls_begin|>"],
    ["Anthropic 函数块", "<function_calls>"],
    ["Anthropic 调用起手", '<invoke name="offer_choices">'],
    ["Anthropic 调用收尾", "</invoke>"],
    ["Anthropic 入参", '<parameter name="items">'],
    ["Anthropic 结果块", "<function_results>"],
    ["开源模型工具块", "<tool_call>"],
    ["python_tag", "<|python_tag|>"],
    // 最短稳定前缀的意义：属性/空白/命名空间会变，写死完整标签就会被绕过
    ["Anthropic 收尾带空格", "</invoke >"],
    ["ChatML 边界", "<|im_start|>"],
    ["Llama 头部", "<|start_header_id|>"],
    ["Llama 终止", "<|eot_id|>"],
    ["harmony 频道", "<|channel|>"],
    ["Kimi 工具段", "<|tool_calls_section_begin|>"],
    ["GLM 观察位", "<|observation|>"],
    ["Qwen-Agent 函数", "✿FUNCTION✿:"],
  ];

  for (const [name, marker] of LEAKS) {
    test(`拦得住：${name}`, () => {
      const { out, tripped } = pass(`贫道先说到这里。${marker}后面是协议残渣`);
      expect(tripped).toBe(true);
      expect(out).toBe("贫道先说到这里。");
      expect(out).not.toContain(marker);
      expect(containsProtocolMarker(`x${marker}y`)).toBe(true);
    });
  }

  // 线上现场：模型把工具调用写成了正文，尾巴留着 </invoke>。
  test("线上现场：offer_choices 被写成正文", () => {
    const { out, tripped } = pass(
      "缘主今日来问，是想探一件眼前具体的事，还是想看看一段时日里的运程走向？\n" +
        '[offer_choices]- 就看看最近的财运进项- 想端正全年的用度规划</invoke>',
    );
    expect(tripped).toBe(true);
    expect(out).not.toContain("</invoke>");
    expect(out).toContain("缘主今日来问");
  });

  test("delta 把 marker 切碎也拦得住（跨帧 holdback）", () => {
    const guard = new ProtocolLeakGuard();
    expect(guard.feed("先说到这里。</invo")).toBe("先说到这里。");
    expect(guard.feed("ke>后面全是残渣")).toBe("");
    expect(guard.tripped).toBe(true);
  });

  test("方括号属性表：梅花起卦那次的现场原文", () => {
    // 线上现场：模型把 ask_user 的入参照着 schema 抄成了正文，缘主看到一段道长的话
    // 后面挂着一串英文键值对，而报数卡片从未出现——仪式没起，对话就停在那里。
    const { out, tripped } = pass(
      "这样吧，请您平复一下心绪，想着事业的迷茫与走向，随口感应报出三个数字来起卦。\n\n" +
      '[prompt="请报三个数字",\nkind="meihua_numbers"]',
    );
    expect(tripped).toBe(true);
    expect(out).not.toContain("meihua_numbers");
    expect(out).not.toContain("prompt=");
    // 前面那段正经的话要原样留下——熔断是从 marker 起一刀切，不是整段丢掉。
    expect(out).toContain("随口感应报出三个数字来起卦");
  });

  test("键序颠倒、全角方括号一样拦得住", () => {
    for (const leak of [
      '[kind="liuyao_shake", prompt="请摇六次"]',
      '【kind="qian_tube", prompt="摇签筒"】',
      '[method="bazi", topic="事业"]',
    ]) {
      const { tripped } = pass("先说一句。" + leak);
      expect(tripped, leak).toBe(true);
    }
  });

  test("熔断之后余下全吞，不放任何一个字过去", () => {
    const guard = new ProtocolLeakGuard();
    guard.feed("<function_calls>");
    expect(guard.feed("这一段无论如何都不该出现")).toBe("");
    expect(guard.flush()).toBe("");
  });
});

describe("正常断语一个字都不许被吃掉", () => {
  const CLEAN = [
    "[smile|nod]贫道，见过缘主。",
    "[grave|zoom]此爻动得急，须细看一步。",
    "【乾卦】主刚健，宜自强不息。",
    "损上益下，民说无疆。",
    "缘主今日来问，是想探一件眼前具体的事？",
    // 半角方括号里是中文：正文里偶尔会有，不该被当协议
    "[乾]与[坤]相对而立。",
    // 方括号属性表那条只认「ASCII 键名 + =\"」；中文方括号、纯中文等号都不算
    "【子平真诠】有云：用神为纲。",
    "此局[体用]相生，不必强解。",
    "他问我「prompt 是什么」，我说那是洋人的说法。",
    // 单个尖括号是正常标点用法，不构成任何 marker
    "此事宜缓不宜急<三日后再看>。",
    // 竖线与不等号都在正文里出现过，不许因为 `<|` 之类的粗前缀被误伤
    "甲 < 乙 < 丙，次第分明。",
    "此爻|那爻，各有所主。",
  ];

  for (const text of CLEAN) {
    test(`放行：${text.slice(0, 18)}`, () => {
      const { out, tripped } = pass(text);
      expect(tripped).toBe(false);
      expect(out).toBe(text);
      expect(containsProtocolMarker(text)).toBe(false);
    });
  }
});

describe("history 消毒", () => {
  test("从 marker 起一刀切，残渣绝不回喂下一 round", () => {
    expect(stripProtocolMarkers("正文在此。</invoke>{\"a\":1}")).toBe("正文在此。");
    expect(stripProtocolMarkers("正文在此。")).toBe("正文在此。");
  });
});
