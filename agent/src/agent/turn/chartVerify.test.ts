import { describe, expect, test } from "bun:test";
import {
  buildChartCorrective,
  factsFromChart,
  shouldHoldReading,
  verifyReadingAgainstChart,
  yongshenFromMessages,
} from "./chartVerify.ts";

const liuyao = {
  system: "liuyao",
  chart: {
    primary: { name: "风雷益" },
    changed: { name: "风火家人" },
    day: { ganzhi: "甲子" },
  },
};

const bazi = {
  system: "bazi",
  chart: {
    pillars: [
      { name: "年柱", ganzhi: "庚午" },
      { name: "月柱", ganzhi: "壬午" },
      { name: "日柱", ganzhi: "辛亥" },
      { name: "时柱", ganzhi: "甲午" },
    ],
  },
};

const ziwei = {
  system: "ziwei",
  chart: { sihua: { 禄: "武曲", 权: "天府", 科: "天相", 忌: "太阳" } },
};

describe("factsFromChart", () => {
  test("reads liuyao gua and day pillar", () => {
    const facts = factsFromChart("liuyao", liuyao.chart);
    expect(facts.hexagrams).toEqual(["益", "家人"]);
    expect(facts.ganzhi).toEqual([{ role: "日柱", value: "甲子" }]);
  });

  test("reads meihua three plates", () => {
    const facts = factsFromChart("meihua", {
      ben: { name: "泽火革" },
      hu: { name: "泽天夬" },
      bian: { name: "泽山咸" },
    });
    expect(facts.hexagrams).toEqual(["革", "夬", "咸"]);
  });
});

describe("verifyReadingAgainstChart", () => {
  test("opaque chart stays unchecked", () => {
    const result = verifyReadingAgainstChart("这张盘明明写凶，贫道偏说大吉。", [{
      system: "future_oracle",
      chart: { luck: "凶" },
    }]);
    expect(result.consistent).toBeNull();
    expect(result.status).toBe("unchecked");
    expect(result.conflicts).toEqual([]);
    expect(shouldHoldReading([{ system: "future_oracle", chart: { luck: "凶" } }])).toBe(false);
  });

  test("matching reading is consistent", () => {
    const result = verifyReadingAgainstChart(
      "本卦为益，变卦家人。日柱为甲子，宜小步增益。",
      [liuyao],
    );
    expect(result.consistent).toBe(true);
    expect(result.status).toBe("verified");
    expect(result.coverage.checkedClaims).toBeGreaterThan(0);
    expect(result.conflicts).toEqual([]);
    expect(shouldHoldReading([liuyao])).toBe(true);
  });

  test("wrong ben gua is a conflict", () => {
    const result = verifyReadingAgainstChart("本卦为乾，此事大吉。", [liuyao]);
    expect(result.consistent).toBe(false);
    expect(result.conflicts[0]).toMatchObject({ kind: "hexagram", claimed: "乾" });
  });

  test("本卦与变卦交换即使名称都在盘上也会冲突", () => {
    const result = verifyReadingAgainstChart("本卦为风火家人，变卦为风雷益。", [liuyao]);
    expect(result.consistent).toBe(false);
    expect(result.status).toBe("conflict");
    expect(result.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "hexagram", role: "primary", claimed: "家人", expected: ["益"] }),
      expect.objectContaining({ kind: "hexagram", role: "changed", claimed: "益", expected: ["家人"] }),
    ]));
  });

  test("纯卦全名与简称归一到同一个角色事实", () => {
    const result = verifyReadingAgainstChart("本卦为乾。", [{
      system: "liuyao",
      chart: { primary: { name: "乾为天" } },
    }]);
    expect(result).toMatchObject({ consistent: true, status: "verified", conflicts: [] });
  });

  test("有盘但没有可识别声明时不冒充一致性通过", () => {
    const result = verifyReadingAgainstChart("此事先缓后进，三日后再复盘。", [liuyao]);
    expect(result.consistent).toBeNull();
    expect(result.status).toBe("no_detected_claim");
    expect(result.coverage).toMatchObject({ detectedClaims: 0, checkedClaims: 0 });
  });

  test("contrast without assertion is not a conflict", () => {
    const result = verifyReadingAgainstChart("此卦不是去讲乾坤对待，本卦为益即可。", [liuyao]);
    expect(result.consistent).toBe(true);
  });

  test("wrong day pillar is a conflict", () => {
    const result = verifyReadingAgainstChart("日柱为乙丑，旬空在申酉。", [liuyao]);
    expect(result.consistent).toBe(false);
    expect(result.conflicts[0].kind).toBe("ganzhi");
  });

  test("bazi pillar mismatch", () => {
    const result = verifyReadingAgainstChart("年柱为甲子，日主偏弱。", [bazi]);
    expect(result.consistent).toBe(false);
    expect(result.conflicts[0].claimed).toBe("年柱甲子");
  });

  test("ziwei sihua mismatch", () => {
    const result = verifyReadingAgainstChart("紫微化禄在命宫。", [ziwei]);
    expect(result.consistent).toBe(false);
    expect(result.conflicts[0].claimed).toBe("紫微化禄");
  });

  test("yongshen mismatch uses analyze result", () => {
    const messages = [{
      role: "user",
      content: [{ type: "tool_result", content: '{"duanfa":{"yongshen":{"wanted":"官鬼"}}}' }],
    }];
    expect(yongshenFromMessages(messages)).toBe("官鬼");
    const result = verifyReadingAgainstChart("用神为妻财，求财可成。", [liuyao], messages);
    expect(result.conflicts.some((item) => item.kind === "yongshen" && item.claimed === "妻财")).toBe(true);
  });

  test("corrective names the mismatch and stays internal", () => {
    const result = verifyReadingAgainstChart("本卦为乾。", [liuyao]);
    const directive = buildChartCorrective(result);
    expect(directive).toContain("【内部纠偏指令");
    expect(directive).toContain("乾");
    expect(directive).toContain("益");
  });
});
