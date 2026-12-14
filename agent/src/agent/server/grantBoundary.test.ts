import { expect, test } from "bun:test";

import { validateAgentGrants } from "./grantBoundary.ts";

test("结构化 grant 逐字段校验并绑定当前会话", () => {
  const result = validateAgentGrants([{
    dataClass: "sensitive.birth",
    scopeId: "conv-7",
    askId: "ask-9",
    allowedTools: ["cast_bazi", "cast_bazi"],
    ignored: "不能顺带变成权限",
  }], "conv-7");
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.grants).toEqual([{
      dataClass: "sensitive.birth",
      scopeId: "conv-7",
      askId: "ask-9",
      allowedTools: ["cast_bazi"],
    }]);
  }
});

test("字符串 grant、错 scope 与无工具范围都 fail closed", () => {
  expect(validateAgentGrants(["sensitive.birth"], "conv-7").ok).toBe(false);

  const wrongScope = validateAgentGrants([{
    dataClass: "sensitive.birth",
    scopeId: "another-conversation",
    askId: "ask-9",
    allowedTools: ["cast_bazi"],
  }], "conv-7");
  expect(wrongScope.ok).toBe(false);
  if (!wrongScope.ok) expect(wrongScope.status).toBe(403);

  expect(validateAgentGrants([{
    dataClass: "sensitive.birth",
    scopeId: "conv-7",
    askId: "ask-9",
    allowedTools: [],
  }], "conv-7").ok).toBe(false);
});
