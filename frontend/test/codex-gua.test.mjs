import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { firstClause, guaLines, pickDailyGua } from '../src/stage/lib/dailyGua.js'

// 随包的图鉴数据：网站版、手机 APP 和微应用的 /api/codex/<册> 读的就是它
const books = JSON.parse(readFileSync(new URL('../src/local/codex-data.json', import.meta.url), 'utf8'))
const flat = books.gua.map((entry) => ({ ...entry.data, name: entry.key, img: entry.img }))

test('the bundled catalogue is the generator\'s output and holds every book in full', () => {
  const check = spawnSync(process.execPath, [fileURLToPath(new URL('../../tools/data/build-codex-data.mjs', import.meta.url)), '--check'], { encoding: 'utf8' })
  assert.equal(check.status, 0, check.stderr)
  const sizes = Object.fromEntries(Object.entries(books).map(([book, entries]) => [book, entries.length]))
  assert.deepEqual(sizes, { bagua: 8, ganzhi: 60, wuxing: 5, ziwei: 22, jianchu: 12, jieqi: 24, faqi: 13, qianwen: 48, shensha: 8, gua: 64, junzi: 64 })
  for (const [book, entries] of Object.entries(books)) {
    assert.equal(new Set(entries.map((entry) => entry.key)).size, entries.length, book)
    for (const entry of entries) {
      assert.ok(entry.key && entry.title && entry.summary && entry.body && entry.source, `${book} ${entry.key}`)
      assert.doesNotMatch(JSON.stringify(entry), /mock|占位|算師|算师/i, `${book} ${entry.key}`)
      if (entry.img) assert.ok(existsSync(new URL(`../public${entry.img}`, import.meta.url)), entry.img)
    }
  }
})

test('the sixty-four hexagrams carry what the pages read', () => {
  for (const gua of flat) {
    assert.equal(guaLines(gua).length, 6, gua.name)
    assert.ok(gua.guaci && gua.daxiang && gua.tuan, gua.name)
    assert.equal(gua.yaoci.length, 6, gua.name)
    assert.ok(gua.imagery && gua.wuxing && gua.palaceName && gua.img, gua.name)
    for (const related of [gua.cuo, gua.zong, gua.hu]) assert.ok(flat.some((other) => other.name === related.key), gua.name)
    assert.ok(books.junzi.some((entry) => entry.key === gua.name), gua.name)
  }
  const named = Object.fromEntries(flat.map((gua) => [gua.name, gua]))
  assert.deepEqual(guaLines(named.屯), [1, 0, 0, 0, 1, 0])
  assert.deepEqual(guaLines(named.未济), [0, 1, 0, 1, 0, 1])
  assert.equal(named.乾.cuo.key, '坤')
  assert.ok(firstClause(named.屯.guaci).endsWith('。'))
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
