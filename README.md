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

## 三种构建

三种构建里，道长智能体和排盘引擎都在浏览器（或手机的 WebView）里运行，账号、案卷等数据存在本机。
区别只在模型请求怎么发出去：

| 构建 | 命令 | 模型请求 |
| --- | --- | --- |
| 网站版（xsiching.com 的首页） | `npm run build` | 走本站的 `/api/ai`，由 RSSD Center 中转。访客不填密钥，按每日次数使用 |
| iOS 应用 | `npm run build:app` | 登录本站的账号后走本站的 `/api/ai`，带登录令牌，按账号的每日次数使用；也可以自己填模型密钥，从手机直连模型服务 |
| 微应用 | `npm run build:miniapp` | 经所在平台的通道转发 |

挂到站点上的包用 `npm run build:site` 构建（产物在 `dist-site/`）：入口页由站点在 `/` 和下面这些路径上给出，
其余文件放在站点的 `/apps/divination/` 下，图片、字体的地址在构建和渲染时补上这个前缀（`src/site/assets.js`）。

`build:site` 最后一步（`site/prerender.mjs`）把首页组件画成 HTML 写进入口页，访客不必等脚本就能看到首页；
只在直接打开 `/`、没有要接续的对话、显示简体时才显示它。道长智能体和排盘引擎由 `src/local/agentLoader.js`
在首屏之后取，不要从别处静态引入 `agentRuntime.js`。

网站版占用的路径：`/`、`/codex`、`/almanac`、`/dossier`、`/account`。`/archive` 是站上文章的地址，
应用不占用，导航里的"文庫"指向它。

## 开发

```bash
cd frontend
npm ci
npm test
npm run dev
```

`npm run dev` 启动的是网站版。它的 `/api/ai` 需要一个应答方，开发时用 rssd 仓库里的本地假服务：

```bash
node scripts/rssd-site-services-mock.mjs --port 8791 --daily 3
```

```bash
VITE_SITE_API=http://127.0.0.1:8791 npm run dev
```

假服务的回答是一段固定的文字；问题以 `/fail <错误码>` 开头时按那个错误码拒绝，用来看界面对各种拒绝的提示。

### iOS 应用的登录

iOS 应用不是本站的页面，它用「客户端登录」：用系统浏览器打开本站的 `/account/authorize/`，登录后跳回
`xsiching://sign-in`，再用授权码换令牌（`src/app/client.js`，约定见 rssd 的 `docs/app-sites.md`）。
令牌存在系统钥匙串里。上线前站点一侧要做两件事：

- 在 Center「站点服务」页给本站登记客户端：标识 `xsiching-app`，回调地址 `xsiching://sign-in`。
- 应用的页面来自 `capacitor://localhost`，对本站的请求是跨域的。站点服务器要对
  `/api/ai/session`、`/api/ai/chat`、`/api/account/token`、`/api/account/token/revoke`、`/api/account/me`、
  `/api/account/delete`、`/api/account/improve` 应答 `OPTIONS` 预检，并给这个来源加上
  `Access-Control-Allow-Origin`（允许 `Authorization` 和 `Content-Type` 请求头，不带 `Allow-Credentials`）。

在电脑的浏览器里调试登录：假服务登记一个回跳到本机的客户端并提供登录页，开发服务器把 `/api` 和 `/account/` 都转给它。

```bash
node scripts/rssd-site-services-mock.mjs --port 8791 --client xsiching-app=http://127.0.0.1:5188/sign-in --account-pages
```

```bash
VITE_LOCAL_MODE=1 VITE_SITE_API=http://127.0.0.1:8791 VITE_APP_SITE_ORIGIN=http://127.0.0.1:5188 npx vite --port 5188 --host 127.0.0.1
```

引擎的测试用 Node 运行：

```bash
cd agent
npm run test:engine
```

智能体的测试需要 [Bun](https://bun.sh)：`bun test src/agent`。

### iOS 应用的会员订阅

应用里的会员走 App Store 的自动续期订阅：App Store 管扣款和续期，本站（RSSD Center）管谁是会员。
应用把苹果签过名的交易原文交给本站，由服务端验证后把会员记到账号上，应用自己不判断谁是会员。

- 原生一侧是 `frontend/ios/App/App/Subscriptions.swift`（StoreKit 2），页面一侧是 `frontend/src/app/subscription.js`。
- **本站这一头还没有做。** 卖哪些商品由本站说了算：本站没有列出商品时，应用里不出现任何购买入口，所以这一版装到手机上是看不到订阅的。
  接口先照 rssd-center 的 `rssd/SITE-SERVICES.md`「Apple subscriptions」一节写了，那一节的路由还是占位，定稿后要对一遍
  （两处路径都在 `subscription.js` 的开头）。
- 上线前还要：在 App Store Connect 签《付费 App 协议》、建订阅群组和商品；站点配好用户协议和隐私说明的地址（订阅页上必须有）。
- 在电脑的浏览器里调试时，开发服务器带一个假商店（`frontend/src/app/devStore.js`），正式构建里没有它。
- 真正的购买流程（StoreKit 弹窗、续订通知）还没有在模拟器或真机上跑过，要等本站一头做好、Xcode 里配了 StoreKit 测试配置之后再验。

## 还没做的

- 案卷还只存在访客自己的浏览器或手机里。接入 RSSD Center 的存储之后才能跨设备。
- `src/dev/` 里仍有原后端管理接口的模拟数据，页面已经不用。

设计见 rssd 仓库的 `docs/app-sites.md`。

## 许可

代码以 AGPL-3.0 发布，见 `LICENSE`。图片、字体和数据表不在其列，见 `NOTICE.md`。
