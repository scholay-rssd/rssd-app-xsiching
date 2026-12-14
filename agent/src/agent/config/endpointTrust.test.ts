// 端点信任规则的**跨语言一致性**测试（TS 侧）。
//
// isTrustedQwenEndpoint（这里）与 backend 的 _is_qwen_endpoint 是两份独立实现，
// 此前没有任何东西把它们钉在一起——TS 那份甚至一条测试都没有。
// 一旦分叉，表现是「后台保存成功、agent 静默没有 provider」：两边都不报错，
// 后台显示配置正常，缘主收到「道长暂时开不了口」。
//
// 两侧测试读同一个 fixtures 文件（backend 侧见 tests/test_harness.py 的
// test_endpoint_trust_matches_the_agent_fixtures）。
//
// 向量里带 xn--／全角字符／路径穿越／空 userinfo 的那些不是凑数：它们都是实测
// **抓到过两边答案不同**的真实用例。根因是两个 URL 解析器（WHATWG new URL 与
// Python urlsplit）的规范化行为不同，最要命的一条是
// https://xn--a.…/compatible-mode/v1 —— backend 放行、agent 拒绝，
// 表现正是「后台保存成功、缘主收到道长开不了口」。两侧改成对原始串套同一条正则后，
// 这一整类分歧才消掉。
import { describe, expect, test } from "bun:test";
import { isTrustedQwenEndpoint } from "./providerStore.ts";
import fixtures from "./endpointTrust.fixtures.json" with { type: "json" };

describe("阿里云端点信任规则", () => {
  test("可信端点全部放行", () => {
    for (const url of fixtures.trusted) {
      expect(isTrustedQwenEndpoint(url), `应放行：${url}`).toBe(true);
    }
  });

  test("不可信端点全部拒绝", () => {
    for (const url of fixtures.rejected) {
      expect(isTrustedQwenEndpoint(url), `应拒绝：${url}`).toBe(false);
    }
  });

  test("向量本身要有覆盖度，别退化成空数组也全绿", () => {
    expect(fixtures.trusted.length).toBeGreaterThanOrEqual(14);
    expect(fixtures.rejected.length).toBeGreaterThanOrEqual(28);
  });
});
