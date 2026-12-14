// 术数事实源。
//
// **唯一来源是数据库**（backend 的 kb_assets 表）。agent 仍然不碰 Postgres：
// 它开机向 backend 拉一次（GET /api/internal/kb-assets），把内容水合进下面这个缓存，
// **然后才** import 排盘引擎。镜像里不带任何 JSON，也没有 readFileSync 兜底。
//
// 为什么不留兜底：术数表用错一版是**静默**的——盘照排、每张都错、界面一切正常。
// 留一份镜像内的副本，就是留一个「backend 连不上时悄悄换一套口径接着算」的入口。
// 宁可 fail-closed：拉不到就不装载业务面，让它响。
//
// **水合仍然要发生在引擎被 import 之前**，boot.ts 就是这么排的：
//   拉取（带重试）→ initEngines() → 再动态 import 业务面（业务面才连着 19 个引擎）。
//
// 顺序反了会怎样，2026-08 之后变了：
//   · 生产语义（不设 TRIGRAMS_DATA_DIR）下**当场抛**——11 处引擎在模块顶层直接
//     loadAsset，取不到就走下面 loadAsset 的 throw。fail-loud，不是静默错盘。
//   · 派生快照（new Map / Object.fromEntries 那些复制）曾经会**静默**停在旧数据上，
//     排出卦名按新表、卦象按旧表的盘。那一类已由 derived() 消掉：懒建 + 按 epoch 失效。
//
// 换句话说：derived() 解决的是「二次水合后快照过期」，不是「可以不管顺序了」。
// 真要让顺序不承重，得把那 11 处顶层 loadAsset 也改成懒读——那是另一件事。
//
// 测试是唯一的例外：bun test 不连库，靠 TRIGRAMS_DATA_DIR 显式指向仓库里的
// docs/knowledge-base/data 当夹具（见 loadAsset）。生产不设这个变量，于是没有那条路。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
// **只在显式设了 TRIGRAMS_DATA_DIR 时才有值**，这是测试夹具的开关。
// 不给默认值是关键：给了默认值，生产上一旦拉取失败就会静悄悄地去读某个路径，
// 读到了就按那份排盘——那正是要消灭的静默兜底。
export const DATA_DIR = process.env.TRIGRAMS_DATA_DIR || ''

// 唯一的一份缓存：文件名 → 内容。水合与懒读都往这里放，
// 于是「这份数据从哪来」只有一个答案，不会出现两条读路径各拿一份。
const _cache = new Map()
let _hydrated = 0
// 事实源的版本号。每次 initEngines() 成功就 +1，派生快照据此判断自己是否过期。
// 从 0 起：任何在 init 之前建好的快照记的是 -1，一定对不上，一定会重建。
let _epoch = 0

/** 把一份新内容**就地**合进已有对象，保持所有层级的对象/数组引用不变。
 *
 * 为什么必须逐层递归，而不是把顶层的键换掉就算：引擎绑的不一定是整份资产，
 * 也可能是**里面某一层**——
 *   meihua.mjs: `const BAGUA = loadBagua().bagua`
 *   ziwei.mjs:  `const WUHU = loadBaziRules().wuhuDun.byYearGan`
 * 只改顶层的话，`.bagua` 会被换成一个新数组，而 BAGUA 仍指着旧的那个，
 * 于是这一份「水合成功」了，梅花却还在按镜像里的旧八卦取象排盘——
 * 计数器显示 16/16，盘是错的，两边都不报错。（这个 bug 真实发生过，
 * 是靠「改库里一条，看引擎输出变不变」这个活证据抓出来的，单测没抓住。）
 *
 * 递归下去之后，任意深度的捕获都安全，也不必再去审计每个引擎捕到了第几层。
 */
function mergeInPlace(target, source) {
  if (Array.isArray(target) && Array.isArray(source)) {
    // 逐位就地合并，好让 `arr[0]` 这种元素级捕获也跟着变；多退少补。
    for (let i = 0; i < source.length; i += 1) {
      const tv = target[i], sv = source[i]
      if (tv && sv && typeof tv === 'object' && typeof sv === 'object'
          && Array.isArray(tv) === Array.isArray(sv)) mergeInPlace(tv, sv)
      else target[i] = sv
    }
    target.length = source.length
    return target
  }
  for (const k of Object.keys(target)) if (!(k in source)) delete target[k]
  for (const [k, sv] of Object.entries(source)) {
    const tv = target[k]
    if (tv && sv && typeof tv === 'object' && typeof sv === 'object'
        && Array.isArray(tv) === Array.isArray(sv)) mergeInPlace(tv, sv)
    else target[k] = sv
  }
  return target
}

/** 把 backend 推来的内容水合进缓存。返回真正装进去的份数。
 *
 * **就地改写已有对象，不替换引用**（见 mergeInPlace）。正常时序下（水合在
 * import 之前）本可以直接换引用；坚持就地改写是为了让**测试**里那种
 * 「已经绑好了再水合」也成立——测试正是靠它验证引擎手里那份确实换了。
 *
 * 但就地改写救不回派生快照（new Map / Object.fromEntries 的复制），
 * 所以它不是「装载后再换数据」的许可证。真正的保证仍然是顺序：先水合，再 import。
 *
 * 安全性：这些对象被引擎只读使用，JS 单线程且本函数内无 await，
 * 改写期间不会有别的代码看到半新半旧的状态。
 */
export function hydrate(assets) {
  if (!assets || typeof assets !== 'object') return 0
  let n = 0
  for (const [name, content] of Object.entries(assets)) {
    if (!content || typeof content !== 'object') continue
    const existing = _cache.get(name)
    if (existing && typeof existing === 'object'
        && Array.isArray(existing) === Array.isArray(content)) {
      mergeInPlace(existing, content)
    } else {
      // **换引用，不是就地改写。** 只有「缓存里没有这一份」或「顶层形状翻转
      // （Array ↔ 非 Array）」才会走到这里。后者是真陷阱：引擎在模块顶层捕的是
      // 旧那个根（`const LY = loadLiuyao()`），换引用之后它就脱钩了——
      // derived() 会按新 epoch 重建，但它从一个已经脱钩的根重建，
      // 于是 epoch 说换版了、数据却还是旧的。当前 16 份资产不会翻转顶层类型，
      // 但没有任何形状校验守着，所以至少让它响一声。
      if (existing !== undefined) {
        console.warn(JSON.stringify({
          level: 'WARN', msg: 'kb_asset_shape_flipped', name,
          hint: '顶层类型变了（数组↔对象），已换引用；模块顶层捕获的旧引用会脱钩',
        }))
      }
      _cache.set(name, content)
    }
    n += 1
  }
  // **装不上就别动已有状态。** 从前这里是无条件 `_hydrated = n`，于是一次
  // initEngines({}) 会把一个健康进程的 kbHydrated 从 16 清成 0，/health 随即误报
  // 「事实源没就位」——而进程手里那份数据其实好好的。与紧邻的 epoch 守卫一个口径。
  if (n > 0) _hydrated = n
  // **epoch 在这里推，不在 initEngines 里推。**
  // 放在 initEngines 里的话，任何直接调 hydrate() 的地方（测试就有好几处）
  // 都会绕过失效、留下过期的派生快照——而那正是这次要消灭的那类静默错误，
  // 不该靠「记得调对函数」来避免。
  if (n > 0) _epoch += 1
  return n
}

/**
 * **19 个排盘引擎的显式初始化入口。**
 *
 * 从前这里没有入口，只有一条纪律：「先水合，再 import 引擎」。那条纪律是对的，
 * 但它把一个技术债固化成了**看不见却承重**的启动顺序——引擎在模块顶层就把表绑死，
 * 任何人在启动路径上多写一个 `import './liuyao.mjs'`，就会静默复活半新半旧的盘：
 * 卦名按新表、卦象按旧表，同一张盘内部打架，而两边都不报错。
 *
 * `derived()` 消掉了其中**静默**的那一半：
 *   · **活引用**（`const R = loadBaziRules()`、`const BAGUA = loadBagua().bagua`）
 *     由 mergeInPlace 就地改写救回来——它递归到任意深度，捕到第几层都安全；
 *   · **派生快照**（`new Map(...)` / `Object.fromEntries(...)` 那些复制）
 *     救不回来，所以改成 `derived()`：懒建 + 按 epoch 失效。
 *
 * **但顺序仍然承重。** derived() 推迟的只是索引构建，不是资产加载：11 处引擎仍在
 * 模块顶层直接 loadAsset，生产语义下先 import 会当场抛（见文件头）。
 * 变的是后果——从「静默排出半新半旧的盘」变成「当场 fail-loud」。
 * derived() 真正解决的是**二次水合后快照过期**：周期补拉、或进程内重新 init 时，
 * 快照会跟着换版，而不是停在首次取值那一刻。
 *
 * 返回真正装进去的份数；0 表示这次没装上，调用方据此决定要不要重试。
 */
export function initEngines(assets) {
  return hydrate(assets)
}

// initEngines 与 hydrate 是**同一个东西的两个名字**，不是两条路。
//
// 从前 epoch 推进写在 initEngines 里，于是「必须走 initEngines」成了一条纪律——
// 而任何直接调 hydrate() 的地方（测试里就有好几处）都会绕过快照失效，
// 那正是本轮想消灭的「靠纪律而非机制」。现在 epoch 推进在 hydrate 内部，
// 两个入口在语义上完全等价，调错一个也不会出事。
//
// 保留两个名字只为可读性：initEngines 在启动路径上读起来是「初始化引擎」，
// hydrate 在数据路径上读起来是「把内容合进缓存」。

/**
 * 派生快照：**懒建 + 事实源换版即失效**。
 *
 * 这是「装载后再水合会得到半新半旧的盘」那个问题的根。mergeInPlace 能就地改写
 * 活引用，但 `new Map(xs.map(...))` 是一次复制——尤其 meihua 的 HEX 存的是
 * `{name, id}` **新对象**，改源数据它纹丝不动。
 *
 * 用法：`const byBinary = derived(() => new Map(...))`，取值处写 `byBinary()`。
 * 代价是每次取值一次整数比较；收益是启动顺序不再是一条没人看得见的承重墙。
 */
export function derived(build) {
  let value
  let builtAt = -1
  return () => {
    if (builtAt !== _epoch) {
      value = build()
      builtAt = _epoch
    }
    return value
  }
}

/** 开机向 backend 拉一次术数事实源，拉到就 initEngines()。与 providerStore 那个同模式。
 *
 * **为什么推和拉两条都要有**，看上去冗余，其实各管一个场景：
 *
 *   冷启动（整栈一起起）：compose 里 backend 的 depends_on 等 agent healthy，
 *     agent 一定先起来，这时拉必然拉不到 —— 靠 backend 起来后那次**推**。
 *   agent 单独重启（崩溃、重部署，是常态）：backend 早就起着，不会再推第二次，
 *     只有推的话 agent 就永远等不到表 —— 靠这次**拉**。
 *
 * 这个洞是实测撞出来的（当时镜像里还带着一份 JSON 副本）：只重启 agent，
 * 库里改过的那条八卦取象排不出来，而 /health 报 kbHydrated=16 一切正常
 * （那 16 份是镜像里读的）。镜像副本后来删干净了，同一个洞今天换了副样子：
 * 拉不到就是没有表——loadAsset 当场抛、业务面不装载、/api/* 持续 503。
 *
 * 不 await、拉不到不抛：在这里硬等就是 agent 等 backend、backend 等 agent healthy，
 * 刚好锁死。拉不到也不是这一程的终局：boot.ts 的 hydrateAndLoad 每 5s 接着重试，
 * backend 一好就自愈；在那之前业务面不装载，/api/* 明说 503，不拿旧表安静地算错。
 */
export async function initEnginesFromBackend() {
  const base = process.env.BACKEND_INTERNAL_URL
  const token = process.env.EXECUTOR_AUTH_TOKEN
  if (!base) return 0
  try {
    const res = await fetch(`${base}/api/internal/kb-assets`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(30_000), // 约 0.45MB（16 份，见 backend/app/routers/internal.py 的 kb_assets），比 provider 那点配置大得多
    })
    if (!res.ok) return 0
    const data = await res.json()
    return initEngines(data?.assets)
  } catch {
    return 0
  }
}

/** 这一进程的数据是从库水合来的（>0）还是全靠镜像文件（0）。/health 报它。 */
export function hydratedCount() {
  return _hydrated
}

/** 取一份资产。正常路径是命中水合进来的缓存；取不到就**抛**。
 *
 * 只有设了 TRIGRAMS_DATA_DIR（测试夹具）时才会去读盘。生产不设它，
 * 于是「没水合成功」的唯一结果是抛错，而不是拿一份来路不明的表接着排盘。
 */
export function loadAsset(name) {
  if (_cache.has(name)) return _cache.get(name)
  if (DATA_DIR) {
    const content = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8'))
    _cache.set(name, content)
    return content
  }
  throw new Error(
    `术数事实源 ${name} 尚未从库水合。业务面本应在水合成功后才装载（见 boot.ts），` +
    '走到这里说明装载顺序被破坏了',
  )
}

function load(name) {
  return loadAsset(name)
}

export function loadLiuyao() {
  return loadAsset('liuyao.json')
}

export function loadBagua() {
  return loadAsset('bagua.json')
}

export function loadBaziRules() {
  return loadAsset('bazi-rules.json')
}

export function loadZiwei() {
  return loadAsset('ziwei.json')
}

export function loadGanzhi() {
  return loadAsset('ganzhi.json')
}

/** 黄历静态资料：建除十二神、二十四节气、节日、值神、二十八宿、彭祖百忌、冲煞。
 *
 * 从前这些表**写死在 huangli.mjs / wannianli.mjs 的常量里**——黄历是十三术里
 * 唯一一个数据不在 kb-data 的。搬出来之后：改口径不必动引擎，
 * 后台的「结构化事实源」页能直接浏览，agent 也能把它当资料查。
 */
export function loadHuangli() {
  return loadAsset('huangli.json')
}
