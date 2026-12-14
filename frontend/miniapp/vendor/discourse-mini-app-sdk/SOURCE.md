# 来源

linux.do 官方微应用开发指南仓库 `sdk/` 目录的原样拷贝，未作改动：

- 仓库：https://github.com/linux-do/mapp-developer-guide
- 提交：44141fbee68fd5f783f5c2bd0e662fad28cf3556（2026-11-12）

本项目只用到 `pack.mjs`（把构建产物打成平台接受的 app.zip，见 `../../package.mjs`）。
运行时 SDK 由论坛的微应用加载器注入为 `globalThis.miniApp`，不从这里打包。
服务端验签在 `backend/app/miniapp_auth.py`，是对 `server.mjs` 的 Python 移植。

升级：重新拷贝上游 `sdk/` 并更新上面的提交号。
