# @8tri/agent · 道长智能体 + 术数确定性引擎

同一个 Bun 进程装着两样东西（`bun run start`，单端口 8710，backend 的 `ENGINE_URL` 与 `EXECUTOR_URL` 指向同一处）：

- **智能体**（`src/agent/`）：单一 `qwen3.7-flash` 的 OpenAI Chat Completions 多模态 turn loop、**无子进程**。内部使用 `model/types.ts` 的中性消息/工具/流事件 IR，上游协议只接受 OpenAI 格式，不再提供其它原生出口或独立视觉 provider。backend 经 `POST /api/turn/stream` 喂 history、受信用户/会话标识、既有 artifact 与通用 grant；常驻 Skill 提供人格/输出/自主编排和长期记忆规则，模型自主加载术数 Skill、选择并调用完整 Tool registry。排盘/断法直接调用同进程引擎，工具自行生成 `agent-artifact.v1` 与 `visual-reading.v1` presentation。经典检索与八个固定档案 Tool 回调 backend `/api/internal/*`；不存在任意写库工具，身份/scope 也不暴露为模型参数。`/api/*` 以 `EXECUTOR_AUTH_TOKEN` 鉴权，生产未配即拒绝启动（fail-closed）。
- **术数引擎**（`src/*.mjs`）：确定性排盘与断法，**禁 LLM 硬算**（红线③）。**唯一事实源是库**（backend 的 `kb_assets` 表）：开机向 backend 拉一次（`GET /api/internal/kb-assets`）水合进程内缓存，**然后才** import 引擎；镜像里不带任何 JSON，拉不到就 fail-closed——业务面不装载、`/api/*` 持续 503，绝不悄悄换一套口径接着排。`docs/knowledge-base/data/` 只是测试夹具，须显式设 `TRIGRAMS_DATA_DIR` 才会读盘，生产刻意不设。引擎 HTTP 面（`/liuyao/*`、`/bazi`、`/ziwei` 等）与智能体共用进程，供同进程 Tool 调用、金标测试和非对话兼容入口；对话路径不再由 backend 按术名分派引擎。

## 已实现

| 模块 | 能力 | 状态 |
|---|---|---|
| `src/liuyao.mjs` | 六爻纳甲装卦：服务端 CSPRNG 起卦 + 全装卦（纳甲/六亲/世应/六神/旬空 + 动爻→变卦） | ✅ 测试全绿 |
| `src/liuyao-duanfa.mjs` | 六爻断法：用神/元忌神、旺衰、月破、进退、应期（`/liuyao/analyze` 随盘返回 `duanfa`） | ✅ 测试全绿 |
| `src/meihua.mjs` | 梅花易数：时间/数字起卦 + 本卦/体用/互卦/变卦 + 体用生克断吉凶 | ✅ 测试全绿 |
| `src/bazi.mjs` + `bazi-dayun.mjs` + `bazi-duanfa.mjs` | 八字四柱（节气换月/真太阳时/十神藏干）+ 大运流年 + 断法（得令得地得势→强弱评分 + 扶抑用神候选，临界带 `disputed`；`/bazi/dayun` 随盘合成） | ✅ 测试全绿 |
| `src/ziwei.mjs` + `ziwei-daxian.mjs` + `ziwei-duanfa.mjs` | 紫微斗数安星四化 + 大限 + 断法（庙旺亮度只收 KB 已锚定格子、缺格标 `kb-gap`；三方四正；`/ziwei/daxian` 随盘合成） | ✅ 测试全绿 |
| `src/huangli.mjs` + `wannianli.mjs` | 黄历建除十二神宜忌 + 万年历整月（农历/节气/节日一并给全） | ✅ 测试全绿 |
| `src/qimen.mjs` / `src/daliuren.mjs` | 时家奇门遁甲（转盘法真起局）/ 大六壬（月将加时真起课） | ✅ 测试全绿 |
| `src/fengshui.mjs` / `src/xingming.mjs` / `src/qiufu.mjs` | 八宅游年八星 / 姓名五格三才 / 求签（透明随机） | ✅ 测试全绿 |
| `src/solar.mjs` + `lunar.mjs` + `ganzhi.mjs` | 历法层：节气（太阳视黄经）/ 真太阳时 / 农历定朔定气 / 连续干支纪日 | ✅ 测试全绿 |
| `src/agent/` | 智能体层：常驻/按需 Skill、turn loop、完整工具注册表、受控长期记忆、artifact/presentation、排盘按会话（`sessionId`，无会话时退到 `askId`）幂等防重摇、Agent-owned 视觉观察与 provider 连接 | ✅ bun test 全绿 |

评测门禁见 [eval/README.md](eval/README.md)：`node eval/run.mjs`（排盘正确率，退出码供 CI）。

## 红线落地

- **起卦熵源在服务端**（`castLines` 用 `node:crypto`）。`buildChart` 只接受完整 6 爻；API 层不得接受客户端注入的爻值 → 防"挑卦"（A6 缺口 B3）。
- **六爻/求签不暴露可填写随机值的 `cast_*` 工具**：模型调用 `ask_user` 发起仪式，Agent Tool 内部用引擎 CSPRNG 一次生成 artifact，并通过 ask 的不透明 state 交给 FastAPI 保存；同 ask 的 ledger + single-flight 复用原结果。模型能决定何时发起，不能提供爻值、签号或重摇。
- **随机能力不对 HTTP 开放**：通过 Bearer 鉴权也不能调 `/liuyao/cast`、`/liuyao/prepare`、`/qiufu`，它们固定返回 `agent_tool_only`；只有进程内 Agent Tool 可以消耗随机熵。
- **禁 LLM 硬算**：引擎纯确定性，智能体只在拿到 `chart`（及 `duanfa`）后做解读，不参与任何干支/卦爻计算。
- **展示与盘同源**：工具在 Agent 内把 chart 投影为 `visual-reading.v1`；FastAPI 只保存 artifact 并转发 presentation，不再按术数构建卡片或校验盘义。
- **视觉观察也由 Agent 拥有**：图片与对话、工具调用共用同一个 `qwen3.7-flash` provider；不切换视觉模型，也不保存第二套端点或密钥。`/api/vision/analyze` 从对应 Skill 读取 observe 口径，强制结构化 Tool 输出，覆盖面相、手相、测字 OCR 与住宅风水照片，并生成安全 `handoff`、UI-ready `presentation` 与去人脸/掌纹几何的 `agent-vision-record.v1`。
- **长期记忆由 Agent 决定、backend 强制边界**：常驻 `memory-curator` Skill 决定何时读取、保存或替换；`read_user_archive` 与七个写工具（`remember_user_fact`、`remember_user_note`、`remember_user_relationship`、`remember_birth_profile`、`save_conversation_recap`、`save_case_summary`、`record_prophecy`；以 `src/agent/tools/registry.ts` 的 `MEMORY_TOOL_NAMES` 为准）只调用固定内部契约。`userId/scopeId` 从受信 `ToolCtx` 注入，不在模型 schema 中；同意、精确原话校验、敏感过滤、权威与持久化仍由 backend 执行。

## 用法

```js
import { castChart, buildChart, castLines } from './src/liuyao.mjs'

// 一步到位：服务端起卦 + 装卦
const chart = castChart({ date: new Date(), question: '今日运势' })

// 或分步（起卦与装卦分离，便于持久化 lines 后重放）
const lines = castLines()                    // 服务端熵源
const chart2 = buildChart(lines, { dayGanzhi: '甲子' })
```

## 命令

```bash
bun run start                       # 起 sidecar（智能体 /api/* + 引擎 /liuyao 等，同端口 8710）
bun run test:engine                 # 引擎金标测试（排盘与断法，全绿）
                                    # 展开即 node --import ./test/setup.mjs --test test/*.test.mjs
                                    # `--import` 不能省：引擎在模块顶层绑表，夹具必须先于第一个 import 生效
bun test src/agent                  # 智能体层单测（turn loop / 工具注册表 / 适配器）
node eval/run.mjs                   # 排盘正确率门禁（退出码供 CI）
node demo.mjs                       # 六爻：现场起一卦
node demo-meihua.mjs                # 梅花：观梅占 + 数字起卦
```

## 模型配置与预算

模型只有一个 —— 没有档位。四个 tier 别名（`main`/`haiku`/`sonnet`/`opus`）已经退休：它们是 Anthropic 时代「快模型做分类、贵模型写正文」那套的遗迹，切到单一千问之后四个槽位全解析到同一个字符串，既不表达选择也不表达能力，只是让每个调用点先想一下「我该报哪个档」再得到同一个答案。

唯一配置入口是后台 `/admin/harness`（“道长 Agent 配置”），**只有三格**：阿里云百炼业务空间的 OpenAI-compatible API Host、模型名（默认 `qwen3.7-flash`）、API Key；外加一个 `active` 紧急停用开关。

其余运行参数按千问官方文档**定死在 [`src/agent/config/qwenPolicy.ts`](src/agent/config/qwenPolicy.ts)**，那是唯一真源：应用上下文软窗 **200K** = 输入软预算 **167,232** + 单轮输出上限 **32,768**（这个恒等式被压缩墙直接使用，改任何一项都要保持相加为 200,000）；思考**开、最小预算 1,024**（qwen3.7-flash 是 thinking-native、官方默认开思考的模型）；显式 ephemeral 缓存；并行工具开、工具参数流式关；单图最多 **2,621,440** 像素、不开高分辨率。厂商硬规格作钳制天花板：上下文 1,000,000、最大输入 991,808、**最大输出 131,072**、最大思维链 262,144。缓存只降低费用与延迟，**不会减少上下文窗口占用**。

这九项从前是后台的九个输入框。收回来的理由是它们要求管理员知道「思考与正文共用同一个完成窗」「显式缓存边界是消息级」这类只有读过实现才知道的事，而配错的表现全是静默的——道长少想两步、缓存命中率掉一半、长会话提前截断，界面上一切正常。

## 范围与后续

**装卦（盘面）与规则可判的断法都在引擎层**：六爻用神旺衰应期、八字强弱与扶抑用神候选、紫微庙旺与三方四正——写成代码就永远正确，不再让模型凭记忆现推。**取象发挥与人话断语**归智能体：基于盘面、`duanfa`、按需加载的 Skill 和经典检索生成；artifact 与 presentation 也在 Agent 内完成。FastAPI 不再选择术数、解释 chart 或做领域一致性判断，只执行平台通用策略并持久化/回放。

完整边界见 [`../docs/agent-architecture.md`](../docs/agent-architecture.md)。
