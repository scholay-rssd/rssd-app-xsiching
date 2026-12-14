// 水合：库里的内容能不能真的送进**已经绑定完毕**的引擎。
//
// 这一组测的不是「hydrate 返回几」，而是那个计数器骗不了人的部分：
// 引擎排出来的盘变没变。曾经有过一版 hydrate 只换顶层键，
// /health 老老实实报 kbHydrated=16，梅花却仍按镜像里的旧八卦取象排盘——
// 计数对、盘是错的、两边都不报错。所以这里一律以**引擎输出**为准。
//
// hydrate 按设计就是改进程级共享状态（它要够到引擎在顶层绑好的那些常量），
// 所以本文件每个用例跑完都必须把数据还原——留下半份改过的八卦表，
// 会让同进程里后面那些用例莫名其妙地挂。
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { derived, hydrate, hydratedCount, initEngines, loadBagua, loadBaziRules, loadGanzhi, loadHuangli, loadLiuyao } from '../src/data.mjs'
import { castByNumbers } from '../src/meihua.mjs'

// 引擎在模块顶层就绑好了，import 那一刻就跑完——下面这些捕获刻意模仿它们的绑法。
const BAGUA = loadBagua().bagua                      // 同 meihua.mjs:7，捕的是**里面那层**
const WUHU = loadBaziRules().wuhuDun.byYearGan       // 同 ziwei.mjs:10，捕到第三层

// 未经改动的原样，在任何用例动手之前留一份。
const PRISTINE = {
  'bagua.json': structuredClone(loadBagua()),
  'bazi-rules.json': structuredClone(loadBaziRules()),
  'liuyao.json': structuredClone(loadLiuyao()),
  'huangli.json': structuredClone(loadHuangli()),
  'ganzhi.json': structuredClone(loadGanzhi()),
}
afterEach(() => initEngines(structuredClone(PRISTINE)))

test('水合改的是引擎手里那份，不是另起一份', () => {
  assert.equal(castByNumbers(1, 1).ben.upper.nature, '天')

  const next = structuredClone(PRISTINE['bagua.json'])
  next.bagua.find((t) => t.name === '乾').nature = '天·改自库'
  hydrate({ 'bagua.json': next })

  // 三处必须同时变：缓存、顶层捕获的内层引用、以及真正排出来的盘。
  // 只看前两个会漏掉「引擎绑的是更深一层」这类错。
  assert.equal(loadBagua().bagua.find((t) => t.name === '乾').nature, '天·改自库')
  assert.equal(BAGUA.find((t) => t.name === '乾').nature, '天·改自库')
  assert.equal(castByNumbers(1, 1).ben.upper.nature, '天·改自库')
})

test('深到第三层的绑定也跟着变', () => {
  const next = structuredClone(PRISTINE['bazi-rules.json'])
  next.wuhuDun.byYearGan['甲'] = '__probe__'
  hydrate({ 'bazi-rules.json': next })
  assert.equal(WUHU['甲'], '__probe__')
})

test('数组缩短时不留旧尾巴', () => {
  // 就地合并最容易漏的一步：新数据比旧的短，length 没截就会留下上一版的残留项。
  // 对术数表来说，残留一条等于凭空多出一个根本不存在的神煞/星曜。
  const next = structuredClone(PRISTINE['bagua.json'])
  next.bagua = next.bagua.slice(0, 3)
  hydrate({ 'bagua.json': next })
  assert.equal(BAGUA.length, 3)
  assert.equal(BAGUA[0].name, PRISTINE['bagua.json'].bagua[0].name)
})

test('删掉的键不会留在旧对象上', () => {
  const next = structuredClone(PRISTINE['bagua.json'])
  delete next.bagua[0].family
  hydrate({ 'bagua.json': next })
  assert.equal('family' in BAGUA[0], false)
})

test('水合失败时不谎报份数', () => {
  assert.equal(hydrate(null), 0)
  assert.equal(hydrate({}), 0)
  // **装不上时不动已有状态。** 这里从前断言的是 hydratedCount()===0，
  // 也就是把一个 bug 钉成了正确口径：一次空水合会把健康进程的 kbHydrated 清零，
  // /health 随即误报「事实源没就位」，而手里那份数据其实好好的。
  assert.ok(hydratedCount() > 0, '空水合不该把已有的份数清掉')
})

test('还原之后八卦表和排盘都回到原样', () => {
  // afterEach 的还原本身也要有人测——它要是不灵，挂的是别的文件，最难查。
  hydrate(structuredClone(PRISTINE))
  assert.equal(BAGUA.length, PRISTINE['bagua.json'].bagua.length)
  assert.equal(castByNumbers(1, 1).ben.upper.nature, '天')
})


// ── 派生快照：那条「先 import、后水合」会静默出错的路 ────────────────────
//
// 上面那些用例证明的是 mergeInPlace 够得着**活引用**。够不着的是**派生快照**：
// `new Map(xs.map(...))` 是一次复制，尤其 meihua 的 hexIndex 存的是 {name,id}
// **新对象**，改源数据它纹丝不动。
//
// 这正是 boot.ts 那条「先水合、再 import」纪律要躲的东西，而那条纪律是
// 看不见却承重的：谁在启动路径上多写一个 import，就静默复活半新半旧的盘——
// 卦名按新表、卦象按旧表，同一张盘内部打架，两边都不报错。
//
// initEngines() 推 epoch、derived() 按 epoch 失效之后，顺序不再承重。
// 下面这条就是把那个失败场景照原样跑一遍：引擎**已经**绑完（本文件顶部
// 那两个 import 早就跑过了），此时才换数据，看派生快照跟不跟。
test('梅花的两个 Map 跟着换版走——必须动键集才测得出来', () => {
  // **这条用例原来是假的。** 它改的是卦名（`t.name`），而 byXiantian/byBin3 存的是
  // bagua.json 里那批 trigram 的**原对象引用**——改字段是就地改写，Map 复制照样够得着。
  // 于是把 derived() 整个退回「只建一次」，它照样绿。它真正钉住的是 mergeInPlace，
  // 而那已经被本文件前面那条逐字覆盖过了。
  //
  // 要测出「复制 vs 活引用」的差别，必须动**键集**：Map 的键是取值那一刻算出来的，
  // 冻住的那份就还按旧键索引。
  assert.equal(castByNumbers(1, 1).ben.upper.name, '乾')

  const bagua = structuredClone(PRISTINE['bagua.json'])
  // 乾的先天数 1 → 9：冻住的 byXiantian 仍以 1 索引到乾，重建的那份则索引不到。
  bagua.bagua.find((t) => t.name === '乾').xiantianNum = 9
  assert.equal(initEngines({ 'bagua.json': bagua }), 1)

  // m8(1)=1。冻住的那份仍以 1 索引到乾、照常排盘；跟上了则查不到先天数 1，
  // 引擎在 meihua.mjs 的入参校验处明说「卦数须 1..8」——一声不吭地排错盘 vs 当场报错，
  // 正是这次重构要换掉的那个失败方式。
  assert.throws(() => castByNumbers(1, 1), /卦数须 1\.\.8/)
})

test('hexIndex 存的是新对象——改卦名必须真的跟着变，这是那张自相矛盾盘的来处', () => {
  const before = castByNumbers(1, 1)
  assert.equal(typeof before.ben.name, 'string')

  const liuyao = structuredClone(loadLiuyao())
  const target = liuyao.hexagrams.find((h) => h.binary === '111111')
  target.name = '乾为天·改'
  assert.equal(initEngines({ 'liuyao.json': liuyao }), 1)

  // 旧写法：HEX 在 import 那一刻就把 {name,id} 复制成新对象，
  // 这里会拿到改名前的那个，而卦象却按新表——同一张盘内部打架。
  assert.equal(castByNumbers(1, 1).ben.name, '乾为天·改')
})

test('装不上就不推版本——直接观测重建次数，而不是拿别的断言凑', () => {
  // 这条原来是假的：三条断言里两条与前面那条 hydrate 用例逐字重复
  //（initEngines 本来就是 hydrate 的委托），第三条只是 typeof 冒烟，
  // 没有一条摸得到 epoch。删掉 data.mjs 里的 `if (n > 0) _epoch += 1` 守卫，它照样绿。
  // 现在直接数 build() 跑了几次。
  let builds = 0
  const probe = derived(() => { builds += 1; return {} })

  probe()
  assert.equal(builds, 1, '首次取值应当建一次')
  probe()
  assert.equal(builds, 1, '没换版就不该重建')

  assert.equal(initEngines(null), 0)
  assert.equal(initEngines({}), 0)
  probe()
  assert.equal(builds, 1, '装不上就不推版本，快照不该被无谓重建')

  assert.equal(initEngines({ 'bagua.json': structuredClone(PRISTINE['bagua.json']) }), 1)
  probe()
  assert.equal(builds, 2, '真装上了就必须重建')
})

test('节日表跟着换版走——names() 造的是新字符串，就地改写够不着它', async () => {
  // 三处懒缓存里，**只有这一处是真会过期的**，值得说清楚：
  //   · qiufu 的 _qian 直接持有 loadAsset 返回的那个对象，与缓存同一个引用，
  //     mergeInPlace 就地改写照样够得着——它从来没坏过，改成 derived() 只为一致；
  //   · huangli 的 _stars 是 name→row 的映射，row 仍是原对象引用，
  //     所以改 yi/ji 这类字段够得着；只有增删/改名（键集变了）才会过期；
  //   · wannianli 的 _fest 是 names() 现造的 {日期: 字符串} —— **全新对象、
  //     值是原始类型**，就地改写一寸都够不着。冻住就永远是旧节日名。
  const { huangliMonth } = await import('../src/wannianli.mjs')

  // 先取一次，把懒缓存建起来——模拟「首次取值发生在换版之前」。
  const before = huangliMonth({ year: 2026, month: 10 })
  const nationalDay = before.days.find((d) => d.day === 1)
  assert.equal(nationalDay.festival, '国庆节')

  const huangli = structuredClone(PRISTINE['huangli.json'])
  huangli.festival.solar['10-1'] = { short: '国庆节·改', name: '中华人民共和国国庆节' }
  assert.equal(initEngines({ 'huangli.json': huangli }), 1)

  const after = await import('../src/wannianli.mjs')
    .then((m) => m.huangliMonth({ year: 2026, month: 10 }))
  assert.equal(after.days.find((d) => d.day === 1).festival, '国庆节·改')
})


test('六爻断法的四处快照也跟着换版走——它们曾整个躲过 grep 审计', async () => {
  // 这四处（liuyao-duanfa.mjs 的 zhiInfo / palaceHead / sanheTable / muTable）
  // 在首轮改造里被漏掉了，原因值得单独记一笔：该文件第 170 行曾有一个**裸 NUL 字节**，
  // `file` 判它为 data，于是 grep / rg / lint / CI 扫描全部**静默跳过整份文件**——
  // 不是报错，是当它不存在。13 术里唯一一个 grep 看不见的引擎文件，
  // 恰好就是唯一一个还留着未改快照的。审计工具的盲区和 bug 的位置完全重合。
  //
  // muTable 是四处里最硬的一个：键值全是字符串，100% 复制，就地改写一寸都够不着。
  const { muOf } = await import('../src/liuyao-duanfa.mjs')

  // 先取一次，把快照建起来——模拟「首次取值发生在换版之前」。
  assert.equal(muOf('水'), '辰')

  const ganzhi = structuredClone(PRISTINE['ganzhi.json'])
  const shuiJu = ganzhi.sanhe.find((g) => g.hua === '水')
  shuiJu.members[shuiJu.roles.indexOf('墓库')] = '子'   // 水墓改成子（真实口径是辰）
  assert.equal(initEngines({ 'ganzhi.json': ganzhi }), 1)

  // 冻住的话这里还是 '辰'。
  assert.equal(muOf('水'), '子')
})


// ── 剩下几处 derived() 的逐点覆盖 ──────────────────────────────────────
//
// 一次变异测试（把 derived() 整体退回「只建一次」）暴露出：8 处快照里当时只有 3 处
// 有会红的测试。补齐的关键在于**必须动键集**——Map/对象的键是取值那一刻算出来的，
// 冻住的那份就还按旧键索引；而改字段值是就地改写，活引用和复制都跟得上，测不出差别。

test('六爻 byBinary 跟着换版走（改卦的 binary = 动键集）', async () => {
  const { buildChart, castLines } = await import('../src/liuyao.mjs')
  const opts = { year: 2026, month: 8, day: 26, hour: 10 }
  const allYang = Array.from({ length: 6 }, (_, i) => ({ index: i + 1, value: 1, moving: false }))
  assert.equal(buildChart(allYang, opts).primary.name, '乾')

  const liuyao = structuredClone(PRISTINE['liuyao.json'])
  liuyao.hexagrams.find((h) => h.binary === '111111').binary = '111110'
  assert.equal(initEngines({ 'liuyao.json': liuyao }), 1)

  // 冻住的话 '111111' 仍索引得到乾为天；跟上了就查无此卦。
  assert.throws(() => buildChart(allYang, opts), /未知卦/)
  void castLines
})

test('黄历 stars 跟着换版走（改建除星名 = 动键集）', async () => {
  const { huangliDay } = await import('../src/huangli.mjs')
  const day = { year: 2026, month: 8, day: 26 }
  const star = huangliDay(day).jianChu
  assert.ok(star)

  const huangli = structuredClone(PRISTINE['huangli.json'])
  huangli.jianchu.stars.find((x) => x.name === star).name = star + '·改名'
  assert.equal(initEngines({ 'huangli.json': huangli }), 1)

  // 冻住的话旧名还查得到；跟上了就查不到——引擎明说「建除表里没有」。
  assert.throws(() => huangliDay(day), /建除表里没有/)
})

test('六爻断法 palaceHead 跟着换版走（改宫名 = 动键集）', async () => {
  const { findFushen } = await import('../src/liuyao-duanfa.mjs')
  const { buildChart } = await import('../src/liuyao.mjs')
  const opts = { year: 2026, month: 8, day: 26, hour: 10 }
  const lines = Array.from({ length: 6 }, (_, i) => ({ index: i + 1, value: i % 2, moving: false }))
  const chart = buildChart(lines, opts)
  const palace = chart.primary.palace
  assert.ok(palace)
  // 先取一次，把 palaceHead 建起来。
  assert.ok(findFushen(chart, '妻财'), '基线：本宫首卦取得到')

  const liuyao = structuredClone(PRISTINE['liuyao.json'])
  for (const h of liuyao.hexagrams) if (h.palace === palace) h.palace = palace + '·改名'
  assert.equal(initEngines({ 'liuyao.json': liuyao }), 1)

  // 冻住的话旧宫名仍索引得到宫首卦；跟上了则新表里该宫改了名，按旧盘的 palace 取不到。
  assert.equal(findFushen(chart, '妻财'), null)
})

test('紫微断法 zhiInfo 跟着换版走（改地支名 = 动键集）', async () => {
  const { sanfangSizheng } = await import('../src/ziwei-duanfa.mjs')
  assert.ok(sanfangSizheng('子'), '基线：地支查得到')

  const ganzhi = structuredClone(PRISTINE['ganzhi.json'])
  ganzhi.dizhi.find((z) => z.name === '子').name = '子·改名'
  assert.equal(initEngines({ 'ganzhi.json': ganzhi }), 1)

  // 冻住的话 '子' 这个键还在；跟上了则新表里它叫别的名字，按 '子' 索引落空。
  assert.equal(sanfangSizheng('子'), null)
})
