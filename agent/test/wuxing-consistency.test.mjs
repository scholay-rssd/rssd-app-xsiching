// 五行生克表的防漂移门禁。
//
// 现状：`SHENG` / `KE` 这两张表在四个引擎里各写了一份
// （meihua.mjs、liuyao-duanfa.mjs、bazi-duanfa.mjs、daliuren.mjs），
// 而 `docs/knowledge-base/data/wuxing.json` 里还有一份权威的 relationMatrix。
//
// **四份现在是一致的**，所以这不是一个已经在错的 bug，是一颗定时炸弹：
// 五行生克是全部术数最底层的那张表，任何一份被改动（哪怕只是有人「顺手修个笔误」），
// 表现都是某一门术的断语悄悄变了，而其余三门不变——没有报错，没有测试红，
// 只有断语对不上，而且要复盘很久才会怀疑到这张表头上。
//
// 收敛成单一事实源是对的做法，但那是一次要动四个引擎的重构，
// 在没有断语金标覆盖的前提下风险比收益大。所以先把「不许漂」钉死：
// 谁改了任何一份而没同步其余，这条测试立刻红。等金标铺开了再做真正的收敛。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DATA_DIR } from '../src/data.mjs'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src')
const wuxing = JSON.parse(readFileSync(join(DATA_DIR, 'wuxing.json'), 'utf8'))

/** 从 relationMatrix 反推出权威的 SHENG / KE：A 对 B 标「我生」即 SHENG[A] = B。 */
function canonical() {
  const sheng = {}, ke = {}
  for (const [a, row] of Object.entries(wuxing.relationMatrix)) {
    for (const [b, rel] of Object.entries(row)) {
      if (rel === '我生') sheng[a] = b
      if (rel === '我克') ke[a] = b
    }
  }
  return { sheng, ke }
}

/** 把源码里 `const SHENG = { 木: '火', ... }` 那种字面量解析出来。 */
function parseTable(text, name) {
  const m = new RegExp(`const\\s+${name}\\s*=\\s*\\{([^}]*)\\}`).exec(text)
  if (!m) return null
  const out = {}
  for (const pair of m[1].split(',')) {
    const kv = /\s*([一-龥]+)\s*:\s*'([一-龥]+)'/.exec(pair)
    if (kv) out[kv[1]] = kv[2]
  }
  return Object.keys(out).length ? out : null
}

test('relationMatrix 自身自洽：五行各有且仅有一个我生、一个我克', () => {
  const { sheng, ke } = canonical()
  assert.deepEqual(Object.keys(sheng).sort(), [...wuxing.order].sort(), '每一行都要有「我生」')
  assert.deepEqual(Object.keys(ke).sort(), [...wuxing.order].sort(), '每一行都要有「我克」')
  // 生是一个五元环、克也是一个五元环——各自必须是置换（无重复目标）
  assert.equal(new Set(Object.values(sheng)).size, 5, '生：不能有两行指向同一个')
  assert.equal(new Set(Object.values(ke)).size, 5, '克：不能有两行指向同一个')
  // 隔一位相克：木克土，而木生火、火生土 —— 即 KE[a] === SHENG[SHENG[a]]
  for (const a of wuxing.order) {
    assert.equal(ke[a], sheng[sheng[a]], `${a}：克的应当是「我生者所生」（隔一位相克）`)
  }
})

test('四个引擎里的 SHENG / KE 副本都与 wuxing.json 一致', () => {
  const { sheng, ke } = canonical()
  const copies = []
  for (const name of readdirSync(SRC).filter((f) => f.endsWith('.mjs'))) {
    const text = readFileSync(join(SRC, name), 'utf8')
    for (const [table, want] of [['SHENG', sheng], ['KE', ke]]) {
      const got = parseTable(text, table)
      if (!got) continue
      copies.push(`${name}:${table}`)
      assert.deepEqual(got, want, [
        `${name} 里的 ${table} 与 docs/knowledge-base/data/wuxing.json 的 relationMatrix 不一致。`,
        '五行生克是全部术数最底层的那张表，改一份不改其余，',
        '表现是某一门术的断语悄悄变了而别的不变——不报错、不红、极难复盘。',
        '要改就四处一起改，并同步 wuxing.json（它才是权威）。',
      ].join('\n'))
    }
  }
  // 至少要真的找到几份，否则正则失效了这条测试会空转通过
  assert.ok(copies.length >= 4, `应当至少解析到 4 份副本，实际 ${copies.length}：${copies.join(', ')}`)
})
