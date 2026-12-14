// 大六壬发用（九宗门）测试。
//
// 九门里从前只实现了七门：**八专**与**别责**两个分支根本不存在，
// 落到它们头上的课会一路掉进涉害或遥克——发用与三传全错，
// 而输出照旧标 certainty: fixed，从结果上看不出哪里不对。
// 底本是 docs/knowledge-base/data/liuren-tables.json 的 nineGates，
// 规则与课名都取自那里，这里逐条对着核。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { castLiuRen } from '../src/daliuren.mjs'
import { GAN, ZHI } from '../src/ganzhi.mjs'

const DATA = process.env.TRIGRAMS_DATA_DIR
  || resolve(dirname(fileURLToPath(import.meta.url)), '../../docs/knowledge-base/data')
const T = JSON.parse(readFileSync(resolve(DATA, 'liuren-tables.json'), 'utf8'))

// 月将午 + 占时巳 → offset 1，既非伏吟也非返吟，能干净地试其余七门
const 常时 = { hourZhi: '巳', yueJiang: '午' }
const ke = (dayGanzhi, opts = 常时) => castLiuRen({ dayGanzhi, ...opts })

test('八专日由结构定门，六十日里正好五日', () => {
  const 八专日 = []
  for (let i = 0; i < 60; i += 1) {
    const g = GAN[i % 10], z = ZHI[i % 12]
    if (T.jigong[g] === z) 八专日.push(g + z)
  }
  assert.deepEqual(八专日, ['丁未', '癸丑', '甲寅', '己未', '庚申'])
  // 从前这五日一个都判不出八专
  for (const d of 八专日) {
    assert.equal(ke(d).keTi.gate, '八专', `${d} 该是八专`)
  }
})

test('八专课名分阴阳日（底本 aka：帷薄不修/独足）', () => {
  assert.equal(ke('甲寅').keTi.name, '帷薄不修') // 甲=阳
  assert.equal(ke('庚申').keTi.name, '帷薄不修') // 庚=阳
  assert.equal(ke('丁未').keTi.name, '独足')     // 丁=阴
  assert.equal(ke('癸丑').keTi.name, '独足')     // 癸=阴
})

test('八专中末皆干上神——不能走通则', () => {
  // 四课已坍缩成两课，顺着上神递推等于在两课之间来回打转，传不出东西
  for (const d of ['丁未', '甲寅', '庚申']) {
    const r = ke(d)
    assert.equal(r.sanChuan.zhong, r.siKe[0].upper, `${d} 中传该是干上神`)
    assert.equal(r.sanChuan.mo, r.siKe[0].upper, `${d} 末传该是干上神`)
  }
})

test('八专有克时发用依贼克，课体仍是八专', () => {
  // 底本给八专写的中末规则注明「无克时」，正说明有克是另一条：
  // 门由结构定，发用照贼克走。把八专排在贼克之后判的话，
  // 有克的那几日会被判成涉害——门错了，三传也跟着错。
  const r = ke('甲寅')
  assert.equal(r.keTi.gate, '八专')
  const 克课 = r.siKe.filter((k) => k.relation === '贼' || k.relation === '克')
  if (克课.length) assert.equal(r.sanChuan.chu, 克课[0].upper)
})

test('别责：四课不全（仅三课）且无贼克', () => {
  const r = ke('戊午')
  assert.equal(r.keTi.gate, '别责')
  assert.equal(r.keTi.name, '无淫')
  const 重数 = new Set(r.siKe.map((k) => `${k.upper}/${k.lower}`)).size
  assert.equal(重数, 3, '别责的前提就是只得三课')
  assert.equal(r.siKe.filter((k) => k.relation === '贼' || k.relation === '克').length, 0)
  // 阳日中末皆干上
  assert.equal(r.sanChuan.zhong, r.siKe[0].upper)
  assert.equal(r.sanChuan.mo, r.siKe[0].upper)
})

test('四课齐全且无克才轮到遥克/昴星', () => {
  // 底本给遥克写明前提是「四课齐全」；坍缩或不全的课没资格走那条路
  for (const d of ['丁未', '癸丑', '甲寅', '己未', '庚申', '戊午']) {
    assert.ok(!['遥克', '昴星'].includes(ke(d).keTi.gate), `${d} 不该落到遥克/昴星`)
  }
})

test('返吟无克走井栏射：初取日支驿马，中支上末干上', () => {
  // 从前这里退回干上神，不合底本 order 9
  let hit = null
  for (let i = 0; i < 60 && !hit; i += 1) {
    const d = GAN[i % 10] + ZHI[i % 12]
    // offset 6：月将冲占时
    const r = castLiuRen({ dayGanzhi: d, hourZhi: '子', yueJiang: '午' })
    if (r.keTi.gate === '返吟' && r.keTi.name === '井栏射') hit = r
  }
  assert.ok(hit, '六十日里总该有无克的返吟课')
  assert.equal(hit.sanChuan.chu, T.yima[hit.input.dayGanzhi.slice(1)])
  assert.equal(hit.sanChuan.zhong, hit.siKe[2].upper)
  assert.equal(hit.sanChuan.mo, hit.siKe[0].upper)
})

test('普通日仍走原来的门，没被新分支抢走', () => {
  assert.equal(ke('甲子').keTi.gate, '贼克')
  assert.equal(ke('乙丑').keTi.name, '元首')
  assert.equal(ke('辛酉').keTi.gate, '涉害')
})

test('六十日全跑一遍：门必在九宗门之内，三传三支齐全', () => {
  const 九门 = new Set(T.nineGates.map((g) => g.name))
  for (let i = 0; i < 60; i += 1) {
    const d = GAN[i % 10] + ZHI[i % 12]
    for (const hourZhi of ['子', '巳', '酉']) {
      const r = castLiuRen({ dayGanzhi: d, hourZhi, yueJiang: '午' })
      assert.ok(九门.has(r.keTi.gate), `${d}/${hourZhi} 出了个九宗门之外的门：${r.keTi.gate}`)
      for (const p of ['chu', 'zhong', 'mo']) {
        assert.ok(ZHI.includes(r.sanChuan[p]), `${d}/${hourZhi} 的${p}传不是地支：${r.sanChuan[p]}`)
      }
    }
  }
})
