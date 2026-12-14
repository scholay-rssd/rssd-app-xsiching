import { describe, expect, test } from "bun:test";

import { executeEngine } from "../server/engine.ts";
import {
  buildArtifactPresentation,
  type ArtifactPresentation,
} from "./presentation.ts";

const EXPECTED_LAYOUT: Record<string, string> = {
  liuyao: "liuyao_transition",
  meihua: "meihua_flow",
  bazi: "bazi_pillars",
  ziwei: "ziwei_palace",
  huangli: "huangli_almanac",
  xingming: "xingming_grid",
  fengshui: "fengshui_grid",
  qiufu: "qiufu_lot",
  qimen: "qimen_grid",
  liuren: "liuren_ke",
};

const EXPECTED_DECOR: Record<string, { seal: string; art: string }> = {
  liuyao: { seal: "盘", art: "/dao-flat/scene-liuyao.webp" },
  meihua: { seal: "梅", art: "/dao-flat/scene-meihua.webp" },
  bazi: { seal: "柱", art: "/dao-flat/scene-bazi.webp" },
  ziwei: { seal: "星", art: "/dao-flat/scene-ziwei.webp" },
  huangli: { seal: "历", art: "/dao-flat/scene-huangli.webp" },
  xingming: { seal: "名", art: "/dao-flat/scene-xingming.webp" },
  fengshui: { seal: "宅", art: "/dao-flat/scene-fengshui.webp" },
  qiufu: { seal: "签", art: "/dao-flat/scene-qiufu.webp" },
  qimen: { seal: "奇", art: "/dao-flat/scene-qimen.webp" },
  liuren: { seal: "壬", art: "/dao-flat/scene-liuren.webp" },
  cezi: { seal: "盘", art: "/dao-flat/scene-meihua.webp" },
};

function expectSafeEnvelope(visual: ArtifactPresentation, expectedSystem: string): void {
  expect(visual.schema_version).toBe("visual-reading.v1");
  expect(visual.system).toBe(expectedSystem);
  expect(Array.isArray(visual.semantic_graph.nodes)).toBe(true);
  expect(Array.isArray(visual.semantic_graph.edges)).toBe(true);
  expect(Array.isArray(visual.regions)).toBe(true);
  expect(Array.isArray(visual.insight_layers)).toBe(true);
  expect(Array.isArray(visual.evidence)).toBe(true);
  expect(visual.semantic_graph.nodes.length).toBeGreaterThan(0);
  expect(visual.insight_layers[0]?.kind).toBe("foundation");
  expect(typeof visual.summary.name).toBe("string");
  expect(visual.summary.name.length).toBeGreaterThan(0);
  expect(visual.summary.sub === null || typeof visual.summary.sub === "string").toBe(true);
  expect(visual.summary.verdict === null || typeof visual.summary.verdict === "string").toBe(true);
  expect(Array.isArray(visual.summary.tags)).toBe(true);
  expect(visual.summary.yao === null || Array.isArray(visual.summary.yao)).toBe(true);
  expect(Array.isArray(visual.summary.moving)).toBe(true);
  expect(typeof visual.summary.seal).toBe("string");
  expect(typeof visual.summary.art).toBe("string");

  const nodeIds = new Set(visual.semantic_graph.nodes.map((node) => node.id));
  expect(nodeIds.size).toBe(visual.semantic_graph.nodes.length);
  for (const edge of visual.semantic_graph.edges) {
    expect(nodeIds.has(edge.source)).toBe(true);
    expect(nodeIds.has(edge.target)).toBe(true);
  }
  for (const region of visual.regions) {
    for (const memberId of region.member_ids) expect(nodeIds.has(memberId)).toBe(true);
  }
  const evidenceIds = new Set(visual.evidence.map((item) => item.id));
  for (const layer of visual.insight_layers) {
    for (const item of layer.insights) {
      for (const anchorId of item.anchor_ids) expect(nodeIds.has(anchorId)).toBe(true);
      for (const evidenceId of item.evidence_ids) expect(evidenceIds.has(evidenceId)).toBe(true);
    }
  }

  // The payload crosses an HTTP/DB boundary; it must always remain JSON-safe.
  expect(() => JSON.parse(JSON.stringify(visual))).not.toThrow();
}

async function realCharts(): Promise<Record<string, unknown>> {
  const prepared = await executeEngine("/liuyao/prepare", { question: "未来三个月的工作变化" }) as {
    chart: unknown;
  };
  return {
    liuyao: prepared.chart,
    meihua: await executeEngine("/meihua/numbers", { a: 17, b: 29 }),
    bazi: await executeEngine("/bazi", { year: 1992, month: 3, day: 15, hour: 7, minute: 20 }),
    ziwei: await executeEngine("/ziwei", { year: 1992, month: 3, day: 15, hour: 7 }),
    huangli: await executeEngine("/huangli/day", { year: 2026, month: 8, day: 3 }),
    xingming: await executeEngine("/xingming", { surname: "王", given: "小明", gender: "男" }),
    fengshui: await executeEngine("/fengshui", { year: 1992, month: 3, day: 15, gender: "男", facing: "南" }),
    qiufu: await executeEngine("/qiufu", {}),
    qimen: await executeEngine("/qimen", { year: 2026, month: 8, day: 3, hour: 10, minute: 30 }),
    liuren: await executeEngine("/liuren", { year: 2026, month: 8, day: 3, hour: 10 }),
    cezi: await executeEngine("/cezi", { char: "明", upper: "日", lower: "月", note: "日月相合" }),
  };
}

describe("buildArtifactPresentation", () => {
  test("projects real charts for all 11 Agent divination systems", async () => {
    const charts = await realCharts();
    for (const [system, chart] of Object.entries(charts)) {
      const visual = buildArtifactPresentation(system, chart);
      expectSafeEnvelope(visual, system);
      expect(visual.chart_snapshot).toEqual(chart as Record<string, unknown>);
      if (system === "cezi") {
        expect(["cezi_glyph", "cezi_glyph_pan"]).toContain(visual.layout_type);
      } else {
        expect(visual.layout_type).toBe(EXPECTED_LAYOUT[system]);
      }
      expect(visual.summary.seal).toBe(EXPECTED_DECOR[system].seal);
      expect(visual.summary.art).toBe(EXPECTED_DECOR[system].art);
    }
  });

  test("builds every system's proof-card text inside the Agent presentation", () => {
    const cases = [
      {
        system: "meihua",
        chart: {
          ben: { name: "风泽中孚", lower: { name: "兑" }, upper: { name: "巽" } },
          hu: {}, bian: { name: "山泽损" },
          tiYong: {
            tiTrigram: { name: "巽" }, yongTrigram: { name: "兑" },
            relation: { type: "体克用", luck: "小吉" },
          },
        },
        expected: {
          name: "风泽中孚", sub: "兑下·巽上", verdict: "体克用 · 小吉",
          tags: ["体 巽", "用 兑", "变 山泽损"],
        },
      },
      {
        system: "bazi",
        chart: {
          dayMaster: "甲",
          pillars: [
            { name: "年柱", ganzhi: "壬申" }, { name: "月柱", ganzhi: "癸卯" },
            { name: "日柱", ganzhi: "甲辰" }, { name: "时柱", ganzhi: "戊辰" },
          ],
        },
        expected: { name: "日主 甲", sub: "甲辰日", tags: ["壬申", "癸卯", "甲辰", "戊辰"] },
      },
      {
        system: "ziwei",
        chart: { ju: { name: "水二局" }, soulBranch: "子", yearGanzhi: "壬申", palaces: [] },
        expected: { name: "水二局", sub: "命宫在子", verdict: "壬申年" },
      },
      {
        system: "huangli",
        chart: { date: "2026-08-03", dayGanzhi: "己酉", jianChu: "成", luck: "吉", yi: ["祭祀", "出行", "会友", "开市"] },
        expected: { name: "成日", sub: "己酉日", verdict: "吉", tags: ["宜祭祀", "宜出行", "宜会友"] },
      },
      {
        system: "xingming",
        chart: { complete: true, grids: [{ key: "ren", label: "人格", num: 15, luck: "吉" }], sancai: { combo: "木火土", luck: "吉" } },
        expected: { name: "人格 15", sub: "木火土", verdict: "吉" },
      },
      {
        system: "fengshui",
        chart: { mingGua: { gua: "离", group: "东四命" }, directions: [], yearBoundary: { resolved: false } },
        expected: { name: "离命", sub: "东四命", verdict: "未按立春定命年" },
      },
      {
        system: "qiufu",
        chart: { qian: { num: 12, level: "上吉", plain: "所求渐成。" } },
        expected: { name: "第 12 签", sub: "上吉", verdict: "所求渐成。" },
      },
      {
        system: "qimen",
        chart: { meta: { juName: "阳遁一局", term: "立秋", yuan: "上元", zhiFuStar: "天蓬" }, palaces: [] },
        expected: { name: "阳遁一局", sub: "立秋·上元", verdict: "值符 天蓬" },
      },
      {
        system: "liuren",
        chart: { keTi: { name: "重审课", gate: "贼克" }, siKe: [], sanChuan: { chu: "寅", zhong: "巳", mo: "申" } },
        expected: { name: "重审课", sub: "贼克", verdict: "三传 寅→巳→申" },
      },
      {
        system: "cezi",
        chart: { subject: "明", complete: false, split: { upper: "日", lower: "月" } },
        expected: { name: "所测「明」", sub: "字象拆解", verdict: "笔画未收全，未折卦", tags: ["上 日", "下 月"] },
      },
    ] as const;

    for (const item of cases) {
      const visual = buildArtifactPresentation(item.system, item.chart);
      expect(visual.summary).toMatchObject(item.expected);
      expect(visual.summary.yao).toBeNull();
      expect(visual.summary.moving).toEqual([]);
    }
  });

  test("publishes the six-line picture and moving-line markers for liuyao", () => {
    const visual = buildArtifactPresentation("liuyao", {
      primary: { name: "水泽节", worldLine: 1, responseLine: 4 },
      changed: { name: "地水师" },
      movingLines: [1, 5, 5, 9],
      lines: [
        { position: 1, yinYang: "阳", moving: true },
        { position: 2, yinYang: "阳" },
        { position: 3, yinYang: "阴" },
        { position: 4, yinYang: "阴" },
        { position: 5, yinYang: "阳", moving: true },
        { position: 6, yinYang: "阴" },
      ],
    });
    expect(visual.summary).toMatchObject({
      name: "水泽节",
      sub: "之 地水师",
      verdict: "1、5 爻动",
      yao: [true, true, false, false, true, false],
      moving: [1, 5],
      seal: "盘",
      art: "/dao-flat/scene-liuyao.webp",
    });
  });

  test("gives all 11 known builders and an unknown system safe summary fallbacks", () => {
    for (const system of Object.keys(EXPECTED_DECOR)) {
      const visual = buildArtifactPresentation(system, {});
      expectSafeEnvelope(visual, system);
      expect(visual.summary.seal).toBe(EXPECTED_DECOR[system].seal);
      expect(visual.summary.art).toBe(EXPECTED_DECOR[system].art);
    }

    const generic = buildArtifactPresentation("future-system", { deeply: { unknown: true } });
    expectSafeEnvelope(generic, "future-system");
    expect(generic.summary).toEqual({
      name: "future-system",
      sub: null,
      verdict: null,
      tags: [],
      yao: null,
      moving: [],
      seal: "盘",
      art: "/dao-flat/ritual-desk.webp",
    });
  });

  test("keeps the specialized node identities consumed by frontend Views", async () => {
    const charts = await realCharts();
    const expectedNode: Record<string, string> = {
      liuyao: "liuyao.hex.primary",
      meihua: "meihua.hex.ben",
      bazi: "bazi.gan.2",
      ziwei: `ziwei.palace.${String((charts.ziwei as Record<string, unknown>).soulBranch)}`,
      huangli: `huangli.jianchu.${String((charts.huangli as Record<string, unknown>).jianChu)}`,
      xingming: "xingming.grid.ren",
      fengshui: `fengshui.dir.${String(((charts.fengshui as Record<string, unknown>).mingGua as Record<string, unknown>).gua)}`,
      qiufu: "qiufu.qian",
      qimen: `qimen.pal.${String(((charts.qimen as Record<string, unknown>).meta as Record<string, unknown>).zhiFuPalace)}`,
      liuren: "liuren.chuan.chu",
      cezi: "cezi.glyph",
    };
    for (const [system, chart] of Object.entries(charts)) {
      const ids = new Set(buildArtifactPresentation(system, chart).semantic_graph.nodes.map((item) => item.id));
      expect(ids.has(expectedNode[system])).toBe(true);
    }
  });

  test("never throws for unknown systems or malformed legacy charts", () => {
    for (const [system, chart] of [
      ["future-system", { deeply: { unknown: true } }],
      ["liuyao", null],
      ["bazi", { pillars: "not-an-array", wuxing: null }],
      ["ziwei", { palaces: [null, "bad"] }],
      ["qimen", { palaces: [{ palace: Symbol("bad") }] }],
    ] as const) {
      const visual = buildArtifactPresentation(system, chart);
      expectSafeEnvelope(visual, system);
    }
  });

  test("uses the two existing cezi layouts according to whether a hexagram was folded", () => {
    const unresolved = buildArtifactPresentation("cezi", {
      subject: "家",
      complete: false,
      split: { upper: "宀", lower: "豕", upperStrokes: null, lowerStrokes: null },
      unresolved: { chars: ["宀", "豕"] },
    });
    expect(unresolved.layout_type).toBe("cezi_glyph");
    expect(unresolved.semantic_graph.nodes.some((item) => item.id === "cezi.glyph")).toBe(true);
    expect(unresolved.semantic_graph.nodes.some((item) => item.id === "meihua.hex.ben")).toBe(false);

    const folded = buildArtifactPresentation("cezi", {
      subject: "明",
      complete: true,
      split: { upper: "日", lower: "月", upperStrokes: 4, lowerStrokes: 4 },
      movingLine: 2,
      qigua: { upperNum: 4, lowerNum: 4 },
      tiYong: { ti: "上卦", yong: "下卦", relation: { type: "比和", luck: "吉" } },
      ben: { name: "坤为地", binary: "000000", upper: { name: "坤", wuxing: "土" }, lower: { name: "坤", wuxing: "土" } },
      hu: { name: "坤为地", binary: "000000", upper: { name: "坤" }, lower: { name: "坤" } },
      bian: { name: "地水师", binary: "000010", upper: { name: "坤" }, lower: { name: "坎" } },
    });
    expect(folded.layout_type).toBe("cezi_glyph_pan");
    expect(folded.semantic_graph.nodes.some((item) => item.id === "cezi.glyph")).toBe(true);
    expect(folded.semantic_graph.nodes.some((item) => item.id === "meihua.hex.ben")).toBe(true);
  });
});
