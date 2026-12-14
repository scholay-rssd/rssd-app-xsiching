// 跨层 key 口径的门禁。
//
// 这个仓库有好几处「同一份名单在三四个地方各存一份」，而它们分属不同的层
// （kb-data 事实源 / agent 引擎 / 前端图鉴资产 / backend 的 DexEntry 键），
// 谁也不 import 谁——靠人记着同步。实测已经吃过一次亏：建除宜忌三处存了三份，
// 引擎与图鉴一致、但都比 huangli.json 少条目，缘主在黄历页与图鉴页看到的对不上。
//
// 六十四卦名眼下是一致的，属于「还没漂但没人拦着」。这里把它们钉死。
//
// 为什么放在 agent 的测试里而不是 backend：这些名单的权威源是 kb-data，
// 而 agent 是唯一直接读 kb-data 的进程；backend 侧的 DexEntry 键另有
// backend/tests/test_dex_v2.py 的跨层断言盯着。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DATA_DIR } from '../src/data.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const PUBLIC = join(ROOT, 'frontend/public')
const readJSON = (p) => JSON.parse(readFileSync(p, 'utf8'))

/** 去掉「卦」字后缀，各份数据的写法不完全统一（有的作「乾」有的作「乾卦」）。 */
const bare = (s) => String(s || '').replace(/卦$/, '').trim()

test('六十四卦名：kb-data 与前端两套图鉴资产完全一致', () => {
  const authoritative = readJSON(join(DATA_DIR, 'hexagrams-full.json')).hexagrams.map((h) => bare(h.name))
  assert.equal(authoritative.length, 64, 'hexagrams-full.json 应有 64 卦')
  assert.equal(new Set(authoritative).size, 64, '卦名不能重复')

  for (const file of ['codex-data/gua.json', 'codex-data/junzi.json']) {
    const path = join(PUBLIC, file)
    if (!existsSync(path)) continue          // 前端产物不在时跳过（agent 镜像里没有 frontend/）
    const rows = readJSON(path)
    const list = Array.isArray(rows) ? rows : (rows.entries || rows.list || [])
    const names = list.map((r) => bare(r.key || r.name || r.title))
    assert.equal(names.length, 64, `${file} 应有 64 条`)
    assert.deepEqual(
      new Set(names), new Set(authoritative),
      `${file} 的卦名与 docs/knowledge-base/data/hexagrams-full.json 对不上。` +
      '六十四卦名在仓库里有多份副本且互不 import，改一份就要改全部——' +
      '权威源是 hexagrams-full.json。',
    )
  }
})

test('六十四卦名不再有第三、第四份副本', () => {
  // frontend/public/hexagrams.json 与 docs/_archive/64-hexagrams-早期稿.json
  // 已删除：前者前端运行时零消费方（六十四卦录改由 gua-codex 提供），
  // 后者与前者逐字节相同且全仓零引用。取字脚本 tools/fonts/collect-chars.mjs
  // 已改读 hexagrams-full.json（实测取到的字集完全相同，字体分片无回归）。
  for (const dead of [
    join(PUBLIC, 'hexagrams.json'),
    join(ROOT, 'docs/_archive/64-hexagrams-早期稿.json'),
    // 甲乙两套手工副本：字段全部可从 hexagrams-full.json 推出，且抄错过
    // （泰、姤两卦的大象辞主语「后」被写成「後」）。现由生成器产出到 codex-data。
    join(PUBLIC, 'gua-codex.json'),
    join(PUBLIC, 'junzi-codex.json'),
  ]) {
    assert.equal(existsSync(dead), false,
      `${dead} 又回来了。六十四卦名只该有一份权威源（hexagrams-full.json）` +
      '加两套图鉴展示资产；再多一份就没人记得同步哪几份。')
  }
})

test('神煞 key：引擎内嵌名单与图鉴资产一致', () => {
  // 三处对齐：bazi-shensha.mjs 的 SHENSHA_KEYS、codex-data/shensha.json、
  // backend/app/cultivation.py 的 DexEntry 键。第三处由 backend/tests/test_dex_v2.py 盯，
  // 这里盯前两处——它们都在 agent 够得着的范围内。
  const path = join(PUBLIC, 'codex-data/shensha.json')
  if (!existsSync(path)) return   // 前端产物不在时跳过

  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/bazi-shensha.mjs'), 'utf8')
  const m = /SHENSHA_KEYS\s*=\s*(?:Object\.freeze\()?\[([^\]]*)\]/.exec(src)
  assert.ok(m, '在 bazi-shensha.mjs 里找不到 SHENSHA_KEYS —— 这条门禁的正则要跟着改')
  const engineKeys = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])

  const codexKeys = readJSON(path).entries.map((e) => e.key)
  assert.deepEqual(
    new Set(engineKeys), new Set(codexKeys),
    '引擎的 SHENSHA_KEYS 与 codex-data/shensha.json 的 key 对不上。' +
    '图鉴点亮靠 key 相等，对不上就是「排出了神煞但图鉴不亮」，且不报错。',
  )
})
