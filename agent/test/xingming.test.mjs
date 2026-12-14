// 姓名五格：笔画表收字有限，缺字时不许出吉凶。
//
// 从前缺字按 0 画计入格数，而 shuliOf 照样查得出「大吉」「凶」——
// 数字全错、标签却笃定，是最坏的一种形态。
// 补一张几千字的康熙笔画表需要权威底本；没有底本就不能补，
// 凭记忆写笔画数与让模型现推卦象是同一种错。所以改成缺字就撤吉凶。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeXingming } from '../src/xingming.mjs'

test('收录齐全时照常出吉凶', () => {
  const r = computeXingming({ surname: '李', given: '明' })
  assert.equal(r.complete, true)
  assert.equal(r.strokes.unknown.length, 0)
  assert.ok(r.grids.every((g) => g.luck), '每一格都该有吉凶')
  assert.ok(r.sancai.combo && r.sancai.luck)
  assert.equal(r.unresolved, null)
})

test('缺一个字就撤掉全部吉凶，并说清缺的是哪几个字', () => {
  // 萱、欧、靖都不是生僻字，却都不在这 426 字里
  const r = computeXingming({ surname: '王', given: '萱萱' })
  assert.equal(r.complete, false)
  assert.deepEqual(r.strokes.unknown, ['萱', '萱'])
  for (const g of r.grids) {
    assert.equal(g.luck, null, `${g.label} 不该还挂着吉凶`)
    assert.equal(g.name, '')
  }
  assert.equal(r.sancai.combo, null)
  assert.equal(r.sancai.luck, null)
  assert.ok(r.unresolved && r.unresolved.chars.includes('萱'))
  assert.match(r.unresolved.note, /不可据以下断/)
})

test('格数仍然回报——撤的是断语，不是数据', () => {
  const r = computeXingming({ surname: '欧阳', given: '靖宇' })
  assert.equal(r.complete, false)
  assert.equal(r.grids.length, 5)
  assert.ok(r.grids.every((g) => typeof g.num === 'number'))
})

test('_meta 是来源标注，不能被当成一个字查', () => {
  const r = computeXingming({ surname: '李', given: '明' })
  assert.ok(!r.strokes.unknown.includes('_meta'))
  // 直接拿 _meta 当名字也不该崩，只该判为未收录
  const weird = computeXingming({ surname: '李', given: '_' })
  assert.equal(weird.complete, false)
})
