import { expect, test } from "bun:test";

import { resolveInternalAuthPolicy } from "./auth.ts";

test("空内部令牌默认关闭，开发环境也必须显式 opt-in", () => {
  expect(resolveInternalAuthPolicy({ ENVIRONMENT: "development" })).toEqual({
    token: "",
    allowInsecureDev: false,
  });
  expect(resolveInternalAuthPolicy({
    ENVIRONMENT: "development",
    ALLOW_INSECURE_INTERNAL_DEV: "1",
  }).allowInsecureDev).toBe(true);
});

test("production/prod/NODE_ENV=production 永不接受无令牌开发开关", () => {
  for (const env of [
    { ENVIRONMENT: "production" },
    { APP_ENV: "prod" },
    { NODE_ENV: "production" },
  ]) {
    expect(resolveInternalAuthPolicy({
      ...env,
      ALLOW_INSECURE_INTERNAL_DEV: "true",
    }).allowInsecureDev).toBe(false);
  }
});

test("配置服务间令牌时始终关闭无鉴权模式", () => {
  expect(resolveInternalAuthPolicy({
    ENVIRONMENT: "development",
    EXECUTOR_AUTH_TOKEN: "shared-secret",
    ALLOW_INSECURE_INTERNAL_DEV: "1",
  })).toEqual({ token: "shared-secret", allowInsecureDev: false });
});
