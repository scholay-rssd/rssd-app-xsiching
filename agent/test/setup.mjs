// bun test 与 node --test 两条路的 preload：把术数表夹具的路径准备好。
//
// 为什么需要：生产上这些表只从数据库来（agent 开机向 backend 拉一次再水合），
// 镜像里一个 JSON 都不带。测试不连库，而 19 个排盘引擎在模块顶层就把表绑死了——
// 没有夹具，import 一个引擎就抛。
//
// 两条路怎么挂上去：
//   bun test    → bunfig.toml 的 [test] preload
//   node --test → package.json 里的 --import ./test/setup.mjs
// 两者都在任何测试文件被 import **之前**执行，赶得上那些顶层绑定。
//
// 真正设变量的是 ../local-data.mjs（离线脚本也用它），这里只是把它挂到测试上。
import '../local-data.mjs'

// HTTP handler 单测明确选择本机不鉴权；生产默认是空 token 也拒绝。
process.env.ALLOW_INSECURE_INTERNAL_DEV ||= '1'
