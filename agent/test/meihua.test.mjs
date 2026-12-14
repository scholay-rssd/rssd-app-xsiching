// 梅花易数引擎金标测试——node --test。
// 主锚点：经典「观梅占」（辰年十二月十七日申时）→ 泽火革、体兑用离、用克体、变泽山咸、互天风姤。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { qiguaByTime, qiguaByNumbers, buildPan, castByTime, tiYongRelation } from '../src/meihua.mjs'
import { loadBagua } from '../src/data.mjs'

test('起卦取数：观梅占 辰年十二月十七日申时', () => {
  // 年取地支序（辰=5），时取地支序（申=9），月日用农历数
  const q = qiguaByTime({ yearZhi: 5, month: 12, day: 17, hourZhi: 9 })
  assert.equal(q.upperNum, 2, '上卦=(5+12+17)%8=2=兑')
  assert.equal(q.lowerNum, 3, '下卦=(5+12+17+9)%8=3=离')
  assert.equal(q.movingLine, 1, '动爻=43%6=1=初爻')
})

test('观梅占装盘：泽火革 → 体兑用离 → 用克体 → 变泽山咸、互天风姤', () => {
  const pan = castByTime({ yearZhi: 5, month: 12, day: 17, hourZhi: 9 })
  assert.equal(pan.ben.name, '革', '本卦=泽火革')
  assert.equal(pan.ben.binary, '101110')
  // 体用：动初爻在下卦 → 用=下(离)、体=上(兑)
  assert.equal(pan.tiYong.tiTrigram.name, '兑')
  assert.equal(pan.tiYong.yongTrigram.name, '离')
  assert.equal(pan.tiYong.relation.type, '用克体', '离火克兑金 → 用克体（少女受伤）')
  assert.equal(pan.tiYong.relation.luck, '凶')
  // 变卦：初爻变 → 泽山咸
  assert.equal(pan.bian.name, '咸')
  assert.equal(pan.bian.binary, '001110')
  // 互卦：下互巽、上互乾 → 天风姤
  assert.equal(pan.hu.lower.name, '巽')
  assert.equal(pan.hu.upper.name, '乾')
  assert.equal(pan.hu.name, '姤')
})

test('体用生克五种关系（以体金为例）', () => {
  assert.equal(tiYongRelation('金', '金').type, '比和')
  assert.equal(tiYongRelation('金', '土').type, '用生体') // 土生金
  assert.equal(tiYongRelation('金', '水').type, '体生用') // 金生水
  assert.equal(tiYongRelation('金', '火').type, '用克体') // 火克金
  assert.equal(tiYongRelation('金', '木').type, '体克用') // 金克木
  assert.equal(tiYongRelation('金', '火').luck, '凶')
  assert.equal(tiYongRelation('金', '木').luck, '小吉')
})

test('数字起卦与余0进位（8→坤、余0动爻取6）', () => {
  const p = buildPan(qiguaByNumbers(8, 8))
  assert.equal(p.ben.lower.name, '坤')
  assert.equal(p.ben.upper.name, '坤')
  assert.equal(p.ben.name, '坤')
  assert.equal(p.movingLine, 4) // (8+8)%6=4
  // 动爻在上卦(4>3) → 用=上、体=下；坤坤比和
  assert.equal(p.tiYong.relation.type, '比和')
})

test('乾为天 动二爻：体用与变卦结构自洽', () => {
  const p = buildPan(qiguaByNumbers(1, 1)) // 上乾下乾, 动=(1+1)%6=2
  assert.equal(p.ben.name, '乾')
  assert.equal(p.movingLine, 2)
  // 动二爻在下卦 → 用下体上，均乾 → 比和
  assert.equal(p.tiYong.relation.type, '比和')
  // 变卦：乾下卦二爻变 → 下卦=101(离)？ 乾111 二爻(index1)变→101=离；上乾 → 火天大有
  assert.equal(p.bian.binary, '101111')
})

test('先天数/五行/二进制与 bagua.json 一致（防漂移）', () => {
  const bagua = loadBagua().bagua
  assert.equal(bagua.length, 8)
  const nums = new Set(bagua.map((t) => t.xiantianNum))
  for (let i = 1; i <= 8; i++) assert.ok(nums.has(i), `先天数 ${i} 存在`)
  // 关键锚点
  const byNum = new Map(bagua.map((t) => [t.xiantianNum, t]))
  assert.equal(byNum.get(1).name, '乾')
  assert.equal(byNum.get(8).name, '坤')
  assert.equal(byNum.get(3).name, '离')
  assert.equal(byNum.get(3).wuxing, '火')
})
