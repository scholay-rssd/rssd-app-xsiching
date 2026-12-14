// 二十八宿值日的门禁。
//
// huangli.json 里那一块把核验做得很足：主锚点 + 备用锚点、与时区无关的日计数公式、
// 三个手算样例、46 个外部日期点、跟 lunar-javascript 逐日比对 600 天、
// 还留了一个错表当反例。**但那些全是散文**——没有一条在跑。
//
// 这个文件把其中能自动执行的部分变成真的断言，重点是数据自己点出的那条免费自检：
//
//     28 = 4 × 7，所以值宿的七曜与星期严格一一对应。
//
// 这条恒等式极硬：锚点差一天、取模写错正负、order 数组顺序被人动过——
// 任何一种都会让它当场崩掉。数据里记的那个反例（quan77 老黄历恒差 +16 位）
// 正是被这条筛出来的。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { DATA_DIR } from '../src/data.mjs'
import { xiuOf } from '../src/huangli-detail.mjs'

const block = JSON.parse(readFileSync(join(DATA_DIR, 'huangli.json'), 'utf8')).shen.ershibaXiu

test('七曜自检：每一天的值宿五行必须与星期吻合（28 = 4 × 7）', () => {
  // 数据里写着这条恒等式，却从来没人跑过。它是锚点相位与取模方向的完整证明：
  // 只要有一天对不上，就说明相位或取模错了。
  const elementToWeekday = block.rule.sevenLuminaryCheck.elementToWeekday
  const mismatches = []
  const seen = new Set()

  // 跨越闰年、跨年、以及负日数（锚点之前）——负数取模是这类实现最常见的错处
  for (const [y0, m0, d0, days] of [[2024, 1, 1, 400], [1949, 10, 1, 60], [2060, 3, 1, 60]]) {
    for (let i = 0; i < days; i++) {
      const t = new Date(Date.UTC(y0, m0 - 1, d0 + i))
      const [y, m, d] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]
      const x = xiuOf(y, m, d)
      assert.ok(x, `${y}-${m}-${d} 应当算得出值宿`)
      seen.add(x.name)
      const want = elementToWeekday[x.element]
      assert.notEqual(want, undefined, `${x.name} 的 element=${x.element} 不在七曜表里`)
      if (want !== t.getUTCDay()) {
        mismatches.push(`${y}-${m}-${d} 值宿=${x.fullName}(${x.element}) 应配星期${want}，实为星期${t.getUTCDay()}`)
      }
    }
  }

  assert.deepEqual(mismatches.slice(0, 5), [], [
    '七曜自检崩了。这说明二十八宿的锚点相位或取模方向错了——',
    '不是「差一点」，是整条轮转错位，全年每一天的值宿都不对。',
    `共 ${mismatches.length} 处不符。`,
  ].join('\n'))

  assert.equal(seen.size, 28, `样本应覆盖 28 宿，实际只出现 ${seen.size} 个`)
})

test('数据里那三个手算样例必须真的算得出来', () => {
  for (const v of block.rule.verify) {
    const [y, m, d] = v.date.split('-').map(Number)
    const got = xiuOf(y, m, d)
    assert.equal(got?.name, v.expected, `${v.date}（${v.weekday}）应为 ${v.expected}`)
  }
})

test('主锚点与备用锚点在同一条轮转上（两者互为独立佐证）', () => {
  for (const key of ['anchor', 'anchorAlt']) {
    const a = block.rule[key]
    if (!a) continue
    const [y, m, d] = a.date.split('-').map(Number)
    const got = xiuOf(y, m, d)
    assert.equal(got?.name, a.xiu, `${key}（${a.date}）应为 ${a.xiu}`)
    assert.equal(
      block.rule.order.indexOf(a.xiu), a.index,
      `${key}.index 与 order 下标对不上（本块约定 0 基）`,
    )
  }
})

test('order 与 xiu 条目一一对应，且 entryIndex 是 1 基', () => {
  assert.equal(block.rule.order.length, 28)
  assert.equal(block.xiu.length, 28)
  assert.deepEqual(block.xiu.map((x) => x.name), block.rule.order,
    'xiu 条目顺序必须与 order 一致，否则按下标取回的宿是错的')
  for (const [i, x] of block.xiu.entries()) {
    assert.equal(x.index, i + 1, `${x.name} 的 index 应为 1 基`)
  }
})
