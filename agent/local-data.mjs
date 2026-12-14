// 让**离线脚本**（eval、demo、造样本）能在不连数据库的情况下跑排盘引擎。
//
// 生产上术数表只从库来：agent 开机向 backend 拉一次再水合，镜像里一个 JSON 都不带。
// 但 eval/demo 这些脚本是拿命令行直接跑的，没有 backend 也没有库。
//
// 用法：**放在引擎 import 之前的第一行**。
//     import './local-data.mjs'
//     import { buildChart } from './src/liuyao.mjs'
// ESM 的 import 按书写顺序求值，所以这一句的副作用赶得上引擎模块顶层那些绑定。
// 顺序写反了会抛「尚未从库水合」——那正是 fail-closed 该有的样子。
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

process.env.TRIGRAMS_DATA_DIR ||= resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../docs/knowledge-base/data',
)
