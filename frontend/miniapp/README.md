# linux.do 应用广场（Discourse 微应用）版

把 APP 的「本地模式」（道长 Agent 与排盘引擎在前端跑、`/api/*` 由前端自己应答）打成
linux.do 应用广场能上传的 `app.zip`。只有一处要连服务器：调模型。浏览器在沙箱里
不能直连模型厂商，所以由本仓库后端的 `/api/miniapp/v1/chat` 转发。

平台规则以官方开发指南为准：<https://github.com/linux-do/mapp-developer-guide>
（本目录 `vendor/discourse-mini-app-sdk/` 是它的 SDK 原样拷贝，来源见那里的 `SOURCE.md`）。

## 一、在论坛上建应用

1. 在 linux.do「我的微应用」里新建应用，记下分配的**应用 ID**（UUIDv7，原样复制，不要自己生成）。
2. 想好对外的 API 地址，例如 `https://api.example.com`。它必须是 HTTPS，且不能和论坛同一个主机名。

## 二、后端开转发端点

在服务器 `.env` 里填（compose 已透传，说明见 `.env.example` 末尾）：

| 变量 | 填什么 |
|---|---|
| `MINIAPP_APP_ID` | 上一步的应用 ID |
| `MINIAPP_AUDIENCE` | 对外 API 的 origin，小写、不带路径，如 `https://api.example.com` |
| `MINIAPP_ALLOW_SANDBOX` | 沙盒调试期填 `1`，正式上架后改回 `0` |
| `MINIAPP_FREE_DAILY_REQUESTS` | 用户不填密钥时，每人每天代付几次**模型请求**（一问可能含好几次工具往返）。`0` = 不代付，只接受用户自带密钥 |
| `MINIAPP_PER_MINUTE` | 每人每分钟转发上限（防刷），默认 30 |

`MINIAPP_APP_ID` 与 `MINIAPP_AUDIENCE` 两项都填了才开张，否则端点一律 404。
代付用的是管理台「模型配置」里那把千问密钥，模型也以那里为准。

重启 backend 后检查预检：

```bash
curl -i -X OPTIONS https://api.example.com/api/miniapp/v1/chat
```

应返回 `204`，且带 `Access-Control-Allow-Origin: https://linux.do`。

## 三、打包

```bash
cd frontend
npm i --no-save sharp   # 压图用，不写进 package.json；装一次即可
MINI_APP_ID=<应用 ID> MINI_APP_VERSION=1.0.0 MINI_APP_API_ORIGIN=https://api.example.com npm run build:miniapp
```

产物是 `dist-miniapp/package/app.zip`，**只上传这一个文件**。旁边的 `manifest.json`
是包内清单的副本，方便核对。

- `MINI_APP_API_ORIGIN` 必须与后端的 `MINIAPP_AUDIENCE` 一字不差。
- 版本号只能是 `x.y.z` 三段数字；新的正式版必须高于历史最高正式版。
- `npm run build:miniapp:debug` 会在 app.js 里内联 sourcemap，只在沙盒排错时用。
- linux.do 的上传上限是 **4096 KiB**（应用页「选择 ZIP」旁写着），打包脚本超了会直接报错。
  所以缺省只带首屏关键字体子集（生僻字回落系统字体），图片重压成 WebP 质量 70、长边
  ≤ 1440px：包约 3.0 MB。`MINI_APP_FONTS=all` 会带上三套字体全部分片（约 +19 MB），
  只有平台放宽上限后才用得上；其余开关见 `miniapp/package.mjs` 开头的注释。

## 四、沙盒测试与提审

1. 后端设 `MINIAPP_ALLOW_SANDBOX=1`，上传 zip，在沙盒地址（`/apps-sandbox/<id>/…`）里试：
   首页图与字体、问一卦（不填密钥走代付、填自己的密钥各一次）、国学、黄历、档案、
   刷新后档案还在、换一个论坛账号看不到前一位的记录。
2. 提审时把下面这段贴进说明（按实际填写额度与地址）：

> **权限**：`user.read` 用于显示昵称，并让转发端点按论坛用户计次；`storage.read` /
> `storage.write` 把问卦记录与用户自己填的模型密钥存在本浏览器的应用存储里；
> `network.request` 只调用一个端点 `chat`。
>
> **端点 `chat`**（`POST https://api.example.com/api/miniapp/v1/chat`，`auth: platform`）：
> 把对话转发给大模型并流式返回。服务端校验论坛签发的 JWT，按论坛用户 ID 计次与限速。
> 用户没填密钥时用我们的千问密钥代付，每人每天 N 次；用户填了自己的阿里云百炼或
> DeepSeek 密钥时，密钥随请求经本端点转给对应厂商，只转发给这两家的官方地址，
> 服务端不保存、不写日志。应用内设置面板向用户写明了这一点。
>
> **数据**：排盘与问卦记录只在用户浏览器里，服务器不留对话内容，只记每人每日次数。

## 五、本地预览（不用上论坛）

`miniapp/preview/` 是一个按 SDK 类型定义造的「假平台」：原生 localStorage /
IndexedDB 一碰就抛错、CSP 和线上运行页一样只放行 `blob:` 图片、setAttribute 等 DOM
方法像线上 SDK 那样被锁死、`confirm` 不弹框、iframe 一导航（history 操作、没拦下的
链接与表单、刷新）就盖上「应用异常跳转」的红色横幅、`chat` 端点返回预设回复——
页面能正常显示、能问答，且 `__miniappPreview` 里的 `violations`、`navigations`、
`blocked` 都为空，说明包在沙箱规则下活得了。

```bash
cd frontend
npm run build:miniapp
rm -rf dist-miniapp/unpacked && unzip -q -DD dist-miniapp/package/app.zip -d dist-miniapp/unpacked
python3 -m http.server 5187 --bind 127.0.0.1
```

打开 <http://127.0.0.1:5187/miniapp/preview/index.html>。地址栏参数：
`?user=guest`（访客）、`?chat=quota` / `?chat=key` / `?chat=badkey`（转发端点的几种失败）。
`unzip -DD` 不能省：ZIP 里的文件时间是 1980 年，不重置的话浏览器会一直用缓存的旧包。

## 实现要点（改代码前先看）

| 平台限制 | 怎么接的 | 在哪 |
|---|---|---|
| 只能是单个 IIFE `app.js` + `app.css` | Vite lib 模式；动态 import 被内联、加载时就求值，所以术数表在 `agentRuntime.js` 求值时就先水合 | `vite.config.js`、`src/local/agentRuntime.js` |
| 原生存储不可用 | 启动时把平台存储读进内存，装成同步的 `localStorage`，写入异步落盘；键按论坛用户加前缀 | `src/miniapp/storage.js` |
| 地址栏属于论坛 | `MemoryRouter`；会话 ID 不写进 URL；清空记录用重挂代替整页刷新 | `src/Root.jsx`、`src/stage/lib/convo.js`、`src/main.jsx` |
| iframe 不许导航（含 history.pushState/back、刷新、`<a href>` 跳转），否则平台判「应用异常跳转」停掉应用；沙箱无 allow-modals，`confirm` 恒为 false | 弹窗与图鉴册不垫历史；黄历链接走内存路由；「重新载入」改为界面重挂；二次确认改用应用内对话框 | `src/stage/lib/embed.js`、`src/miniapp/confirm.js` |
| 图片只能经 SDK 读成 Blob（CSP `img-src blob:`），且 SDK 锁死了 DOM 原型 | 启动时把包内图片全部读成 Blob URL；JSX 运行时换掉宿主元素的 `src` 与行内样式里的 `url()`；样式表里的 `url()` 构建时换成 CSS 变量。不改任何内建对象 | `src/miniapp/assets.js`、`src/miniapp/jsx-runtime.js`、`miniapp/vite-plugin.js` |
| 字体只能 `new FontFace(bytes)` | 首屏关键子集先装；之后按页面上出现的字，找到对应分片再装 | `src/miniapp/fonts.js` |
| 不能直连模型厂商、不能带 Authorization | 只把发往 `…/chat/completions` 的请求改走 `sdk.http.stream('chat')` | `src/miniapp/modelBridge.js`、`backend/app/routers/miniapp.py` |
| 管理台 | 不进包 | `src/Root.jsx` |

已知局限：照片（看手相 / 面相）存在 IndexedDB，沙箱里没有，刷新后看不到旧照片；
国学图鉴与 APP 一样只有本地模式那份精简数据；刷新后总是回到首页。
