// 测字：笔画折不出卦时，宁可无卦，不可假卦。
//
// 这一门的熵源是缘主自己写下的那个字（不由服务端掷），拆法由模型给，
// 引擎只做一件模型做不了的事：把笔画折成卦——并在笔画没有权威底本时拒绝折。
// 缺笔画若按 0 计，会折出一个看着完全正常的卦：卦名、体用、生克一应俱全，
// 缘主分不出真假，我们自己也分不出。这与 xingming「笔画不全就不出吉凶」同一条规矩。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeCezi } from '../src/cezi.mjs'

test('两半笔画都收录：折出卦，且卦面摊在顶层', () => {
  const r = computeCezi({ char: '明', upper: '日', lower: '月', note: '左日右月' })
  assert.equal(r.complete, true)
  assert.equal(r.subject, '明')
  assert.equal(r.split.upperStrokes, 4)
  assert.equal(r.split.lowerStrokes, 4)
  // 顶层要有梅花那套键：visual 层的 source_ref 是 /ben、/hu、/tiYong 这样的顶层路径，
  // 套一层 chart 会让每个节点都指空——图照画，只是全部失去出处。
  assert.ok(r.ben?.name, '卦面没摊在顶层')
  assert.ok(r.hu?.name && r.bian?.binary && r.tiYong?.relation?.type)
  // 折卦沿用梅花两数法，但对外仍是测字
  assert.equal(r.method, '测字·拆字见意')
  assert.match(r.engineVersion, /^cezi@/)
  assert.match(r.foldedVia, /^meihua@/)
})

test('有一半笔画未收录：不折卦，如实点名是哪个字', () => {
  // 目不在姓名笔画表里——这是常态，不是特例
  const r = computeCezi({ char: '相', upper: '木', lower: '目' })
  assert.equal(r.complete, false)
  assert.equal(r.ben, undefined, '笔画不全却折出了卦')
  assert.deepEqual(r.unresolved.chars, ['目'])
  assert.equal(r.split.upperStrokes, 4, '查得到的那一半仍要如实报')
  assert.equal(r.split.lowerStrokes, null)
})

test('没拆（只给字）：不折卦，但字象照样成立', () => {
  const r = computeCezi({ char: '安' })
  assert.equal(r.complete, false)
  assert.equal(r.ben, undefined)
  assert.equal(r.subject, '安')
  assert.deepEqual(r.unresolved.chars, [])
  assert.match(r.unresolved.reason, /没有给出可折卦的两半/)
})

test('未收录的字绝不按 0 折——0 会折出一个看着正常的卦', () => {
  // 若按 0 计：上卦 0%8→8、下卦 8、动爻 0%6→6，是一个完全合法的坤为地六爻动。
  // 缘主看不出它是假的，所以这条钉死。
  const r = computeCezi({ char: '囧', upper: '囧', lower: '囧' })
  assert.equal(r.complete, false)
  assert.equal(r.ben, undefined)
  assert.equal(r.tiYong, undefined)
})

test('拆法原样带回盘面备查', () => {
  const note = '左木右目，木在目前'
  const r = computeCezi({ char: '相', upper: '木', lower: '目', note })
  assert.equal(r.split.note, note)
  assert.equal(r.split.upper, '木')
  assert.equal(r.split.lower, '目')
})

test('没有字就不是占', () => {
  assert.throws(() => computeCezi({ upper: '木', lower: '目' }), /没有要测的字/)
})
