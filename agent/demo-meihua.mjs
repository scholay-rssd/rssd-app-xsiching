// 梅花易数演示。运行：node agent/demo-meihua.mjs
import './local-data.mjs'  // 必须排在引擎 import 之前：设好离线夹具路径
import { castByTime, castByNumbers } from './src/meihua.mjs'

function show(pan, title) {
  const r = pan.tiYong.relation
  console.log(`\n【${pan.method}】${title}`)
  console.log(`本卦：${pan.ben.name}（下${pan.ben.lower.name}·上${pan.ben.upper.name}）  动 ${pan.movingLine} 爻`)
  console.log(`体用：体=${pan.tiYong.ti}${pan.tiYong.tiTrigram.name}(${pan.tiYong.tiTrigram.wuxing})　用=${pan.tiYong.yong}${pan.tiYong.yongTrigram.name}(${pan.tiYong.yongTrigram.wuxing})`)
  console.log(`主断：${r.type} → ${r.luck}（${r.note}）`)
  console.log(`互卦：${pan.hu.name}（过程）　变卦：${pan.bian.name}（结果：${pan.bian.vsTi.type}·${pan.bian.vsTi.luck}）`)
}

// 经典观梅占：辰年(5)十二月十七日 申时(9)
show(castByTime({ yearZhi: 5, month: 12, day: 17, hourZhi: 9 }), '· 观梅占（辰年十二月十七日申时）')

// 数字起卦示例：报两个数
show(castByNumbers(7, 16), '· 数字起卦（7、16）')

console.log('\n（起卦与断卦均为确定性算法；卦意渲染交 LLM 基于此盘 + 知识库完成。）\n')
