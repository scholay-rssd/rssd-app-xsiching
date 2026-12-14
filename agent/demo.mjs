// 现场起一卦并打印（服务端起卦 + 装卦）。运行：node agent/demo.mjs
import './local-data.mjs'  // 必须排在引擎 import 之前：设好离线夹具路径
import { castChart } from './src/liuyao.mjs'

const now = new Date()
const chart = castChart({ date: now, question: '今日运势如何？' })

console.log(`\n【${chart.method}】  ${chart.day.ganzhi}日  旬空:${chart.day.kong.join('')}`)
console.log(`所问：${chart.question}`)
const arrow = chart.changed ? ` → 变 ${chart.changed.name}（${chart.changed.palace}）` : ''
console.log(`本卦：${chart.primary.name}（${chart.primary.palace}·${chart.primary.palaceElement}）  世${chart.primary.worldLine} 应${chart.primary.responseLine}${arrow}`)
console.log(`动爻：${chart.movingLines.length ? chart.movingLines.join('、') + ' 爻' : '无（六爻安静）'}\n`)

const seq = ['初', '二', '三', '四', '五', '上']
for (let i = 5; i >= 0; i--) {
  const r = chart.lines[i]
  const marks = [r.isWorld ? '世' : '', r.isResponse ? '应' : '', r.moving ? '○动' : '', r.kong ? '空' : ''].filter(Boolean).join(' ')
  const chg = r.changedTo ? `  → ${r.changedTo.najia} ${r.changedTo.relative}` : ''
  console.log(`${seq[i]}爻  ${r.liuShen}  ${r.relative}·${r.najia}(${r.element})  ${r.yinYang}${r.moving ? r.tag : ''}  ${marks}${chg}`)
}
console.log('\n（排盘由确定性引擎生成；解读将由 LLM 基于此盘面 + 知识库检索完成，不改盘。）\n')
