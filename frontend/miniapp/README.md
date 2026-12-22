# linux.do 应用广场（Discourse 微应用）版

把 APP 的「本地模式」（道长 Agent 与排盘引擎在前端跑、`/api/*` 由前端自己应答）打成
linux.do 应用广场能上传的 `app.zip`。只有一处要连服务器：调模型。浏览器在沙箱里
不能直连模型厂商，所以由本站（犀术国学的网站）的 `/api/ai/platform/linuxdo/chat` 转发：站点把这条路径转给
RSSD Center，由 Center 校验论坛签名的身份、按论坛用户计每日次数，再转给模型。这个仓库里没有转发用的后端。

平台规则以官方开发指南为准：<https://github.com/linux-do/mapp-developer-guide>
（本目录 `vendor/discourse-mini-app-sdk/` 是它的 SDK 原样拷贝，来源见那里的 `SOURCE.md`）。

## 一、在论坛上建应用

1. 在 linux.do「我的微应用」里新建应用，记下分配的**应用 ID**（UUIDv7，原样复制，不要自己生成）。
2. 对外的 API 地址就是本站的首页地址（HTTPS，和论坛不是同一个主机名），下文写作 `https://site.example`。

## 二、在 Center 打开转发接口

转发接口是 RSSD Center 站点 AI 服务的一部分，协议见 rssd 仓库的 `docs/app-platform-callers.md`。
要做两件事，都不在这个仓库里：

1. Center 管理界面，本站的「站点服务 → AI」里打开「LINUX DO 微应用」，填上一步的**应用 ID**和
   论坛用户的**每日次数**（一次 = 一次模型请求，一问可能含好几次工具往返；`0` = 不代付，只接受用户自带密钥）。
   沙盒调试期勾上「放行沙盒渠道」，正式上架后去掉。每分钟上限和用哪个模型沿用本站 AI 服务的设置。
2. 站点服务器的代理放行 `/api/ai/platform/linuxdo/chat`：应答 `OPTIONS` 预检，并只给 `https://linux.do`
   这一个来源加跨域响应头（不带 `Access-Control-Allow-Credentials`）。

用户自带密钥要在同一处打开「自带密钥」，并登记允许的厂商地址；应用里预设的两家是
`https://dashscope.aliyuncs.com/compatible-mode/v1` 和 `https://api.deepseek.com/v1`，地址要一字不差
（末尾斜杠不计）。没打开时，填了密钥的用户会被告知清除密钥、改用每日次数。

做完后检查预检：

```bash
curl -i -X OPTIONS -H 'Origin: https://linux.do' -H 'Access-Control-Request-Method: POST' https://site.example/api/ai/platform/linuxdo/chat
```

应返回 `204`，且带 `Access-Control-Allow-Origin: https://linux.do`。

## 三、打包

```bash
cd frontend
npm i --no-save sharp   # 压图用，不写进 package.json；装一次即可
MINI_APP_ID=<应用 ID> MINI_APP_VERSION=1.0.0 MINI_APP_API_ORIGIN=https://site.example npm run build:miniapp
```

产物是 `dist-miniapp/package/app.zip`，**只上传这一个文件**。旁边的 `manifest.json`
是包内清单的副本，方便核对。

- `MINI_APP_API_ORIGIN` 必须与本站在 Center 登记的首页地址的 origin 一字不差（小写、不带路径和末尾斜杠）：
  论坛把它写进令牌的受众，Center 按登记的地址核对。
- 版本号只能是 `x.y.z` 三段数字；新的正式版必须高于历史最高正式版。
- `npm run build:miniapp:debug` 会在 app.js 里内联 sourcemap，只在沙盒排错时用。
- linux.do 的上传上限是 **4096 KiB**（应用页「选择 ZIP」旁写着），打包脚本超了会直接报错。
  所以缺省只带首屏关键字体子集（生僻字回落系统字体），图片重压成 WebP 质量 70、长边
  ≤ 1440px：包约 3.0 MB。`MINI_APP_FONTS=all` 会带上三套字体全部分片（约 +19 MB），
  只有平台放宽上限后才用得上；其余开关见 `miniapp/package.mjs` 开头的注释。

## 四、沙盒测试与提审

1. 在 Center 勾上「放行沙盒渠道」，上传 zip，在沙盒地址（`/apps-sandbox/<id>/…`）里试：
   首页图与字体、问一卦（不填密钥走代付、填自己的密钥各一次）、国学、黄历、档案、
   刷新后档案还在、换一个论坛账号看不到前一位的记录。
2. 提审时把下面这段贴进说明（按实际填写额度与地址）：

> **权限**：`user.read` 用于显示昵称，并让转发端点按论坛用户计次；`storage.read` /
> `storage.write` 把问卦记录与用户自己填的模型密钥存在本浏览器的应用存储里；
> `network.request` 只调用一个端点 `chat`。
>
> **端点 `chat`**（`POST https://site.example/api/ai/platform/linuxdo/chat`，`auth: platform`）：
> 把对话转发给大模型并流式返回。服务端校验论坛签发的 JWT，按论坛用户 ID 计次与限速。
> 用户没填密钥时由我们代付，每人每天 N 次；用户填了自己的阿里云百炼或
> DeepSeek 密钥时，密钥随请求经本端点转给对应厂商，只转发给这两家的官方地址，
> 服务端不保存、不写日志。应用内设置面板向用户写明了这一点。
>
> **数据**：排盘与问卦记录只在用户浏览器里，服务器不留对话内容，也不保存论坛用户 ID 的原文，
> 只记每人每日次数和用量（用户标识经过散列）。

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
`?user=guest`（访客）、`?chat=quota` / `?chat=auth` / `?chat=nokey` / `?chat=badkey`（转发接口的几种失败）。
要连一个会校验令牌、会计次的假服务，用 rssd 仓库的 `scripts/rssd-site-services-mock.mjs --platform linuxdo`。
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
| 不能直连模型厂商、不能带 Authorization | 只把发往 `…/chat/completions` 的请求改走 `sdk.http.stream('chat')` | `src/miniapp/modelBridge.js`、`src/miniapp/relayRequest.js`；服务端在 RSSD Center |
| 管理台 | 不进包 | `src/Root.jsx` |

已知局限：照片（看手相 / 面相）存在 IndexedDB，沙箱里没有，刷新后看不到旧照片；
国学图鉴与 APP 一样只有本地模式那份精简数据；刷新后总是回到首页。
