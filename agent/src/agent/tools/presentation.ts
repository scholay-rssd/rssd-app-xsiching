/**
 * Deterministic divination-artifact presentation.
 *
 * The calculation engines return domain charts.  This module projects those
 * charts into the stable `visual-reading.v1` contract consumed by the web UI.
 * Keeping this projection beside the Agent tools means FastAPI only persists
 * and relays an opaque artifact; it no longer has to branch on a divination
 * system merely to decide how the result should be presented.
 *
 * Important: presentation is derived exclusively from the engine chart.  It
 * does not ask a model to create chart facts, and it leaves `evidence` empty
 * when the engine did not supply a trustworthy source excerpt.
 */

export type JsonRecord = Record<string, unknown>;

export interface VisualNode {
  id: string;
  kind: string;
  label: string;
  source_ref: string;
  data: JsonRecord;
  group?: string;
  rank?: string;
  weight?: number;
  stage?: string;
}

export interface VisualEdge {
  id: string;
  kind: string;
  source: string;
  target: string;
  label?: string;
  source_refs: string[];
  data: JsonRecord;
  weight?: number;
  stage?: string;
}

export interface VisualRegion {
  id: string;
  kind: string;
  label: string;
  member_ids: string[];
  data: JsonRecord;
}

export interface VisualTimeline {
  id: string;
  label: string;
  stages: JsonRecord[];
}

export interface VisualEvidence {
  id: string;
  source: string;
  title: string;
  quote: string;
  source_ref: string;
  full: string;
}

export interface VisualInsight {
  id: string;
  anchor_ids: string[];
  category: string;
  title: string;
  explanation: string;
  basis: Array<"engine" | "classic" | "synthesis">;
  evidence_ids: string[];
  certainty: "fixed" | "interpretive" | "disputed";
}

export interface VisualInsightLayer {
  id: string;
  label: string;
  kind: "foundation" | "synthesis" | "followup";
  insights: VisualInsight[];
}

/**
 * Compact, UI-ready proof-card content.
 *
 * These fields used to be reconstructed from `chart_snapshot` by the web
 * client.  Keeping them in the Agent-owned presentation makes the artifact
 * the sole presentation contract: clients render facts instead of learning
 * the shape of every divination engine response.
 */
export interface PresentationSummary {
  name: string;
  sub: string | null;
  verdict: string | null;
  tags: string[];
  yao: boolean[] | null;
  moving: number[];
  seal: string;
  art: string;
}

export interface ArtifactPresentation {
  schema_version: "visual-reading.v1";
  system: string;
  layout_type: string;
  chart_snapshot: JsonRecord;
  semantic_graph: {
    nodes: VisualNode[];
    edges: VisualEdge[];
  };
  regions: VisualRegion[];
  timeline?: VisualTimeline;
  insight_layers: VisualInsightLayer[];
  evidence: VisualEvidence[];
  summary: PresentationSummary;
}

const BRANCHES = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];
const JIANCHU_12 = ["建", "除", "满", "平", "定", "执", "破", "危", "成", "收", "开", "闭"];
const WUXING = ["木", "火", "土", "金", "水"];

const SYSTEM_NAMES: Record<string, string> = {
  liuyao: "六爻",
  meihua: "梅花易数",
  bazi: "八字",
  ziwei: "紫微斗数",
  huangli: "黄历",
  xingming: "姓名五格",
  fengshui: "风水",
  qiufu: "求签",
  qimen: "奇门遁甲",
  liuren: "大六壬",
  cezi: "测字",
};

const SUMMARY_DECOR: Record<string, { seal: string; art: string }> = {
  bazi_pillars: { seal: "柱", art: "/dao-flat/scene-bazi.webp" },
  liuyao_transition: { seal: "盘", art: "/dao-flat/scene-liuyao.webp" },
  meihua_flow: { seal: "梅", art: "/dao-flat/scene-meihua.webp" },
  ziwei_palace: { seal: "星", art: "/dao-flat/scene-ziwei.webp" },
  qiufu_lot: { seal: "签", art: "/dao-flat/scene-qiufu.webp" },
  huangli_almanac: { seal: "历", art: "/dao-flat/scene-huangli.webp" },
  fengshui_grid: { seal: "宅", art: "/dao-flat/scene-fengshui.webp" },
  xingming_grid: { seal: "名", art: "/dao-flat/scene-xingming.webp" },
  qimen_grid: { seal: "奇", art: "/dao-flat/scene-qimen.webp" },
  liuren_ke: { seal: "壬", art: "/dao-flat/scene-liuren.webp" },
  cezi_glyph: { seal: "盘", art: "/dao-flat/scene-meihua.webp" },
  cezi_glyph_pan: { seal: "盘", art: "/dao-flat/scene-meihua.webp" },
};

const FALLBACK_DECOR = { seal: "盘", art: "/dao-flat/ritual-desk.webp" } as const;

function record(value: unknown): JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function records(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.map(record) : [];
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function text(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function finiteNumber(value: unknown, fallback = 0): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === "true";
}

function optionalText(value: unknown): string | null {
  const valueText = text(value).trim();
  return valueText || null;
}

function compactStrings(values: unknown[]): string[] {
  return values
    .map(optionalText)
    .filter((value): value is string => value !== null);
}

function lineNumbers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<number>();
  return value.flatMap((item) => {
    const number = Math.trunc(finiteNumber(item, Number.NaN));
    if (!Number.isFinite(number) || number < 1 || number > 6 || seen.has(number)) return [];
    seen.add(number);
    return [number];
  });
}

function yaoPicture(value: unknown): boolean[] | null {
  if (!Array.isArray(value) || value.length !== 6) return null;
  const result: boolean[] = [];
  for (const item of value) {
    const line = record(item);
    if (line.yinYang === "阳") result.push(true);
    else if (line.yinYang === "阴") result.push(false);
    else if (line.value === 1) result.push(true);
    else if (line.value === 0) result.push(false);
    else return null;
  }
  return result;
}

function baseSummary(system: string, layoutType: string): PresentationSummary {
  const decor = SUMMARY_DECOR[layoutType] ?? FALLBACK_DECOR;
  return {
    name: SYSTEM_NAMES[system] ?? optionalText(system) ?? "盘面",
    sub: null,
    verdict: null,
    tags: [],
    yao: null,
    moving: [],
    seal: decor.seal,
    art: decor.art,
  };
}

/** Build the compact proof card without requiring the client to parse charts. */
function buildSummary(system: string, layoutType: string, chart: JsonRecord): PresentationSummary {
  const fallback = baseSummary(system, layoutType);

  if (layoutType === "liuyao_transition") {
    const primary = record(chart.primary);
    const changed = record(chart.changed);
    const lines = records(chart.lines);
    const moving = Array.isArray(chart.movingLines)
      ? lineNumbers(chart.movingLines)
      : lineNumbers(lines.filter((line) => truthy(line.moving)).map((line) => line.position));
    const changedName = optionalText(changed.name);
    return {
      ...fallback,
      name: optionalText(primary.name) ?? fallback.name,
      sub: changedName ? `之 ${changedName}` : "无动爻",
      verdict: moving.length ? `${moving.join("、")} 爻动` : "六爻安静",
      yao: yaoPicture(chart.lines),
      moving,
    };
  }

  if (layoutType === "meihua_flow") {
    const ben = record(chart.ben);
    const bian = record(chart.bian);
    const lower = record(ben.lower);
    const upper = record(ben.upper);
    const tiYong = record(chart.tiYong);
    const relation = record(tiYong.relation);
    const ti = record(tiYong.tiTrigram);
    const yong = record(tiYong.yongTrigram);
    const relationType = optionalText(relation.type);
    const relationLuck = optionalText(relation.luck);
    return {
      ...fallback,
      name: optionalText(ben.name) ?? fallback.name,
      sub: compactStrings([
        optionalText(lower.name) ? `${text(lower.name)}下` : null,
        optionalText(upper.name) ? `${text(upper.name)}上` : null,
      ]).join("·") || null,
      verdict: relationType
        ? `${relationType}${relationLuck ? ` · ${relationLuck}` : ""}`
        : null,
      tags: compactStrings([
        optionalText(ti.name) ? `体 ${text(ti.name)}` : null,
        optionalText(yong.name) ? `用 ${text(yong.name)}` : null,
        optionalText(bian.name) ? `变 ${text(bian.name)}` : null,
      ]),
    };
  }

  if (layoutType === "qiufu_lot") {
    const qian = record(chart.qian);
    const number = optionalText(qian.num);
    return {
      ...fallback,
      name: number ? `第 ${number} 签` : fallback.name,
      sub: optionalText(qian.level),
      verdict: optionalText(qian.plain),
    };
  }

  if (layoutType === "huangli_almanac") {
    const jianchu = optionalText(chart.jianChu);
    const ganzhi = optionalText(chart.dayGanzhi);
    return {
      ...fallback,
      name: jianchu ? `${jianchu}日` : optionalText(chart.date) ?? fallback.name,
      sub: ganzhi ? `${ganzhi}日` : null,
      verdict: optionalText(chart.luck),
      tags: strings(chart.yi).slice(0, 3).map((item) => `宜${item}`),
    };
  }

  if (layoutType === "bazi_pillars") {
    const pillars = records(chart.pillars);
    const day = pillars.find((pillar) => pillar.name === "日柱") ?? pillars[2] ?? {};
    const dayMaster = optionalText(chart.dayMaster);
    const dayGanzhi = optionalText(day.ganzhi);
    return {
      ...fallback,
      name: dayMaster ? `日主 ${dayMaster}` : "四柱",
      sub: dayGanzhi ? `${dayGanzhi}日` : null,
      tags: compactStrings(pillars.map((pillar) => pillar.ganzhi)),
    };
  }

  if (layoutType === "ziwei_palace") {
    const ju = record(chart.ju);
    const soulBranch = optionalText(chart.soulBranch);
    const yearGanzhi = optionalText(chart.yearGanzhi);
    return {
      ...fallback,
      name: optionalText(ju.name) ?? fallback.name,
      sub: soulBranch ? `命宫在${soulBranch}` : null,
      verdict: yearGanzhi ? `${yearGanzhi}年` : null,
    };
  }

  if (layoutType === "qimen_grid") {
    const meta = record(chart.meta);
    const term = optionalText(meta.term);
    const yuan = optionalText(meta.yuan);
    const zhiFu = optionalText(meta.zhiFuStar);
    return {
      ...fallback,
      name: optionalText(meta.juName) ?? fallback.name,
      sub: compactStrings([term, yuan]).join("·") || null,
      verdict: zhiFu ? `值符 ${zhiFu}` : null,
    };
  }

  if (layoutType === "liuren_ke") {
    const lessonType = record(chart.keTi);
    const transmission = record(chart.sanChuan);
    const chu = optionalText(transmission.chu);
    const zhong = optionalText(transmission.zhong);
    const mo = optionalText(transmission.mo);
    return {
      ...fallback,
      name: optionalText(lessonType.name) ?? fallback.name,
      sub: optionalText(lessonType.gate),
      verdict: chu ? `三传 ${[chu, zhong ?? "—", mo ?? "—"].join("→")}` : null,
    };
  }

  if (layoutType === "xingming_grid") {
    const grids = records(chart.grids);
    const personality = grids.find((grid) => grid.label === "人格")
      ?? grids.find((grid) => grid.key === "ren")
      ?? {};
    const sancai = record(chart.sancai);
    const personalityNumber = optionalText(personality.num);
    return {
      ...fallback,
      name: personalityNumber ? `人格 ${personalityNumber}` : "五格",
      sub: optionalText(sancai.combo),
      verdict: chart.complete === false
        ? "笔画未收全，吉凶未断"
        : optionalText(personality.luck) ?? optionalText(sancai.luck),
    };
  }

  if (layoutType === "fengshui_grid") {
    const mingGua = record(chart.mingGua);
    const yearBoundary = record(chart.yearBoundary);
    const gua = optionalText(mingGua.gua);
    return {
      ...fallback,
      name: gua ? `${gua}命` : fallback.name,
      sub: optionalText(mingGua.group),
      verdict: yearBoundary.resolved === false ? "未按立春定命年" : null,
    };
  }

  if (layoutType === "cezi_glyph" || layoutType === "cezi_glyph_pan") {
    const subject = optionalText(chart.subject);
    const split = record(chart.split);
    const ben = record(chart.ben);
    const relation = record(record(chart.tiYong).relation);
    const relationType = optionalText(relation.type);
    const relationLuck = optionalText(relation.luck);
    return {
      ...fallback,
      name: subject ? `所测「${subject}」` : fallback.name,
      sub: optionalText(ben.name) ? `折得 ${text(ben.name)}` : "字象拆解",
      verdict: chart.complete === false
        ? "笔画未收全，未折卦"
        : relationType
          ? `${relationType}${relationLuck ? ` · ${relationLuck}` : ""}`
          : null,
      tags: compactStrings([
        optionalText(split.upper) ? `上 ${text(split.upper)}` : null,
        optionalText(split.lower) ? `下 ${text(split.lower)}` : null,
      ]),
    };
  }

  return fallback;
}

function node(
  id: string,
  kind: string,
  label: unknown,
  sourceRef: string,
  data: JsonRecord = {},
  options: Partial<Pick<VisualNode, "group" | "rank" | "weight" | "stage">> = {},
): VisualNode {
  return { id, kind, label: text(label), source_ref: sourceRef, data, ...options };
}

function edge(
  id: string,
  kind: string,
  source: string,
  target: string,
  options: Partial<Omit<VisualEdge, "id" | "kind" | "source" | "target">> = {},
): VisualEdge {
  return {
    id,
    kind,
    source,
    target,
    source_refs: options.source_refs ?? [],
    data: options.data ?? {},
    ...(options.label ? { label: options.label } : {}),
    ...(options.weight !== undefined ? { weight: options.weight } : {}),
    ...(options.stage ? { stage: options.stage } : {}),
  };
}

function region(
  id: string,
  kind: string,
  label: unknown,
  memberIds: string[],
  data: JsonRecord = {},
): VisualRegion {
  return { id, kind, label: text(label), member_ids: memberIds, data };
}

function insight(
  id: string,
  anchorIds: string[],
  title: unknown,
  explanation: unknown,
  options: Partial<Omit<VisualInsight, "id" | "anchor_ids" | "title" | "explanation">> = {},
): VisualInsight {
  return {
    id,
    anchor_ids: anchorIds,
    category: options.category ?? "foundation",
    title: text(title),
    explanation: text(explanation),
    basis: options.basis ?? ["engine"],
    evidence_ids: options.evidence_ids ?? [],
    certainty: options.certainty ?? "fixed",
  };
}

/**
 * Final contract guard.  Besides making malformed legacy charts harmless, it
 * prevents dangling graph/region/evidence references from reaching the UI.
 */
function envelope(
  system: string,
  layoutType: string,
  chart: JsonRecord,
  nodes: VisualNode[],
  edges: VisualEdge[],
  regions: VisualRegion[],
  insights: VisualInsight[],
  evidence: VisualEvidence[] = [],
  timeline?: VisualTimeline,
): ArtifactPresentation {
  const seen = new Set<string>();
  const candidateNodes = nodes.length
    ? nodes
    : [node(`${system || "unknown"}.chart`, "chart", SYSTEM_NAMES[system] ?? "盘面", "/")];
  const safeNodes = candidateNodes.filter((item) => item.id && !seen.has(item.id) && seen.add(item.id));
  const nodeIds = new Set(safeNodes.map((item) => item.id));

  const edgeIds = new Set<string>();
  const safeEdges = edges.filter((item) => (
    item.id
    && !edgeIds.has(item.id)
    && edgeIds.add(item.id)
    && nodeIds.has(item.source)
    && nodeIds.has(item.target)
  ));

  const safeRegions = regions.map((item) => ({
    ...item,
    member_ids: [...new Set(item.member_ids.filter((id) => nodeIds.has(id)))],
  }));

  const evidenceIds = new Set(evidence.map((item) => item.id));
  const safeInsights = insights.map((item) => ({
    ...item,
    anchor_ids: [...new Set(item.anchor_ids.filter((id) => nodeIds.has(id)))],
    evidence_ids: [...new Set(item.evidence_ids.filter((id) => evidenceIds.has(id)))],
  }));

  return {
    schema_version: "visual-reading.v1",
    system,
    layout_type: layoutType,
    chart_snapshot: chart,
    semantic_graph: { nodes: safeNodes, edges: safeEdges },
    regions: safeRegions,
    ...(timeline ? { timeline } : {}),
    insight_layers: [{
      id: "layer.foundation",
      label: "盘面根基",
      kind: "foundation",
      insights: safeInsights,
    }],
    evidence,
    summary: buildSummary(system, layoutType, chart),
  };
}

function buildGeneric(system: string, chart: JsonRecord): ArtifactPresentation {
  const rootId = `${system || "unknown"}.chart`;
  return envelope(
    system || "unknown",
    system || "generic",
    chart,
    [node(rootId, "chart", SYSTEM_NAMES[system] ?? "盘面", "/", { rank: "primary" }, { rank: "primary" })],
    [],
    [region(`${system || "unknown"}.region.chart`, "chart", "盘面", [rootId])],
    [insight("insight.foundation.chart", [rootId], "排盘结果", "盘面已按本轮所填资料排出，请先核对关键信息。")],
  );
}

function buildLiuyao(chart: JsonRecord): ArtifactPresentation {
  const primary = record(chart.primary);
  const changedRaw = record(chart.changed);
  const hasChanged = Object.keys(changedRaw).length > 0;
  const rows = records(chart.lines).sort((left, right) => (
    finiteNumber(left.position) - finiteNumber(right.position)
  ));
  const nodes: VisualNode[] = [];
  const edges: VisualEdge[] = [];

  nodes.push(node(
    "liuyao.hex.primary",
    "hexagram",
    primary.name || "本卦",
    "/primary",
    {
      stage: "primary",
      palace: primary.palace,
      palaceElement: primary.palaceElement,
      worldLine: primary.worldLine,
      responseLine: primary.responseLine,
    },
    { rank: "primary", group: "liuyao.region.primary", stage: "primary" },
  ));

  if (hasChanged) {
    nodes.push(node(
      "liuyao.hex.changed",
      "hexagram",
      changedRaw.name || "变卦",
      "/changed",
      { stage: "changed", palace: changedRaw.palace },
      { group: "liuyao.region.changed", stage: "changed" },
    ));
    edges.push(edge(
      "liuyao.edge.hex.transform",
      "transforms_to",
      "liuyao.hex.primary",
      "liuyao.hex.changed",
      {
        label: "卦变",
        source_refs: ["/movingLines", "/changed"],
        data: { movingLines: chart.movingLines ?? [] },
        stage: "changed",
      },
    ));
  }

  const primaryLineIds: string[] = [];
  const changedLineIds: string[] = [];
  rows.forEach((row, rowIndex) => {
    const position = Math.max(1, Math.min(6, Math.trunc(finiteNumber(row.position, rowIndex + 1))));
    const primaryId = `liuyao.line.primary.${position}`;
    const moving = truthy(row.moving);
    const marks = [
      truthy(row.isWorld) ? "世" : "",
      truthy(row.isResponse) ? "应" : "",
      moving ? "动" : "",
      truthy(row.kong) ? "空" : "",
    ].filter(Boolean);
    primaryLineIds.push(primaryId);
    nodes.push(node(
      primaryId,
      "yao",
      `第${position}爻`,
      `/lines/${rowIndex}`,
      { ...row, stage: "primary", position, moving, marks },
      { group: "liuyao.region.primary", rank: moving ? "primary" : "secondary", stage: "primary" },
    ));
    edges.push(edge(
      `liuyao.edge.primary.contains.${position}`,
      "contains",
      "liuyao.hex.primary",
      primaryId,
      { source_refs: [`/lines/${rowIndex}`] },
    ));

    if (!hasChanged) return;
    const changedTo = record(row.changedTo);
    const changedId = `liuyao.line.changed.${position}`;
    changedLineIds.push(changedId);
    const yinYang = text(row.yinYang);
    const changedYinYang = moving ? (yinYang === "阳" ? "阴" : "阳") : yinYang;
    nodes.push(node(
      changedId,
      "yao",
      `变卦第${position}爻`,
      `/lines/${rowIndex}/changedTo`,
      {
        stage: "changed",
        position,
        yinYang: changedYinYang,
        najia: changedTo.najia || row.najia,
        element: changedTo.element || row.element,
        relative: changedTo.relative || row.relative,
        changed_from_moving: moving,
        marks: moving ? ["由动爻所变"] : [],
      },
      { group: "liuyao.region.changed", stage: "changed" },
    ));
    edges.push(edge(
      `liuyao.edge.changed.contains.${position}`,
      "contains",
      "liuyao.hex.changed",
      changedId,
      { source_refs: [`/lines/${rowIndex}/changedTo`] },
    ));
    edges.push(edge(
      `liuyao.edge.line.map.${position}`,
      moving ? "changes_to" : "preserves",
      primaryId,
      changedId,
      {
        label: moving ? "动变" : "承接",
        source_refs: [`/lines/${rowIndex}/moving`, `/lines/${rowIndex}/changedTo`],
        data: { moving },
      },
    ));
  });

  const world = Math.trunc(finiteNumber(primary.worldLine));
  const response = Math.trunc(finiteNumber(primary.responseLine));
  if (world && response) {
    edges.push(edge(
      "liuyao.edge.world-response",
      "world_response",
      `liuyao.line.primary.${world}`,
      `liuyao.line.primary.${response}`,
      { label: "世应", source_refs: ["/primary/worldLine", "/primary/responseLine"] },
    ));
  }

  const movingLines = rows.filter((row) => truthy(row.moving));
  const insights = [insight(
    "insight.foundation.primary",
    ["liuyao.hex.primary"],
    `本卦 · ${text(primary.name, "卦局")}`,
    `本卦为${text(primary.name, "当前卦局")}，世爻在第${world || "—"}爻，应爻在第${response || "—"}爻。`,
  )];
  movingLines.forEach((row, index) => {
    const position = Math.max(1, Math.min(6, Math.trunc(finiteNumber(row.position, index + 1))));
    insights.push(insight(
      `insight.foundation.moving.${position}`,
      [`liuyao.line.primary.${position}`, `liuyao.line.changed.${position}`],
      `第${position}爻发动`,
      `第${position}爻为动爻，是本次卦局的变化位置。`,
      { category: "movement" },
    ));
  });

  const regions = [region(
    "liuyao.region.primary",
    "hexagram",
    "本卦",
    ["liuyao.hex.primary", ...primaryLineIds],
    { stage: "primary" },
  )];
  if (hasChanged) {
    regions.push(region(
      "liuyao.region.changed",
      "hexagram",
      "变卦",
      ["liuyao.hex.changed", ...changedLineIds],
      { stage: "changed" },
    ));
  }

  return envelope(
    "liuyao",
    "liuyao_transition",
    chart,
    nodes,
    edges,
    regions,
    insights,
    [],
    {
      id: "liuyao.timeline",
      label: "本卦→变卦",
      stages: hasChanged
        ? [{ id: "primary", label: "本卦" }, { id: "changed", label: "变卦" }]
        : [{ id: "primary", label: "本卦" }],
    },
  );
}

function buildMeihua(chart: JsonRecord): ArtifactPresentation {
  const ben = record(chart.ben);
  const hu = record(chart.hu);
  const bian = record(chart.bian);
  const tiYong = record(chart.tiYong);
  const relation = record(tiYong.relation);
  const qigua = record(chart.qigua);
  const moving = Math.trunc(finiteNumber(chart.movingLine));
  const tiPosition = text(tiYong.ti);
  const yongPosition = text(tiYong.yong);
  const nodes: VisualNode[] = [
    node("meihua.hex.ben", "hexagram", ben.name || "本卦", "/ben", {
      role: "本卦 · 现状",
      binary: ben.binary,
      movingLine: moving,
      upper: record(ben.upper).name,
      lower: record(ben.lower).name,
    }, { rank: "primary", group: "meihua.region.ben", stage: "ben" }),
    node("meihua.hex.hu", "hexagram", hu.name || "互卦", "/hu", {
      role: "互卦 · 过程",
      binary: hu.binary,
      upper: record(hu.upper).name,
      lower: record(hu.lower).name,
    }, { group: "meihua.region.hu", stage: "hu" }),
    node("meihua.hex.bian", "hexagram", bian.name || "变卦", "/bian", {
      role: "变卦 · 结果",
      binary: bian.binary,
      upper: record(bian.upper).name,
      lower: record(bian.lower).name,
    }, { group: "meihua.region.bian", stage: "bian" }),
  ];
  const edges: VisualEdge[] = [];

  (["upper", "lower"] as const).forEach((key) => {
    const trigram = record(ben[key]);
    const position = key === "upper" ? "上卦" : "下卦";
    const isTi = tiPosition === position;
    const trigramId = `meihua.trigram.ben.${key}`;
    nodes.push(node(
      trigramId,
      "trigram",
      `${text(trigram.name)} · ${isTi ? "体" : "用"}`,
      `/ben/${key}`,
      {
        name: trigram.name,
        wuxing: trigram.wuxing,
        nature: trigram.nature,
        position,
        role: isTi ? "体" : "用",
        hasMoving: (key === "lower" && moving <= 3) || (key === "upper" && moving > 3),
      },
      { rank: isTi ? "primary" : "secondary", group: "meihua.region.ben" },
    ));
    edges.push(edge(
      `meihua.edge.ben.contains.${key}`,
      "contains",
      "meihua.hex.ben",
      trigramId,
      { source_refs: [`/ben/${key}`] },
    ));
  });

  const tiId = tiPosition === "上卦" ? "meihua.trigram.ben.upper" : "meihua.trigram.ben.lower";
  const yongId = yongPosition === "上卦" ? "meihua.trigram.ben.upper" : "meihua.trigram.ben.lower";
  if (moving > 0) {
    nodes.push(node(
      "meihua.line.moving",
      "yao",
      `动爻 · 第${moving}爻`,
      "/movingLine",
      { position: moving, inTrigram: moving <= 3 ? "下卦" : "上卦" },
      { rank: "primary", group: "meihua.region.ben" },
    ));
  }
  if (Object.keys(relation).length) {
    edges.push(edge("meihua.edge.tiyong", "tiyong", yongId, tiId, {
      label: `${text(relation.type)} · ${text(relation.luck)}`,
      source_refs: ["/tiYong/relation"],
      data: { type: relation.type, luck: relation.luck, note: relation.note },
      weight: 1,
    }));
  }
  edges.push(edge(
    "meihua.edge.transform",
    "transforms_to",
    "meihua.hex.ben",
    "meihua.hex.bian",
    { label: "动爻引变", source_refs: ["/movingLine", "/bian/binary"], stage: "bian" },
  ));
  edges.push(edge(
    "meihua.edge.derive",
    "derives_from",
    "meihua.hex.hu",
    "meihua.hex.ben",
    { label: "中爻互出", source_refs: ["/hu/binary"], stage: "hu" },
  ));

  const changedVsTi = record(bian.vsTi);
  const changedMembers = ["meihua.hex.bian"];
  if (Object.keys(changedVsTi).length) {
    const changedYong = record(bian.yongChangedTo);
    nodes.push(node(
      "meihua.trigram.bian.yong",
      "trigram",
      `${text(changedYong.name)} · 用变`,
      "/bian/yongChangedTo",
      { name: changedYong.name, wuxing: changedYong.wuxing },
      { group: "meihua.region.bian" },
    ));
    edges.push(edge(
      "meihua.edge.bian.vsti",
      "wuxing_relation",
      "meihua.trigram.bian.yong",
      tiId,
      {
        label: `${text(changedVsTi.type)} · ${text(changedVsTi.luck)}`,
        source_refs: ["/bian/vsTi"],
        data: { type: changedVsTi.type, luck: changedVsTi.luck, note: changedVsTi.note },
        weight: 0.9,
      },
    ));
    changedMembers.push("meihua.trigram.bian.yong");
  }

  const insights = [insight(
    "insight.foundation.cast",
    ["meihua.hex.ben"],
    "如何起卦",
    `上卦取数 ${text(qigua.upperNum, "—")}、下卦取数 ${text(qigua.lowerNum, "—")}，合数定第 ${moving || "—"} 爻为动，成本卦《${text(ben.name, "—")}》。`,
  )];
  if (Object.keys(relation).length) {
    insights.push(insight(
      "insight.foundation.tiyong",
      [tiId, yongId],
      `体用 · ${text(relation.type)}`,
      `${text(relation.note)}${relation.luck ? ` 主断为「${text(relation.luck)}」。` : ""}`,
      { category: "movement" },
    ));
  }
  if (Object.keys(changedVsTi).length) {
    insights.push(insight(
      "insight.foundation.bian",
      ["meihua.hex.ben", "meihua.hex.bian"],
      `变卦 · ${text(bian.name)}（结果）`,
      `${text(changedVsTi.note)}${changedVsTi.luck ? ` 事之结果断为「${text(changedVsTi.luck)}」。` : ""}`,
      { category: "transition" },
    ));
  }

  return envelope(
    "meihua",
    "meihua_flow",
    chart,
    nodes,
    edges,
    [
      region("meihua.region.ben", "stage", "本卦 · 体用主断", [
        "meihua.hex.ben",
        "meihua.trigram.ben.upper",
        "meihua.trigram.ben.lower",
        ...(moving ? ["meihua.line.moving"] : []),
      ], { order: 1 }),
      region("meihua.region.hu", "stage", "互卦 · 事之过程", ["meihua.hex.hu"], { order: 2 }),
      region("meihua.region.bian", "stage", "变卦 · 事之结果", changedMembers, { order: 3 }),
    ],
    insights,
    [],
    {
      id: "meihua.timeline",
      label: "本卦→互卦→变卦",
      stages: [
        { id: "ben", label: "本卦·现状" },
        { id: "hu", label: "互卦·过程" },
        { id: "bian", label: "变卦·结果" },
      ],
    },
  );
}

function buildBazi(chart: JsonRecord): ArtifactPresentation {
  const pillars = records(chart.pillars);
  const wuxing = record(chart.wuxing);
  const nodes: VisualNode[] = [];
  const edges: VisualEdge[] = [];
  const regions: VisualRegion[] = [];
  let dayGanId: string | undefined;

  pillars.forEach((pillar, index) => {
    const regionId = `bazi.region.pillar.${index}`;
    const isDay = pillar.ganShiShen === "日主" || pillar.name === "日柱" || index === 2;
    const ganId = `bazi.gan.${index}`;
    const zhiId = `bazi.zhi.${index}`;
    if (isDay) dayGanId = ganId;
    nodes.push(node(ganId, "gan", pillar.gan, `/pillars/${index}/gan`, {
      pillar: pillar.name,
      ganzhi: pillar.ganzhi,
      gan: pillar.gan,
      wuxing: pillar.ganWuxing,
      shishen: pillar.ganShiShen,
      isDayMaster: isDay,
    }, { rank: isDay ? "primary" : "secondary", group: regionId }));
    nodes.push(node(zhiId, "zhi", pillar.zhi, `/pillars/${index}/zhi`, {
      pillar: pillar.name,
      zhi: pillar.zhi,
      cangGan: Array.isArray(pillar.cangGan) ? pillar.cangGan : [],
    }, { group: regionId }));
    regions.push(region(regionId, "pillar", pillar.name, [ganId, zhiId], {
      order: index,
      ganzhi: pillar.ganzhi,
    }));
  });

  const counts = Object.fromEntries(WUXING.map((element) => [element, finiteNumber(wuxing[element])]));
  const total = Math.max(1, Object.values(counts).reduce((sum, value) => sum + value, 0));
  const dayElement = text(pillars[2]?.ganWuxing);
  const wuxingIds = WUXING.map((element) => {
    const id = `bazi.wuxing.${element}`;
    const count = counts[element] ?? 0;
    nodes.push(node(id, "element", element, `/wuxing/${element}`, {
      element,
      count,
      ratio: Math.round((count / total) * 1000) / 1000,
      absent: count === 0,
      isDayElement: element === dayElement,
    }, { group: "bazi.region.wuxing" }));
    return id;
  });
  regions.push(region("bazi.region.wuxing", "wuxing", "五行强弱", wuxingIds, { counts, total }));

  if (dayGanId) {
    pillars.forEach((pillar, index) => {
      const targetId = `bazi.gan.${index}`;
      if (targetId === dayGanId) return;
      edges.push(edge(`bazi.edge.shishen.${index}`, "shishen", dayGanId!, targetId, {
        label: text(pillar.ganShiShen),
        source_refs: [`/pillars/${index}/ganShiShen`],
        data: { shishen: pillar.ganShiShen },
      }));
    });
  }

  const absent = WUXING.filter((element) => counts[element] === 0);
  const strongest = WUXING.reduce((best, current) => (
    counts[current] > counts[best] ? current : best
  ), WUXING[0]);
  const distribution = WUXING.map((element) => `${element}${counts[element]}`).join("、");
  const insights = [
    insight(
      "insight.foundation.daymaster",
      dayGanId ? [dayGanId] : [],
      `日主 · ${text(chart.dayMaster, text(pillars[2]?.gan))}（${dayElement || "—"}）`,
      `以日干「${text(chart.dayMaster, text(pillars[2]?.gan, "—"))}」为日主，其余干支的十神、生克以它为轴。`,
    ),
    insight(
      "insight.foundation.wuxing",
      wuxingIds,
      "五行分布",
      `四柱五行：${distribution}。${strongest ? `${strongest}最旺。` : ""}${absent.length ? `缺${absent.join("、")}。` : "五行俱全。"}`,
    ),
  ];
  return envelope("bazi", "bazi_pillars", chart, nodes, edges, regions, insights);
}

function buildZiwei(chart: JsonRecord): ArtifactPresentation {
  const palaces = records(chart.palaces);
  const sihua = record(chart.sihua);
  const nodes: VisualNode[] = [];
  const edges: VisualEdge[] = [];
  const regions: VisualRegion[] = [];
  const branchToPalace = new Map<string, string>();
  let soulIndex = -1;

  palaces.forEach((palace, palaceIndex) => {
    const branch = text(palace.branch, `p${palaceIndex}`);
    const palaceId = `ziwei.palace.${branch}`;
    branchToPalace.set(branch, palaceId);
    const isSoul = truthy(palace.isSoul) || branch === text(chart.soulBranch);
    if (isSoul) soulIndex = BRANCHES.indexOf(branch);
    const starIds: string[] = [];
    records(palace.stars).forEach((star, starIndex) => {
      const name = text(star.name, `星${starIndex + 1}`);
      const starId = `ziwei.star.${branch}.${name}`;
      starIds.push(starId);
      nodes.push(node(starId, "star", name, `/palaces/${palaceIndex}/stars/${starIndex}`, {
        type: star.type,
        sihua: star.sihua,
        branch,
      }, { group: palaceId }));
    });
    nodes.push(node(palaceId, "palace", palace.palace, `/palaces/${palaceIndex}`, {
      branch,
      gan: palace.gan,
      palace: palace.palace,
      isSoul,
      isBody: truthy(palace.isBody),
      stars: records(palace.stars).map((star) => text(star.name)).filter(Boolean),
    }, { rank: isSoul ? "primary" : "secondary", group: palaceId }));
    regions.push(region(palaceId, "palace", `${text(palace.palace)}·${branch}`, [palaceId, ...starIds], {
      branch,
      isSoul,
    }));
  });

  if (soulIndex >= 0) {
    const soulId = `ziwei.palace.${BRANCHES[soulIndex]}`;
    const specs: Array<[number, string]> = [[6, "对宫 · 迁移"], [4, "三合"], [8, "三合"]];
    specs.forEach(([offset, label]) => {
      const index = (soulIndex + offset) % 12;
      const target = branchToPalace.get(BRANCHES[index]);
      if (!target) return;
      edges.push(edge(`ziwei.edge.sanfang.${index}`, "sanfang_sizheng", soulId, target, {
        label,
        source_refs: ["/soulBranch"],
        data: { relation: label },
      }));
    });
  }

  const soulPalace = palaces.find((palace) => truthy(palace.isSoul)
    || text(palace.branch) === text(chart.soulBranch));
  const insights: VisualInsight[] = [];
  if (soulPalace) {
    const branch = text(soulPalace.branch);
    const stars = records(soulPalace.stars).map((star) => text(star.name)).filter(Boolean).join("、")
      || "无主星（借对宫）";
    insights.push(insight(
      "insight.foundation.soul",
      [`ziwei.palace.${branch}`],
      `命宫在${branch} · ${stars}`,
      `命宫坐${branch}宫，主星为${stars}；命宫与三方四正合看，是全盘根基。`,
    ));
  }
  if (Object.keys(sihua).length) {
    const pairs = ["禄", "权", "科", "忌"]
      .filter((key) => sihua[key] !== undefined)
      .map((key) => `${key}→${text(sihua[key])}`).join("、");
    insights.push(insight(
      "insight.foundation.sihua",
      [],
      `生年四化（${text(sihua.stem)}干）`,
      `生年${text(sihua.stem)}干起四化：${pairs || "—"}。`,
    ));
  }
  const ju = record(chart.ju);
  if (Object.keys(ju).length) {
    insights.push(insight(
      "insight.foundation.ju",
      [],
      `命局 · ${text(ju.name)}`,
      `定为${text(ju.name)}（${text(ju.num)}局），用于起盘与大限。`,
    ));
  }
  return envelope("ziwei", "ziwei_palace", chart, nodes, edges, regions, insights);
}

function buildHuangli(chart: JsonRecord): ArtifactPresentation {
  const jianchu = text(chart.jianChu);
  const luck = text(chart.luck);
  const yi = strings(chart.yi);
  const ji = strings(chart.ji);
  const nodes: VisualNode[] = [];
  const ringIds = JIANCHU_12.map((name) => {
    const id = `huangli.jianchu.${name}`;
    const active = name === jianchu;
    nodes.push(node(id, "jianchu", name, "/jianChu", {
      name,
      active,
      luck: active ? luck : null,
    }, { rank: active ? "primary" : "secondary", group: "huangli.region.jianchu" }));
    return id;
  });
  const yiIds = yi.map((item, index) => {
    const id = `huangli.yi.${index}`;
    nodes.push(node(id, "yi", item, `/yi/${index}`, { kind: "宜", text: item }, {
      group: "huangli.region.yi",
    }));
    return id;
  });
  const jiIds = ji.map((item, index) => {
    const id = `huangli.ji.${index}`;
    nodes.push(node(id, "ji", item, `/ji/${index}`, { kind: "忌", text: item }, {
      group: "huangli.region.ji",
    }));
    return id;
  });
  const activeId = JIANCHU_12.includes(jianchu) ? `huangli.jianchu.${jianchu}` : undefined;
  return envelope(
    "huangli",
    "huangli_almanac",
    chart,
    nodes,
    [],
    [
      region("huangli.region.jianchu", "ring", "建除十二神", ringIds, { active: jianchu }),
      region("huangli.region.yi", "list", "宜", yiIds),
      region("huangli.region.ji", "list", "忌", jiIds),
    ],
    [insight(
      "insight.foundation.jianchu",
      activeId ? [activeId] : [],
      `今日 · ${jianchu || "—"}日（${luck || "平"}）`,
      `${text(chart.date)}，日干支${text(chart.dayGanzhi)}，建除值「${jianchu || "—"}」，通书口径为「${luck || "平"}」。宜：${yi.join("、") || "—"}；忌：${ji.join("、") || "—"}。`,
    )],
  );
}

function buildXingming(chart: JsonRecord): ArtifactPresentation {
  const grids = records(chart.grids);
  const sancai = record(chart.sancai);
  const nodes: VisualNode[] = [];
  const edges: VisualEdge[] = [];
  const gridIds: string[] = [];
  grids.forEach((grid, index) => {
    const key = text(grid.key, `grid${index}`);
    const id = `xingming.grid.${key}`;
    gridIds.push(id);
    nodes.push(node(id, "grid", `${text(grid.label)} ${text(grid.num)}`, `/grids/${index}`, {
      key,
      label: grid.label,
      num: grid.num,
      wuxing: grid.wuxing,
      luck: grid.luck,
      shuliName: grid.name,
      brief: grid.brief,
      note: grid.note,
    }, { rank: key === "ren" ? "primary" : "secondary", group: "xingming.region.wuge" }));
  });
  for (const target of ["tian", "di", "wai", "zong"]) {
    if (!gridIds.includes(`xingming.grid.${target}`)) continue;
    edges.push(edge(`xingming.edge.${target}`, "relates", "xingming.grid.ren", `xingming.grid.${target}`, {
      source_refs: ["/grids"],
    }));
  }
  nodes.push(node("xingming.sancai", "sancai", `三才 ${text(sancai.combo)}`, "/sancai", {
    combo: sancai.combo,
    luck: sancai.luck,
    brief: sancai.brief,
  }, { group: "xingming.region.sancai" }));
  const ren = grids.find((grid) => grid.key === "ren") ?? {};
  const zong = grids.find((grid) => grid.key === "zong") ?? {};
  const insights = [
    insight(
      "insight.foundation.ren",
      ["xingming.grid.ren"],
      `人格 ${text(ren.num)} · ${text(ren.name)}（${text(ren.luck)}）`,
      `人格是主运与性情核心：${text(ren.brief, "以盘面数理为据")}。`,
    ),
    insight(
      "insight.foundation.sancai",
      ["xingming.sancai"],
      `三才配置 ${text(sancai.combo)}（${text(sancai.luck)}）`,
      text(sancai.brief, "三才以天人地五行生克参详。"),
    ),
    insight(
      "insight.foundation.zong",
      ["xingming.grid.zong"],
      `总格 ${text(zong.num)}（${text(zong.luck)}）`,
      `总格主中晚年后运：${text(zong.brief, "以盘面数理为据")}。`,
    ),
  ];
  const unknown = strings(record(chart.strokes).unknown);
  if (unknown.length) {
    insights.push(insight(
      "insight.foundation.unknown",
      [],
      "有字未收录笔画",
      `「${unknown.join("、")}」暂未收录康熙笔画，相关格数不可据以下断。`,
      { certainty: "disputed" },
    ));
  }
  return envelope(
    "xingming",
    "xingming_grid",
    chart,
    nodes,
    edges,
    [
      region("xingming.region.wuge", "grid", "五格数理", gridIds),
      region("xingming.region.sancai", "group", "三才配置", ["xingming.sancai"]),
    ],
    insights,
  );
}

function buildFengshui(chart: JsonRecord): ArtifactPresentation {
  const mingGua = record(chart.mingGua);
  const directions = records(chart.directions);
  const nodes: VisualNode[] = [];
  const memberIds: string[] = [];
  directions.forEach((direction, index) => {
    const gua = text(direction.gua, `dir${index}`);
    const id = `fengshui.dir.${gua}`;
    memberIds.push(id);
    nodes.push(node(id, "direction", `${text(direction.direction)} ${text(direction.star)}`, `/directions/${index}`, {
      gua,
      direction: direction.direction,
      star: direction.star,
      luck: direction.luck,
      isSelf: truthy(direction.isSelf),
    }, { rank: truthy(direction.isSelf) ? "primary" : "secondary", group: "fengshui.region.grid" }));
  });
  const auspicious = directions.filter((item) => item.luck === "吉").map((item) => text(item.direction));
  const inauspicious = directions.filter((item) => item.luck === "凶").map((item) => text(item.direction));
  return envelope(
    "fengshui",
    "fengshui_grid",
    chart,
    nodes,
    [],
    [region("fengshui.region.grid", "grid", "九宫游年八星", memberIds, {
      mingGua: mingGua.gua,
      group: mingGua.group,
    })],
    [
      insight(
        "insight.foundation.minggua",
        [`fengshui.dir.${text(mingGua.gua)}`],
        `命卦 ${text(mingGua.gua)} · ${text(mingGua.group)}`,
        `按生年定为${text(mingGua.gua)}卦，属${text(mingGua.group)}。`,
      ),
      insight(
        "insight.foundation.jifang",
        memberIds,
        "四吉方 / 四凶方",
        `吉方：${auspicious.join("、") || "—"}；凶方：${inauspicious.join("、") || "—"}。`,
      ),
    ],
  );
}

function buildQiufu(chart: JsonRecord): ArtifactPresentation {
  const qian = record(chart.qian);
  return envelope(
    "qiufu",
    "qiufu_lot",
    chart,
    [node("qiufu.qian", "lot", `第 ${text(qian.num)} 签 · ${text(qian.level)}`, "/qian", {
      num: qian.num,
      level: qian.level,
      poem: Array.isArray(qian.poem) ? qian.poem : [],
      plain: qian.plain,
      scene: qian.scene,
    }, { rank: "primary", group: "qiufu.region.qian" })],
    [],
    [region("qiufu.region.qian", "card", "签", ["qiufu.qian"])],
    [insight(
      "insight.foundation.qian",
      ["qiufu.qian"],
      `第 ${text(qian.num)} 签 · ${text(qian.level)}`,
      `${text(qian.plain)}${qian.scene ? ` ${text(qian.scene)}` : ""}`,
      { certainty: "interpretive" },
    )],
  );
}

function buildQimen(chart: JsonRecord): ArtifactPresentation {
  const meta = record(chart.meta);
  const palaces = records(chart.palaces);
  const nodes: VisualNode[] = [];
  const memberIds: string[] = [];
  palaces.forEach((palace, index) => {
    const palaceNumber = text(palace.palace, String(index + 1));
    const id = `qimen.pal.${palaceNumber}`;
    memberIds.push(id);
    nodes.push(node(id, "palace", `${text(palace.skyStar)}${text(palace.gate)}`, `/palaces/${index}`, {
      palace: finiteNumber(palace.palace, index + 1),
      earthStem: palace.earthStem,
      skyStar: palace.skyStar,
      gate: palace.gate,
      spirit: palace.spirit,
      gateLuck: palace.gateLuck,
      starLuck: palace.starLuck,
      spiritLuck: palace.spiritLuck,
      isZhiFu: truthy(palace.isZhiFu),
      isZhiShi: truthy(palace.isZhiShi),
    }, { rank: truthy(palace.isZhiFu) ? "primary" : "secondary", group: "qimen.region.grid" }));
  });
  const auspicious = palaces.filter((palace) => palace.gateLuck === "吉");
  return envelope(
    "qimen",
    "qimen_grid",
    chart,
    nodes,
    [],
    [region("qimen.region.grid", "grid", "九宫奇门盘", memberIds, {
      juName: meta.juName,
      escaping: meta.escaping,
    })],
    [
      insight(
        "insight.foundation.ju",
        [`qimen.pal.${text(meta.zhiFuPalace)}`],
        `${text(meta.juName)} · ${text(meta.term)}`,
        `${text(meta.term)}${text(meta.yuan)}定${text(meta.juName)}；值符「${text(meta.zhiFuStar)}」落${text(meta.zhiFuPalace)}宫，值使「${text(meta.zhiShiGate)}」落${text(meta.zhiShiGatePalace)}宫。`,
      ),
      insight(
        "insight.foundation.jimen",
        memberIds,
        "吉门所在",
        `以三吉门（休、生、开）所临之宫为吉方。${auspicious.length ? `当前吉门宫：${auspicious.map((item) => `${text(item.palace)}宫${text(item.gate)}`).join("、")}` : ""}`,
      ),
    ],
  );
}

function buildLiuren(chart: JsonRecord): ArtifactPresentation {
  const lessons = records(chart.siKe);
  const transmissions = record(chart.sanChuan);
  const lessonType = record(chart.keTi);
  const meta = record(chart.meta);
  const nodes: VisualNode[] = [];
  const edges: VisualEdge[] = [];
  const lessonIds: string[] = [];
  lessons.forEach((lesson, lessonIndex) => {
    const index = Math.trunc(finiteNumber(lesson.index, lessonIndex + 1));
    const id = `liuren.ke.${index}`;
    lessonIds.push(id);
    nodes.push(node(id, "ke", `${text(lesson.upper)}／${text(lesson.lower)}`, `/siKe/${lessonIndex}`, {
      index,
      upper: lesson.upper,
      lower: lesson.lower,
      relation: lesson.relation,
    }, { group: "liuren.region.sike" }));
  });
  const transmissionIds: string[] = [];
  ([['chu', '初传'], ['zhong', '中传'], ['mo', '末传']] as const).forEach(([key, label]) => {
    const id = `liuren.chuan.${key}`;
    transmissionIds.push(id);
    nodes.push(node(id, "chuan", `${label} ${text(transmissions[key])}`, `/sanChuan/${key}`, {
      pos: label,
      zhi: transmissions[key],
    }, { rank: key === "chu" ? "primary" : "secondary", group: "liuren.region.sanchuan" }));
  });
  edges.push(edge(
    "liuren.edge.chu-zhong",
    "progresses_to",
    "liuren.chuan.chu",
    "liuren.chuan.zhong",
    { label: "初→中", source_refs: ["/sanChuan"] },
  ));
  edges.push(edge(
    "liuren.edge.zhong-mo",
    "progresses_to",
    "liuren.chuan.zhong",
    "liuren.chuan.mo",
    { label: "中→末", source_refs: ["/sanChuan"] },
  ));
  return envelope(
    "liuren",
    "liuren_ke",
    chart,
    nodes,
    edges,
    [
      region("liuren.region.sike", "lessons", "四课", lessonIds),
      region("liuren.region.sanchuan", "transmission", "三传", transmissionIds),
    ],
    [
      insight(
        "insight.foundation.keti",
        transmissionIds,
        `发用 · ${text(lessonType.gate)}·${text(lessonType.name)}`,
        `四课以「${text(lessonType.gate)}」法取${text(lessonType.name)}课发用，得三传 ${text(transmissions.chu)}→${text(transmissions.zhong)}→${text(transmissions.mo)}，示事之始中末。`,
      ),
      insight(
        "insight.foundation.meta",
        [],
        `日干寄${text(chart.ji)} · 旬${text(meta.xunHead)}`,
        `日干寄宫于${text(chart.ji)}；本旬${text(meta.xunHead)}，旬空 ${strings(meta.kongwang).join("、")}。`,
      ),
    ],
  );
}

function buildCezi(chart: JsonRecord): ArtifactPresentation {
  const subject = text(chart.subject);
  const split = record(chart.split);
  const nodes = [node("cezi.glyph", "glyph", subject, "/subject", {
    char: subject,
    note: split.note,
  }, { rank: "primary", group: "cezi.region.glyph" })];
  const edges: VisualEdge[] = [];
  const memberIds = ["cezi.glyph"];
  ([['upper', '上／左'], ['lower', '下／右']] as const).forEach(([key, position]) => {
    const part = text(split[key]);
    if (!part) return;
    const strokesKey = key === "upper" ? "upperStrokes" : "lowerStrokes";
    const strokesRaw = split[strokesKey];
    const strokes = strokesRaw === null || strokesRaw === undefined ? null : finiteNumber(strokesRaw);
    const id = `cezi.part.${key}`;
    memberIds.push(id);
    nodes.push(node(
      id,
      "glyph_part",
      strokes === null ? `${part}（笔画未收录）` : `${part}（${strokes}画）`,
      `/split/${key}`,
      { part, strokes, position },
      { rank: "secondary", group: "cezi.region.glyph" },
    ));
    edges.push(edge(`cezi.edge.${key}`, "contains", "cezi.glyph", id, { source_refs: ["/split"] }));
  });
  const regions = [region("cezi.region.glyph", "group", "字象拆解", memberIds)];
  const insights = [insight(
    "insight.foundation.glyph",
    ["cezi.glyph"],
    `所测之字：${subject}`,
    text(split.note, "拆字见意：先看字形，再看字义，末看笔画折卦。"),
  )];

  if (!truthy(chart.complete)) {
    const unresolved = record(chart.unresolved);
    const unresolvedChars = strings(unresolved.chars);
    insights.push(insight(
      "insight.foundation.nofold",
      [],
      "此字未折卦",
      `${unresolvedChars.length ? `「${unresolvedChars.join("、")}」的康熙笔画未收录，折不出卦。` : "未给出可折卦的两半，故不折卦。"}按字象断仍是测字正法。`,
    ));
    return envelope("cezi", "cezi_glyph", chart, nodes, edges, regions, insights);
  }

  const meihua = buildMeihua(chart);
  return envelope(
    "cezi",
    "cezi_glyph_pan",
    chart,
    [...nodes, ...meihua.semantic_graph.nodes],
    [...edges, ...meihua.semantic_graph.edges],
    [...regions, ...meihua.regions],
    [...insights, ...meihua.insight_layers[0].insights],
    meihua.evidence,
    meihua.timeline,
  );
}

const BUILDERS: Record<string, (chart: JsonRecord) => ArtifactPresentation> = {
  liuyao: buildLiuyao,
  meihua: buildMeihua,
  bazi: buildBazi,
  ziwei: buildZiwei,
  huangli: buildHuangli,
  xingming: buildXingming,
  fengshui: buildFengshui,
  qiufu: buildQiufu,
  qimen: buildQimen,
  liuren: buildLiuren,
  cezi: buildCezi,
};

/**
 * Convert one deterministic engine chart to the frontend's stable visual
 * payload.  The function is total: unknown systems and malformed charts fall
 * back to a generic, internally consistent presentation instead of throwing.
 */
export function buildArtifactPresentation(system: string, chart: unknown): ArtifactPresentation {
  const safeSystem = text(system).trim().toLowerCase() || "unknown";
  const safeChart = record(chart);
  const builder = BUILDERS[safeSystem];
  if (!builder) return buildGeneric(safeSystem, safeChart);
  try {
    return builder(safeChart);
  } catch {
    return buildGeneric(safeSystem, safeChart);
  }
}
