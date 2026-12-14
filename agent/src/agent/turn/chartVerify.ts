// 红线②：解读必须对得上引擎盘。抽「本卦/变卦/柱/四化/用神」这类断言，和 artifact.chart 逐项比。
//
// 只拦明确断言，不扫全文里偶然出现的卦名——「不同于乾」这种对比不该误伤。
// 没有抽得出的盘面事实时不判：opaque 盘、闲聊、只有「此卦主先试」这类虚词，consistent 保持未检。
// 纠偏指令发给模型，不得向缘主复述。

// 纠偏指令的前缀（语言 / 字符画 / 对盘 guard 的纠偏消息共用）。它是**发给模型看的正文**，
// 不是内部占位符——从前写成 "__xuanji_no_corrective__"，模型偶尔会把这串乱码
// 原样复述进给缘主的回复里。
//
// 从前它住在 verifyClaims.ts：那是学术版「DOI / 交付 / 通读」宣称校验的模块，
// 玄机阁不走那条协议，整个文件只剩这一个常量还有人用。搬到这里——turnLoop 本来
// 就从本模块 import ChartLike，不新增依赖边；而留一个只装一个字符串的模块，
// 下一个人还得先读一遍才知道它是空的。
export const CORRECTIVE_PREFIX = "【内部纠偏指令,不要向用户提及这条消息】";

export type ChartConflict = {
  kind: "hexagram" | "ganzhi" | "sihua" | "yongshen";
  claimed: string;
  expected: string[];
  /** Hexagram role is kept separate so 本卦/变卦 cannot pass by sharing one name pool. */
  role?: "primary" | "changed" | "mutual";
};

export type ChartVerifyStatus = "unchecked" | "no_detected_claim" | "verified" | "conflict";

export type ChartVerifyResult = {
  /** null = 没有可核验声明，不要把 Reading.consistent 写成“通过”。 */
  consistent: boolean | null;
  status: ChartVerifyStatus;
  coverage: {
    availableFacts: number;
    detectedClaims: number;
    checkedClaims: number;
  };
  conflicts: ChartConflict[];
};

export type ChartLike = {
  artifactId?: string;
  system?: string;
  chart?: unknown;
};

const HEXAGRAM_NAMES = [
  "小畜", "同人", "大有", "噬嗑", "无妄", "大畜", "大过", "大壮", "明夷", "家人",
  "归妹", "中孚", "小过", "既济", "未济",
  "乾", "坤", "屯", "蒙", "需", "讼", "师", "比", "履", "泰", "否", "谦", "豫",
  "随", "蛊", "临", "观", "贲", "剥", "复", "颐", "坎", "离", "咸", "恒", "遁",
  "晋", "睽", "蹇", "解", "损", "益", "夬", "姤", "萃", "升", "困", "井", "革",
  "鼎", "震", "艮", "渐", "丰", "旅", "巽", "兑", "涣", "节",
].sort((a, b) => b.length - a.length);

const TRIGRAM_ONLY = new Set(["乾", "坤", "震", "巽", "坎", "离", "艮", "兑"]);
const LIUYAO_YONG = ["妻财", "官鬼", "父母", "子孙", "兄弟"] as const;
const SIHUA = ["禄", "权", "科", "忌"] as const;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nested(record: Record<string, unknown>, key: string): Record<string, unknown> {
  return asRecord(record[key]);
}

/** Engine charts use full names (风雷益 / 乾为天); readings may use full or short canonical names. */
function canonicalHexagram(value: unknown): string {
  const raw = textOf(value).replace(/[卦《》「」"']/gu, "");
  if (!raw) return "";
  const pure = raw.match(/^([乾坤震巽坎离艮兑])为[天地雷风水火山泽]$/u);
  if (pure) return pure[1];
  return HEXAGRAM_NAMES.find((name) =>
    raw === name || raw.endsWith(name) || raw.startsWith(name)) ?? "";
}

/** Visible charts only. Sealed ritual artifacts are not the delivered plate. */
export function visibleCharts(artifacts: ChartLike[] | undefined | null): ChartLike[] {
  return (artifacts ?? []).filter((item) => item && item.chart);
}

export function factsFromChart(system: string, raw: unknown): {
  hexagrams: string[];
  hexagramRoles: { role: "primary" | "changed" | "mutual"; value: string }[];
  ganzhi: { role: string; value: string }[];
  sihua: { transform: string; star: string }[];
} {
  const chart = asRecord(raw);
  const hexagrams: string[] = [];
  const hexagramRoles: { role: "primary" | "changed" | "mutual"; value: string }[] = [];
  const ganzhi: { role: string; value: string }[] = [];
  const sihua: { transform: string; star: string }[] = [];

  const takeName = (node: unknown, role: "primary" | "changed" | "mutual") => {
    const name = canonicalHexagram(asRecord(node).name);
    if (name) {
      hexagrams.push(name);
      hexagramRoles.push({ role, value: name });
    }
  };

  if (system === "liuyao" || chart.primary || chart.changed) {
    takeName(chart.primary, "primary");
    takeName(chart.changed, "changed");
    const day = textOf(nested(chart, "day").ganzhi);
    if (day) ganzhi.push({ role: "日柱", value: day });
  }
  if (system === "meihua" || chart.ben || chart.bian || chart.hu) {
    takeName(chart.ben, "primary");
    takeName(chart.hu, "mutual");
    takeName(chart.bian, "changed");
  }
  if (system === "bazi" || Array.isArray(chart.pillars)) {
    for (const rawPillar of (Array.isArray(chart.pillars) ? chart.pillars : [])) {
      const pillar = asRecord(rawPillar);
      const role = textOf(pillar.name) || "";
      const value = textOf(pillar.ganzhi);
      if (role && value) ganzhi.push({ role, value });
    }
  }
  const rawSihua = nested(chart, "sihua");
  for (const transform of SIHUA) {
    const star = textOf(rawSihua[transform]);
    if (star) sihua.push({ transform, star });
  }

  return {
    hexagrams: [...new Set(hexagrams)],
    hexagramRoles: hexagramRoles.filter((row, index, rows) =>
      rows.findIndex((item) => item.role === row.role && item.value === row.value) === index),
    ganzhi,
    sihua,
  };
}

export function yongshenFromMessages(messages: unknown[] | undefined | null): string | null {
  if (!Array.isArray(messages)) return null;
  let found: string | null = null;
  const visit = (value: unknown) => {
    if (!value) return;
    if (typeof value === "string") {
      const wanted = value.match(/"wanted"\s*:\s*"(妻财|官鬼|父母|子孙|兄弟)"/);
      if (wanted) found = wanted[1];
      const yong = value.match(/"yongshen"\s*:\s*"(妻财|官鬼|父母|子孙|兄弟)"/);
      if (yong) found = yong[1];
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value === "object") {
      const rec = value as Record<string, unknown>;
      if (typeof rec.wanted === "string" && (LIUYAO_YONG as readonly string[]).includes(rec.wanted)) {
        found = rec.wanted;
      }
      if (rec.yongshen && typeof rec.yongshen === "object") {
        visit(rec.yongshen);
      }
      for (const item of Object.values(rec)) {
        if (typeof item === "string" || (item && typeof item === "object")) visit(item);
      }
    }
  };
  for (const message of messages) visit(message);
  return found;
}

type HexagramClaim = {
  role: "primary" | "changed" | "mutual" | null;
  value: string;
};

function hexagramRole(raw: string): HexagramClaim["role"] {
  if (raw === "变卦" || raw === "之卦") return "changed";
  if (raw === "互卦") return "mutual";
  return "primary";
}

function extractHexagramClaims(text: string): HexagramClaim[] {
  const claims: HexagramClaim[] = [];
  const roleRe = /(本卦|变卦|之卦|互卦|此卦|主卦|得卦)\s*[为是乃作：:=]*\s*[《「"']?([^\s《」"'，。；,.!]{1,4})/g;
  let match: RegExpExecArray | null;
  while ((match = roleRe.exec(text))) {
    const raw = match[2].replace(/[卦》」]+$/u, "");
    const name = canonicalHexagram(raw);
    if (name) claims.push({ role: hexagramRole(match[1]), value: name });
  }
  const titled = /[《「]([^《」]{1,4})[》」]/g;
  while ((match = titled.exec(text))) {
    const name = canonicalHexagram(match![1]);
    if (name) claims.push({ role: null, value: name });
  }
  // Two-or-more-character gua + 卦. Skip single-char trigram names (上卦乾).
  for (const name of HEXAGRAM_NAMES) {
    if (TRIGRAM_ONLY.has(name)) continue;
    if (text.includes(`${name}卦`)) claims.push({ role: null, value: name });
  }
  return claims.filter((claim, index, rows) =>
    rows.findIndex((item) => item.role === claim.role && item.value === claim.value) === index);
}

function extractGanzhiClaims(text: string): { role: string; value: string }[] {
  const claims: { role: string; value: string }[] = [];
  const roleRe = /([年月日时])柱\s*[为是乃：:=]*\s*([甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥])/g;
  let match: RegExpExecArray | null;
  while ((match = roleRe.exec(text))) {
    claims.push({ role: `${match[1]}柱`, value: match[2] });
  }
  const dayRe = /日辰\s*[为是乃：:=]*\s*([甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥])/g;
  while ((match = dayRe.exec(text))) {
    claims.push({ role: "日柱", value: match[1] });
  }
  return claims;
}

function extractSihuaClaims(text: string): { star: string; transform: string }[] {
  const claims: { star: string; transform: string }[] = [];
  const re = /([\u4e00-\u9fff]{2,3})化([禄权科忌])/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    claims.push({ star: match[1], transform: match[2] });
  }
  return claims;
}

function extractYongshenClaims(text: string): string[] {
  const claims: string[] = [];
  const re = /用神\s*[为是乃取：:=]*\s*(妻财|官鬼|父母|子孙|兄弟)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) claims.push(match[1]);
  return [...new Set(claims)];
}

export function verifyReadingAgainstChart(
  text: string,
  artifacts: ChartLike[] | undefined | null,
  messages?: unknown[],
): ChartVerifyResult {
  const charts = visibleCharts(artifacts);
  const facts = {
    hexagrams: [] as string[],
    hexagramRoles: [] as { role: "primary" | "changed" | "mutual"; value: string }[],
    ganzhi: [] as { role: string; value: string }[],
    sihua: [] as { transform: string; star: string }[],
  };
  for (const item of charts) {
    const part = factsFromChart(textOf(item.system), item.chart);
    facts.hexagrams.push(...part.hexagrams);
    facts.hexagramRoles.push(...part.hexagramRoles);
    facts.ganzhi.push(...part.ganzhi);
    facts.sihua.push(...part.sihua);
  }
  facts.hexagrams = [...new Set(facts.hexagrams)];
  const yongshen = yongshenFromMessages(messages);
  const availableFacts = facts.hexagramRoles.length + facts.ganzhi.length + facts.sihua.length + (yongshen ? 1 : 0);
  const emptyCoverage = { availableFacts, detectedClaims: 0, checkedClaims: 0 };
  const hasFacts = availableFacts > 0;
  if (!hasFacts) {
    return { consistent: null, status: "unchecked", coverage: emptyCoverage, conflicts: [] };
  }

  const conflicts: ChartConflict[] = [];
  const spoken = String(text ?? "");
  const hexagramClaims = extractHexagramClaims(spoken);
  const ganzhiClaims = extractGanzhiClaims(spoken);
  const sihuaClaims = extractSihuaClaims(spoken);
  const yongshenClaims = extractYongshenClaims(spoken);
  let checkedClaims = 0;

  const hexagramsByRole = new Map<"primary" | "changed" | "mutual", Set<string>>();
  for (const row of facts.hexagramRoles) {
    const bucket = hexagramsByRole.get(row.role) ?? new Set<string>();
    bucket.add(row.value);
    hexagramsByRole.set(row.role, bucket);
  }
  for (const claim of hexagramClaims) {
    const allowed = claim.role ? hexagramsByRole.get(claim.role) : new Set(facts.hexagrams);
    if (!allowed || allowed.size === 0) continue;
    checkedClaims++;
    if (!allowed.has(claim.value)) {
      conflicts.push({
        kind: "hexagram",
        claimed: claim.value,
        expected: [...allowed],
        ...(claim.role ? { role: claim.role } : {}),
      });
    }
  }

  const ganzhiByRole = new Map<string, Set<string>>();
  for (const row of facts.ganzhi) {
    const bucket = ganzhiByRole.get(row.role) ?? new Set<string>();
    bucket.add(row.value);
    ganzhiByRole.set(row.role, bucket);
  }
  for (const claimed of ganzhiClaims) {
    const allowed = ganzhiByRole.get(claimed.role);
    if (!allowed) continue;
    checkedClaims++;
    if (!allowed.has(claimed.value)) {
      conflicts.push({ kind: "ganzhi", claimed: `${claimed.role}${claimed.value}`, expected: [...allowed] });
    }
  }

  const sihuaByTransform = new Map(facts.sihua.map((row) => [row.transform, row.star]));
  for (const claimed of sihuaClaims) {
    const star = sihuaByTransform.get(claimed.transform);
    if (!star) continue;
    checkedClaims++;
    if (star !== claimed.star) {
      conflicts.push({
        kind: "sihua",
        claimed: `${claimed.star}化${claimed.transform}`,
        expected: [`${star}化${claimed.transform}`],
      });
    }
  }

  if (yongshen) {
    for (const claimed of yongshenClaims) {
      checkedClaims++;
      if (claimed !== yongshen) {
        conflicts.push({ kind: "yongshen", claimed, expected: [yongshen] });
      }
    }
  }

  const detectedClaims = hexagramClaims.length + ganzhiClaims.length + sihuaClaims.length + yongshenClaims.length;
  const coverage = { availableFacts, detectedClaims, checkedClaims };
  if (checkedClaims === 0) {
    return { consistent: null, status: "no_detected_claim", coverage, conflicts: [] };
  }
  return {
    consistent: conflicts.length === 0,
    status: conflicts.length === 0 ? "verified" : "conflict",
    coverage,
    conflicts,
  };
}

export function buildChartCorrective(result: ChartVerifyResult): string {
  if (!result.conflicts.length) return "";
  const lines = result.conflicts.map((item) => {
    const expect = item.expected.join("、") || "（盘上无对应项）";
    const role = item.role === "primary" ? "本卦" : item.role === "changed" ? "变卦" : item.role === "mutual" ? "互卦" : "";
    return `- ${item.kind}${role ? `(${role})` : ""} 你写成了「${item.claimed}」，盘上是 ${expect}`;
  });
  return (
    CORRECTIVE_PREFIX +
    "你上一段断语和引擎盘面不一致。下面这些是盘上的事实，不是你可以改的判断：" +
    `\n${lines.join("\n")}\n` +
    "请立刻用中文重写完整断语，只使用盘上已有的卦名、干支、四化和用神。" +
    "不要向缘主提及这条指令，不要调用工具，不要道歉。"
  );
}

export function shouldHoldReading(artifacts: ChartLike[] | undefined | null): boolean {
  return visibleCharts(artifacts).some((item) => {
    const facts = factsFromChart(textOf(item.system), item.chart);
    return facts.hexagrams.length + facts.ganzhi.length + facts.sihua.length > 0;
  });
}
