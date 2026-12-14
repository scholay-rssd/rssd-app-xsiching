# 犀术国学

犀术国学（xsiching.com）的应用：与 AI 道长对话的命理工具，包含十余种术数的确定性排盘引擎。
它是 [rssd](https://github.com/scholay-rssd/rssd) 的一个功能站点应用，以子模块的形式挂在 rssd 的 `apps/xsiching`。

## 目录

| 路径 | 内容 |
| --- | --- |
| `frontend/` | 网页与 iOS 应用（React 18 + Vite，iOS 用 Capacitor，工程在 `frontend/ios/`） |
| `agent/` | 道长智能体与术数引擎。引擎是确定性的排盘与断法，不交给模型硬算 |
| `backend/skills/` | 智能体使用的口径包（各术数的解读指南） |
| `docs/knowledge-base/data/` | 引擎使用的术数数据表，来源登记在其中的 `sources.json` |
| `brand.json` | 品牌名的唯一事实源 |

## 开发

```bash
cd frontend
npm ci
npm test
npm run dev
```

引擎的测试用 Node 运行：

```bash
cd agent
npm run test:engine
```

智能体的测试需要 [Bun](https://bun.sh)：`bun test src/agent`。

## 现状

代码从原项目按原样搬入，目录结构未改。接下来的改动：

- AI 调用改走站点自己的 `/api/ai`（由 RSSD Center 中转），不再在前端保存模型密钥。
- 账号和存档改用 RSSD Center 的通行证和存储服务，原来的 Python 后端不再使用。
- 作为站点首页挂到 xsiching.com，文章页保留原地址。

设计见 rssd 仓库的 `docs/app-sites.md`。在这些改动完成之前，`backend/skills/` 保留原路径，
`frontend/miniapp/` 等与原后端相关的部分可能无法使用。

## 许可

代码以 AGPL-3.0 发布，见 `LICENSE`。图片、字体和数据表不在其列，见 `NOTICE.md`。
