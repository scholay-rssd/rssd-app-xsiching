// 八字神煞测试。node --test。
//
// 神煞全是查表，每条都能对着 docs/knowledge-base/data/bazi-rules.json §shenSha
// 手工核答案——所以这里的期望值一律照 KB 原表写死，不从实现反推。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeBazi } from '../src/bazi.mjs'
import { computeShenSha, kongWangOf, SHENSHA_KEYS } from '../src/bazi-shensha.mjs'

// 真实盘：1992-03-15 07:20（东经 120）→ 壬申 癸卯 庚寅 庚辰，日主庚。
// 这张盘也是断语金标 reading_cases.json 用的那张，两处对得上才说明测的是同一件事。
const 盘庚寅 = () => computeBazi({ year: 1992, month: 3, day: 15, hour: 7, minute: 20, longitude: 120 })

const keysOf = (list) => list.map((x) => x.key)
const find = (list, key) => list.filter((x) => x.key === key)

test('图鉴键名三处一致：引擎 / codex-data / cultivation.SHENSHA_KEYS', () => {
  // 三处对不上，遇见途径就静默不点亮——错得毫无征兆，所以钉死。
  // backend/app/cultivation.py 的 SHENSHA_KEYS 与 frontend/public/codex-data/shensha.json
  // 都是这八个中文名。
  assert.deepEqual(SHENSHA_KEYS,
    ['天乙贵人', '桃花', '驿马', '华盖', '羊刃', '禄神', '文昌', '空亡'])
})

test('禄神：日干临官之位（KB byGan 庚→申）', () => {
  const chart = 盘庚寅()
  assert.equal(chart.dayMaster, '庚')
  const [lu] = find(chart.shenSha, '禄神')
  assert.ok(lu, '庚日主、年柱申，禄神该在年柱')
  assert.deepEqual(lu.positions.map((p) => p.pillar), ['年柱'])
  assert.equal(lu.positions[0].zhi, '申')
  assert.equal(lu.basis, '日干庚 → 申')
})

test('桃花/驿马/华盖：年支与日支各查一次，来路写在 basis 里', () => {
  const chart = 盘庚寅()   // 年支申、日支寅
  // KB byZhi：桃花 寅→卯；四柱里月柱是卯
  const [tao] = find(chart.shenSha, '桃花')
  assert.equal(tao.basis, '日支寅 → 卯')
  assert.deepEqual(tao.positions.map((p) => p.pillar), ['月柱'])

  // 驿马两条：年支申→寅（落日柱）、日支寅→申（落年柱）。
  // 年命驿马与日主驿马门派用法不同，分开报而不是合成一条。
  const ma = find(chart.shenSha, '驿马')
  assert.equal(ma.length, 2, '年支与日支得出不同目标支时该报两条')
  assert.deepEqual(new Set(ma.map((x) => x.basis)),
    new Set(['年支申 → 寅', '日支寅 → 申']))

  // KB byZhi：华盖 申→辰；时柱辰
  const [gai] = find(chart.shenSha, '华盖')
  assert.equal(gai.basis, '年支申 → 辰')
  assert.deepEqual(gai.positions.map((p) => p.pillar), ['时柱'])
})

test('没落到柱上就是没有——不硬凑', () => {
  const chart = 盘庚寅()
  // 庚的天乙贵人是丑未（KB byGan），这张盘四支是申卯寅辰，一个都不占
  assert.equal(find(chart.shenSha, '天乙贵人').length, 0)
  // 庚的羊刃在酉，也不在盘上
  assert.equal(find(chart.shenSha, '羊刃').length, 0)
  // 返回的只有命中的那几个，不返回八条各标 false
  assert.ok(keysOf(chart.shenSha).every((k) => SHENSHA_KEYS.includes(k)))
})

test('门派分歧照实标 disputed，不替用户拍板', () => {
  // 天乙贵人（庚辛取位）与羊刃（阴干有无）在 KB 里都带 _dispute。
  // 造一张命中天乙贵人的盘来验标注确实带出来了。
  const hit = computeShenSha({
    dayMaster: '甲',                      // 甲的天乙贵人 = 丑未
    pillars: [
      { name: '年柱', ganzhi: '乙丑', gan: '乙', zhi: '丑' },
      { name: '月柱', ganzhi: '戊寅', gan: '戊', zhi: '寅' },
      { name: '日柱', ganzhi: '甲子', gan: '甲', zhi: '子' },
      { name: '时柱', ganzhi: '丙寅', gan: '丙', zhi: '寅' },
    ],
  })
  const [gui] = find(hit, '天乙贵人')
  assert.ok(gui, '甲日主、年支丑 → 天乙贵人')
  assert.equal(gui.disputed, true)
  assert.match(gui.disputeNote, /庚辛|底本/)

  // 羊刃只有五阳干有；阴干在 KB byGan 里根本没有条目 → 不报，也不编
  const yin = computeShenSha({
    dayMaster: '乙',
    pillars: [
      { name: '年柱', ganzhi: '庚辰', gan: '庚', zhi: '辰' },
      { name: '月柱', ganzhi: '庚辰', gan: '庚', zhi: '辰' },
      { name: '日柱', ganzhi: '乙卯', gan: '乙', zhi: '卯' },
      { name: '时柱', ganzhi: '丙子', gan: '丙', zhi: '子' },
    ],
  })
  assert.equal(find(yin, '羊刃').length, 0, '阴干羊刃各派争议，KB 未入默认 → 不报')
})

test('空亡按日柱所在旬（KB byXun），查不到旬返回 null 而不是猜', () => {
  // 甲子旬（甲子…癸酉）空戌亥
  assert.deepEqual(kongWangOf('甲子'), { kongWang: ['戌', '亥'], xun: '甲子旬' })
  assert.deepEqual(kongWangOf('癸酉'), { kongWang: ['戌', '亥'], xun: '甲子旬' })
  // 甲戌旬（甲戌…癸未）空申酉
  assert.deepEqual(kongWangOf('甲戌'), { kongWang: ['申', '酉'], xun: '甲戌旬' })
  // 不是合法干支 → null，不返回一个编的
  assert.equal(kongWangOf('甲丑'), null)
  assert.equal(kongWangOf(undefined), null)

  const hit = computeShenSha({
    dayMaster: '甲',
    pillars: [
      { name: '年柱', ganzhi: '甲戌', gan: '甲', zhi: '戌' },   // 戌在空亡里
      { name: '月柱', ganzhi: '丙寅', gan: '丙', zhi: '寅' },
      { name: '日柱', ganzhi: '甲子', gan: '甲', zhi: '子' },   // 甲子旬 → 空戌亥
      { name: '时柱', ganzhi: '乙亥', gan: '乙', zhi: '亥' },   // 亥也在
    ],
  })
  const [kong] = find(hit, '空亡')
  assert.deepEqual(kong.positions.map((p) => p.pillar), ['年柱', '时柱'])
  assert.match(kong.basis, /甲子旬/)
})

test('盘不是排盘产物就返回空数组，不硬算', () => {
  assert.deepEqual(computeShenSha(null), [])
  assert.deepEqual(computeShenSha({}), [])
  assert.deepEqual(computeShenSha({ pillars: [], dayMaster: '甲' }), [])
  assert.deepEqual(computeShenSha({ pillars: [{ zhi: '子' }], dayMaster: '甲' }), [])
})
