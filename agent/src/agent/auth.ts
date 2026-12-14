// 内网 Bearer 鉴权 —— backend 经 Authorization: Bearer <EXECUTOR_AUTH_TOKEN> 调用,
// 执行器用同一把令牌做常量时间校验。
//
// H5 加固:① 常量时间比较(防 bearer timing 侧信道);② 空 token 默认 fail-closed；
// 只有本机显式 ALLOW_INSECURE_INTERNAL_DEV=1 才开放。容器 compose 必设 token。

import { timingSafeEqual } from "node:crypto";

type AuthEnvironment = Record<string, string | undefined>;

/** 纯函数导出供安全边界单测；不对外暴露运行时密钥。 */
export function resolveInternalAuthPolicy(env: AuthEnvironment): {
  token: string;
  allowInsecureDev: boolean;
} {
  // 只认执行器令牌，不回退到模型上游密钥。
  const token = env.EXECUTOR_AUTH_TOKEN || "";
  const runtime = (env.ENVIRONMENT || env.APP_ENV || env.NODE_ENV || "").trim().toLowerCase();
  const production = runtime === "production" || runtime === "prod";
  const explicitOptIn = /^(1|true|yes|on)$/i.test(env.ALLOW_INSECURE_INTERNAL_DEV || "");
  return { token, allowInsecureDev: !token && !production && explicitOptIn };
}

const POLICY = resolveInternalAuthPolicy(process.env);

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function authOK(req: Request): boolean {
  if (!POLICY.token) {
    return POLICY.allowInsecureDev;
  }
  const h = req.headers.get("authorization") || "";
  return safeEqual(h, "Bearer " + POLICY.token);
}

export function tokenConfigured(): boolean {
  return POLICY.token !== "";
}

export function insecureInternalDevAllowed(): boolean {
  return POLICY.allowInsecureDev;
}
