import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { DATA_DIR } from '../src/data.mjs'

const registry = JSON.parse(readFileSync(join(DATA_DIR, 'sources.json'), 'utf8'))
const sourceIds = new Set(registry.sources.map((source) => source.id))

test('来源注册表字段、ID与URL合法', () => {
  assert.ok(registry.sources.length >= 10)
  assert.equal(sourceIds.size, registry.sources.length, 'sourceId 必须唯一')

  for (const source of registry.sources) {
    assert.match(source.id, /^[A-Z0-9-]+$/, `${source.id}: ID 格式`)
    assert.ok(['A', 'B', 'C', 'D'].includes(source.tier), `${source.id}: tier`)
    assert.ok(source.title && source.publisher && source.edition, `${source.id}: 书目信息`)
    assert.match(source.url, /^https:\/\//, `${source.id}: 只接受 HTTPS 来源`)
    assert.match(source.retrievedAt, /^\d{4}-\d{2}-\d{2}$/, `${source.id}: retrievedAt`)
    assert.ok(Array.isArray(source.supports) && source.supports.length, `${source.id}: supports`)
    assert.ok(Array.isArray(source.limitations) && source.limitations.length, `${source.id}: limitations`)
  }
})

test('覆盖矩阵只引用已登记来源并显式记录缺口', () => {
  for (const area of registry.coverage) {
    assert.ok(area.domain && area.status && area.gap)
    // **sourceIds 允许为空，但只对 overview-only 成立**。
    //
    // 这一条原本要求每个领域都至少有一个来源，而姓名/风水/三式/求签恰恰是
    // 「现有资料多为概览与二手整理，没有可核底本」（KB 16 §98）——
    // 空数组正是要表达的那个事实，不是漏填。硬凑一个来源上去才是坏的：
    // 紫微庙旺表那条已经吃过这个教训（照抄网上流传的表，盘面立刻完整好看，
    // 而缘主分不出那是典籍还是某个网页）。
    //
    // 代价是这几条必须把话说清楚：照什么在算（engineBasis）、还缺什么（gap）。
    if (area.sourceIds.length === 0) {
      assert.equal(area.status, 'overview-only',
        `${area.domain}: 没有来源却不是 overview-only——要么补来源，要么改状态`)
      assert.ok(area.engineBasis,
        `${area.domain}: 没有底本又已进引擎，至少要写明照什么在算`)
      assert.ok(area.gap.length >= 20, `${area.domain}: gap 太笼统`)
    }
    for (const id of area.sourceIds) assert.ok(sourceIds.has(id), `${area.domain}: 未登记 ${id}`)
  }
})

test('已进引擎的术都在覆盖矩阵里登记（与后端 CASTABLE 同一口径）', () => {
  // 后端那侧另有一份同样的守卫（backend/tests/test_kb_sources.py）。两处都写，
  // 是因为加一术要同时动引擎与后端，任何一边先落地都该被拦下来问一句「登记了吗」。
  const declared = new Set(registry.coverage.flatMap((c) => c.inEngine || []))
  for (const s of ['liuyao', 'meihua', 'cezi', 'bazi', 'ziwei',
                   'huangli', 'xingming', 'fengshui', 'qimen', 'liuren', 'qiufu']) {
    assert.ok(declared.has(s), `${s} 已在引擎里却没在 coverage 的 inEngine 中登记`)
  }
})

// 原始文本（_raw/）没有随公开仓库发布（见 NOTICE.md），不在时跳过；在时照常核对。
const artifacts = registry.sources.flatMap((source) => (source.artifacts || []).map((artifact) => ({ source, artifact })))
const rawPresent = artifacts.some(({ artifact }) => existsSync(join(DATA_DIR, artifact.path)))
test('原始文本资产哈希与注册表一致', { skip: !rawPresent && '原始文本未随仓库发布' }, () => {
  for (const source of registry.sources) {
    for (const artifact of source.artifacts || []) {
      const content = readFileSync(join(DATA_DIR, artifact.path))
      const actual = createHash('sha256').update(content).digest('hex')
      assert.equal(actual, artifact.sha256, `${source.id}: ${artifact.path}`)
    }
  }
})

test('每个确定性数据集都绑定来源注册表', () => {
  const datasets = [
    'bagua.json',
    'wuxing.json',
    'ganzhi.json',
    'bazi-rules.json',
    'ziwei.json',
    'liuyao.json',
    'hexagrams-full.json',
  ]
  for (const name of datasets) {
    const data = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8'))
    assert.ok(Array.isArray(data._meta.sourceIds) && data._meta.sourceIds.length, `${name}: sourceIds`)
    for (const id of data._meta.sourceIds) assert.ok(sourceIds.has(id), `${name}: 未登记 ${id}`)
  }
})

test('知识文档中的 source 引用全部可解析', () => {
  const docsDir = resolve(DATA_DIR, '..')
  for (const name of readdirSync(docsDir).filter((item) => item.endsWith('.md'))) {
    const text = readFileSync(join(docsDir, name), 'utf8')
    for (const match of text.matchAll(/\[source:([A-Z0-9-]+)\]/g)) {
      assert.ok(sourceIds.has(match[1]), `${name}: 未登记 ${match[1]}`)
    }
  }
})
