import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { guaEntries } from '../src/local/codexGua.js'
import { firstClause, guaLines, pickDailyGua } from '../src/stage/lib/dailyGua.js'

const book = JSON.parse(readFileSync(new URL('../../docs/knowledge-base/data/hexagrams-full.json', import.meta.url), 'utf8'))
const entries = guaEntries(book.hexagrams)
const flat = entries.map((entry) => ({ ...entry.data, name: entry.key }))

test('the hexagram catalogue of the local builds holds all sixty-four hexagrams', () => {
  assert.equal(entries.length, 64)
  assert.equal(new Set(entries.map((entry) => entry.key)).size, 64)
  for (const gua of flat) {
    assert.equal(guaLines(gua).length, 6, gua.name)
    assert.ok(gua.guaci && gua.daxiang && gua.tuan, gua.name)
    assert.equal(gua.yaoci.length, 6, gua.name)
    assert.ok(gua.imagery && gua.wuxing && gua.palaceName, gua.name)
    for (const related of [gua.cuo, gua.zong, gua.hu]) assert.ok(entries.some((entry) => entry.key === related.key), gua.name)
  }
  const named = Object.fromEntries(flat.map((gua) => [gua.name, gua]))
  assert.deepEqual([named.乾.imagery, named.屯.imagery, named.泰.imagery, named.未济.imagery], ['天', '水雷', '地天', '火水'])
  assert.deepEqual(guaLines(named.屯), [1, 0, 0, 0, 1, 0])
  assert.equal(named.乾.cuo.key, '坤')
  assert.equal(firstClause(named.乾.guaci), named.乾.guaci)
  assert.deepEqual(guaEntries(null), [])
})

test('the daily draw changes from day to day and stays the same within a day', () => {
  const drawn = []
  for (let day = 0; day < 365; day += 1) {
    const date = new Date(2027, 0, 1 + day)
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    drawn.push(pickDailyGua(flat, iso, '').name)
    assert.equal(pickDailyGua(flat, iso, '').name, drawn.at(-1))
  }
  assert.ok(new Set(drawn).size >= 60, `only ${new Set(drawn).size} hexagrams in a year`)
  const repeats = drawn.filter((name, index) => index > 0 && name === drawn[index - 1]).length
  assert.ok(repeats <= 15, `${repeats} days repeat the day before`)
})
