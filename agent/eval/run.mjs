// 排盘正确率金标集门禁（跨引擎，可扩展）。运行：node agent/eval/run.mjs
// 每条用例是「输入 + 期望关键字段」的手工核对锚点；新增用例只需往 golden-cases.json 追加。
// 退出码非 0 = 有回归，供 CI 门禁。
import '../local-data.mjs'  // 必须排在引擎 import 之前：设好离线夹具路径
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { buildChart } from '../src/liuyao.mjs'
import { castByTime, castByNumbers } from '../src/meihua.mjs'
import { jianChuOf } from '../src/huangli.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const cases = JSON.parse(readFileSync(join(__dirname, 'golden-cases.json'), 'utf8'))

function run(c) {
  if (c.engine === 'liuyao') {
    const lines = [...c.in.binary].map((ch, i) => ({ index: i + 1, value: +ch, moving: (c.in.moving || []).includes(i + 1), tag: '' }))
    const g = buildChart(lines, { dayGanzhi: c.in.dayGanzhi })
    return { primary: g.primary.name, changed: g.changed ? g.changed.name : null, world: g.primary.worldLine, response: g.primary.responseLine, movingLines: g.movingLines }
  }
  if (c.engine === 'meihua') {
    const p = c.in.method === 'time' ? castByTime(c.in) : castByNumbers(c.in.a, c.in.b)
    return { ben: p.ben.name, tiyong: p.tiYong.relation.type, bian: p.bian.name, hu: p.hu.name, moving: p.movingLine }
  }
  if (c.engine === 'huangli') return { jianchu: jianChuOf(c.in.dayZhi, c.in.monthZhi) }
  throw new Error('unknown engine ' + c.engine)
}

function mismatch(actual, expect) {
  for (const k of Object.keys(expect)) {
    if (JSON.stringify(actual[k]) !== JSON.stringify(expect[k])) return { k, a: actual[k], e: expect[k] }
  }
  return null
}

let pass = 0
const fails = []
console.log('\n排盘正确率金标集（确定性引擎门禁）\n' + '─'.repeat(56))
for (const c of cases) {
  let miss = null, err = null
  try { miss = mismatch(run(c), c.expect) } catch (e) { err = e.message }
  const ok = !miss && !err
  if (ok) pass++; else fails.push(c.id)
  const detail = ok ? '' : (err || `期望 ${miss.k}=${JSON.stringify(miss.e)}，实得 ${JSON.stringify(miss.a)}`)
  console.log(`${ok ? '✔' : '✗'} ${c.id.padEnd(20)} ${c.engine.padEnd(8)} ${detail}`)
}
console.log('─'.repeat(56))
console.log(`排盘正确率：${pass}/${cases.length}  (${(100 * pass / cases.length).toFixed(1)}%)`)
if (fails.length) console.log('回归：' + fails.join('、'))
console.log('')
process.exit(fails.length ? 1 : 0)
