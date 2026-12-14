// 术数引擎 HTTP 契约测试。
//
// 原来是 test/server.test.mjs（跑在 node:http 上）。合并进智能体进程后，
// 引擎的外壳换成了 Bun 的 fetch handler，这份测试跟着搬过来——
// 守的东西没变：路由在不在、红线在不在、坏输入回 400 还是 500。
import { expect, test } from "bun:test";
import { executeEngine, handleEngineHTTP } from "./engine.ts";

const post = async (path: string, body: unknown = {}) => {
  const res = await handleEngineHTTP(
    new Request(`http://x${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, json: await res.json() as any };
};

test("六爻起卦：随机能力只供 Agent Tool 进程内调用", async () => {
  const json = await executeEngine("/liuyao/cast", { dayGanzhi: "己丑" }) as any;
  expect(json.method).toBe("金钱卦·六爻纳甲");
  expect(json.day.ganzhi).toBe("己丑");
  expect(json.lines).toHaveLength(6);
  expect(json.primary.name).toBeTruthy();
});

test("六爻 prepare：冻结爻与盘面必须自洽", async () => {
  const json = await executeEngine("/liuyao/prepare", { dayGanzhi: "己丑" }) as any;
  expect(json.lines).toHaveLength(6);
  // 盘面的二进制必须由那六爻推出来——两者不自洽就是「说的盘」和「掷的爻」对不上
  expect(json.chart.baseBinary).toBe(json.lines.map((l: any) => l.value).join(""));
  expect(json.lines.every((l: any) => l.coins.length === 3)).toBe(true);
});

test("六爻 build：纯装卦，由已落库的 lines 重放", async () => {
  const lines = Array.from({ length: 6 }, (_, i) => ({ value: i === 0 ? 0 : 1, moving: i === 0 }));
  const { status, json } = await post("/liuyao/build", { lines, dayGanzhi: "甲子" });
  expect(status).toBe(200);
  expect(json.lines).toHaveLength(6);
  expect(json.primary.name).toBeTruthy();
});

test("断法层：拿冻结盘算用神旺衰应期", async () => {
  const prep = await executeEngine("/liuyao/prepare", { dayGanzhi: "甲子" }) as any;
  const { status, json } = await post("/liuyao/analyze", {
    chart: prep.chart, question: "事业", yongshen: "官鬼", monthZhi: "寅",
  });
  expect(status).toBe(200);
  expect(json.duanfa.roles).toBeTruthy();
  expect(json.duanfa.yongshen.source).toBe("caller");
});

test("随机引擎 HTTP 面关闭，不能绕过 Agent 重摇", async () => {
  for (const path of ["/liuyao/cast", "/liuyao/prepare", "/qiufu"]) {
    expect((await post(path)).status).toBe(404);
  }
});

test("八字带大运：没有大运就只能说性格、说不了「什么时候」", async () => {
  const { status, json } = await post("/bazi/dayun", {
    year: 1990, month: 5, day: 20, hour: 10, gender: "男",
  });
  expect(status).toBe(200);
  expect(json.pillars).toHaveLength(4);
  expect(json.dayun.dayun).toHaveLength(10);
  expect(json.dayun.direction).toBe("顺排");
  // 断法层随盘合成：强弱倾向 + 用神候选。少了它，「身强身弱」就退回模型现推。
  expect(json.duanfa.engineVersion).toContain("bazi-duanfa");
  expect(["偏强", "偏弱", "中和(disputed)"]).toContain(json.duanfa.strength.verdict);
  expect(json.duanfa.yongshen.candidates.length).toBeGreaterThan(0);
});

test("紫微带大限", async () => {
  const { status, json } = await post("/ziwei/daxian", {
    year: 1990, month: 5, day: 20, hour: 10, gender: "男",
  });
  expect(status).toBe(200);
  expect(json.palaces).toHaveLength(12);
  expect(json.daxian.daxian).toHaveLength(12);
  // 断法层随盘合成：庙旺（KB 锚点内如实给，缺格标 kb-gap）+ 三方四正宫组
  expect(json.duanfa.engineVersion).toContain("ziwei-duanfa");
  expect(json.duanfa.brightness).toHaveLength(14);
  expect(json.duanfa.sanfangsizheng.byPalace).toHaveLength(12);
  expect(json.duanfa.sanfangsizheng.soulGroup.axis).toContain("命宫");
});

test("八字与紫微未知时辰返回可识别 400，绝不默认午时", async () => {
  for (const path of ["/bazi/dayun", "/ziwei/daxian"]) {
    const { status, json } = await post(path, {
      year: 1990, month: 5, day: 20, gender: "男",
    });
    expect(status).toBe(400);
    expect(json.error).toBe("bad_request");
    expect(json.message).toContain("invalid_input");
    expect(json.message).toContain("时辰");
  }
});

test("黄历空参数以 Agent 本地日期取今日", async () => {
  const localDate = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const before = localDate();
  const { status, json } = await post("/huangli/day");
  const after = localDate();
  expect(status).toBe(200);
  expect([before, after]).toContain(json.date);
});

test("八字/紫微断法有独立 analyze 路由，不必跟排盘绑在同一份 JSON", async () => {
  const bazi = await executeEngine("/bazi/dayun", {
    year: 1990, month: 5, day: 20, hour: 10, gender: "男",
  }) as any;
  const { status: baziStatus, json: baziJson } = await post("/bazi/analyze", { chart: bazi });
  expect(baziStatus).toBe(200);
  expect(baziJson.duanfa.engineVersion).toContain("bazi-duanfa");

  const ziwei = await executeEngine("/ziwei/daxian", {
    year: 1990, month: 5, day: 20, hour: 10, gender: "男",
  }) as any;
  const { status: ziweiStatus, json: ziweiJson } = await post("/ziwei/analyze", { chart: ziwei });
  expect(ziweiStatus).toBe(200);
  expect(ziweiJson.duanfa.brightness).toHaveLength(14);
});

test("坏输入回 400（调用方能改），不是 500（我们的锅）", async () => {
  const { status, json } = await post("/bazi", {});
  expect(status).toBe(400);
  expect(json.error).toBe("bad_request");
});

test("未知路由 404", async () => {
  const res = await handleEngineHTTP(new Request("http://x/不存在"));
  expect(res.status).toBe(404);
});

test("引擎路由与智能体路由不打架：/api/* 不归引擎管", async () => {
  // boot.ts 按前缀分流；引擎这边收到 /api/* 应当 404，说明分流没写反
  const res = await handleEngineHTTP(new Request("http://x/api/complete", { method: "POST" }));
  expect(res.status).toBe(404);
});
