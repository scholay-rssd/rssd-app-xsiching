// 口径包链路：菜单从 frontmatter 生成，Skill 工具按名取正文。
//
// 这条链路从前是断的：loadAddDirContext 完整移植了却没有任何调用方、
// registry 里也没有 Skill 工具，于是「道长自己选口径」无从谈起——
// backend 按「本轮在断哪一术」单方面装一份，追问轮换术时装的还是上一卦那门。
import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadAddDirContext, projectGuideForModel, renderGuideVariables } from "./loader.ts";
import { TOOLS_BY_NAME } from "../tools/registry.ts";

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "xj-skills-"));
  const one = join(root, "guides", "reading-liuyao");
  mkdirSync(one, { recursive: true });
  writeFileSync(join(one, "SKILL.md"),
    "---\nname: reading-liuyao\nwhen_to_use: 问一件具体事的成败吉凶\nmenu_order: 1\n" +
    "forbidden: 神煞、确切应验日期\nmust_cite: 本卦、动爻、世应\n" +
    "license: proprietary\nactivity_line: 起了一卦六爻\nmetadata: {system: liuyao, source: internal-path}\n" +
    "---\n\n# 六爻断卦口径\n取用神、辨原忌。\n");
  return root;
}

test("菜单从 frontmatter 的 when_to_use 生成", () => {
  const root = fixture();
  try {
    const ctx = loadAddDirContext([root]);
    expect(ctx).toContain("reading-liuyao");
    expect(ctx).toContain("问一件具体事的成败吉凶");
    // 菜单只给路由指针，不给正文——十三份按需口径包合计几万字，全塞 system 不可行
    expect(ctx).not.toContain("取用神、辨原忌");
    // 执行规则随完整 Skill 按需加载，不提前扩散进常驻菜单。
    expect(ctx).not.toContain("神煞、确切应验日期");
    expect(ctx).not.toContain("本卦、动爻、世应");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("always=true 的编排 Skill 常驻 system，且不会混进按需菜单", () => {
  const root = fixture();
  const orchestration = join(root, "guides", "agent-orchestration");
  const memoryCurator = join(root, "guides", "memory-curator");
  mkdirSync(orchestration, { recursive: true });
  mkdirSync(memoryCurator, { recursive: true });
  writeFileSync(join(orchestration, "SKILL.md"),
    "---\nname: agent-orchestration\nalways: true\ndescription: 自主编排\n---\n\n# 自主流程\n由 Agent 决定何时起卦。\n");
  writeFileSync(join(memoryCurator, "SKILL.md"),
    "---\nname: memory-curator\nalways: true\ndescription: 长期记忆\n---\n\n# 记忆规则\n只有用户原话才能入档。\n");
  try {
    const ctx = loadAddDirContext([root]);
    expect(ctx).toContain("Agent Skill: agent-orchestration");
    expect(ctx).toContain("由 Agent 决定何时起卦");
    expect(ctx).toContain("Agent Skill: memory-curator");
    expect(ctx).toContain("只有用户原话才能入档");
    // 只出现常驻标题一次；按需菜单不再列它。
    expect(ctx.match(/agent-orchestration/g)?.length).toBe(1);
    expect(ctx.match(/memory-curator/g)?.length).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("always Skill 的品牌变量由 Agent runtime 渲染", () => {
  expect(renderGuideVariables("你是「{{BRAND_NAME}}」", { BRAND_NAME: "天机阁" }))
    .toBe("你是「天机阁」");
});

test("Skill 工具按名取到正文", async () => {
  const root = fixture();
  try {
    const tool = TOOLS_BY_NAME.get("Skill")!;
    const { modelContent: body } = await tool.run({ name: "reading-liuyao" }, { addDirs: [root] } as never);
    expect(body).toContain("取用神、辨原忌");
    expect(body.split("\n")[0]).toBe("## 本 Skill 的执行规则（必须遵守）");
    expect(body).toContain("禁止事项（不得推断、补写或断言）：神煞、确切应验日期");
    expect(body).toContain("必须引用的依据（解读须明确落在这些依据上）：本卦、动爻、世应");
    // frontmatter 不是整体透传：只投影执行规则，部署、运营与路由字段都不可见。
    expect(body).not.toContain("menu_order");
    expect(body).not.toContain("proprietary");
    expect(body).not.toContain("起了一卦六爻");
    expect(body).not.toContain("internal-path");
    expect(body).not.toContain("问一件具体事的成败吉凶");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("规则投影按允许键通用于任意 Skill，不依赖术数名称", () => {
  const raw = [
    "---",
    "name: general-reasoning",
    "forbidden: 无依据的结论",
    "must_cite: 输入中的可验证事实",
    "metadata: {deployment: private-cluster}",
    "---",
    "# 通用推理",
    "先核对事实。",
  ].join("\n");
  const projected = projectGuideForModel(raw);
  expect(projected).toContain("禁止事项（不得推断、补写或断言）：无依据的结论");
  expect(projected).toContain("必须引用的依据（解读须明确落在这些依据上）：输入中的可验证事实");
  expect(projected).toContain("# 通用推理");
  expect(projected).not.toContain("private-cluster");
});

test("没有规则型元数据时，Skill 正文保持原样且不生成空规则块", () => {
  const raw = [
    "---",
    "name: plain-guide",
    "metadata:",
    "  deployment: secret",
    "  forbidden: nested-secret-must-not-become-a-rule",
    "---",
    "",
    "# 普通指南",
    "正文。",
  ].join("\n");
  expect(projectGuideForModel(raw)).toBe("# 普通指南\n正文。");
});

test("菜单里没有的名字：如实说没有，不退回一份别的", async () => {
  const root = fixture();
  try {
    const tool = TOOLS_BY_NAME.get("Skill")!;
    const { modelContent: out } = await tool.run({ name: "reading-nonexistent" }, { addDirs: [root] } as never);
    // 照着错的口径断，盘面还是自洽的、缘主看不出来——宁可它知道自己没拿到
    expect(out).toContain("没有找到");
    expect(out).not.toContain("取用神");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("名字只认菜单里那种形状，不许拿它读别的文件", async () => {
  const tool = TOOLS_BY_NAME.get("Skill")!;
  for (const bad of ["../../etc/passwd", "/etc/passwd", "a/b", "..", "Reading-Liuyao"]) {
    const { modelContent: out } = await tool.run({ name: bad }, { addDirs: ["/app/skills-root"] } as never);
    expect(out).toContain("没有叫");
  }
});

test("菜单按各 guide 声明的 menu_order 排，不是字母序", () => {
  const root = mkdtempSync(join(tmpdir(), "xj-order-"));
  try {
    // 字母序会把 zzz 排最后、aaa 排最前；声明位次要求反过来。
    for (const [name, order] of [["aaa-late", 9], ["zzz-first", 1]] as const) {
      const d = join(root, "guides", name);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "SKILL.md"), `---\nname: ${name}\nwhen_to_use: 用途\nmenu_order: ${order}\n---\n\n正文\n`);
    }
    const ctx = loadAddDirContext([root]);
    // 位次靠前的更容易被选中，所以这个顺序不是排版偏好，是路由权重
    expect(ctx.indexOf("zzz-first")).toBeLessThan(ctx.indexOf("aaa-late"));
    // 例子要指向真实存在的技能——写死一个不存在的名字，模型会照着白调一轮
    expect(ctx).toContain("先加载 `zzz-first`");
    // 但**不摆调用写法**：那是全仓唯一一处示范「调用可以写成一行文本」的地方，
    // 而模型本来就有把 tool_use 降级成正文的倾向（线上 [offer_choices]…</invoke>）。
    expect(ctx).not.toContain('Skill({"name"');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("单独成组时:「其它」这种空标题摘掉,craft 这种有意义的留下", () => {
  const mk = (root: string, name: string, axis?: string) => {
    const d = join(root, "guides", name);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "SKILL.md"),
      `---\nname: ${name}\nwhen_to_use: 用途\n${axis ? `axis: ${axis}\n` : ""}---\n\n正文\n`);
  };
  const a = mkdtempSync(join(tmpdir(), "xj-grp-a-"));
  const b = mkdtempSync(join(tmpdir(), "xj-grp-b-"));
  try {
    mk(a, "reading-x");             // 无 axis → 归「其它」
    expect(loadAddDirContext([a])).not.toContain("### 其它");
    mk(b, "wl-structure", "craft"); // 标题本身说明用途,单独成组也要留
    expect(loadAddDirContext([b])).toContain("### craft");
  } finally {
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  }
});
