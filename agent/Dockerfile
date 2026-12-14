# 道长智能体 + 术数引擎（同一进程，Bun）。构建上下文为仓库根（要 COPY 仓库根的 brand.json 与 backend/skills 口径包）。
# 模型出口只有 qwen3.7-flash OpenAI Chat Completions，文本、Function Calling 和视觉共用。
#
# 合并前是两个容器：agent(Node，术数引擎) + executor(Bun，智能体)。
# 合并的理由：两边都是 JS，Bun 直接跑 .mjs；工具调引擎不必再绕一趟网络。
# 仍保留受鉴权的确定性引擎兼容路由；对话排盘只走进程内 Agent Tools。
FROM oven/bun:1.3-alpine AS runtime

# 时区对术数是硬要求：八字时柱、时辰起卦、节气都按「现在几点」算，差 8 小时就是差 4 个时辰
RUN apk add --no-cache tzdata curl
ENV TZ=Asia/Shanghai

WORKDIR /app
COPY agent/package.json agent/bun.lock ./
RUN bun install --frozen-lockfile
COPY agent/tsconfig.json ./
COPY agent/src ./src
# Agent 人设 Skill 使用同一品牌事实源；运行时仍可由 BRAND_NAME 覆盖。
COPY brand.json ./brand.json
# 术数口径包。放成 <addDir>/guides/<name>/SKILL.md —— 那是 skills/loader.ts 的
# buildSkillMenu 认的结构（GUIDES_SUBDIR），照它摆就不必改上游那份加载器。
# 从前口径包只在 backend 容器里，道长要看某一术的断法只能等 backend 塞给它；
# 现在它自己能列、能读。
COPY backend/skills ./skills-root/guides
# 模型端点与 API Key 不写入镜像、也不在 agent 持久化。唯一真源是 backend
# Setting 表：backend 启动/后台修改时推送，agent 冷启动再通过 BACKEND_INTERNAL_URL
# 水合到 providerStore 进程内存。/home/bun/.executor 仅保留为旧运行目录兼容，不存配置缓存。
RUN mkdir -p /home/bun/.executor && chown -R bun:bun /home/bun/.executor
USER bun

ENV NODE_ENV=production \
    PORT=8710
EXPOSE 8710

HEALTHCHECK --interval=10s --timeout=3s --retries=6 --start-period=5s \
  CMD curl -fsS http://127.0.0.1:8710/health || exit 1

CMD ["bun", "run", "src/agent/boot.ts"]
