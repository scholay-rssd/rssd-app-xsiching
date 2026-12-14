// 测字（相字）：拆字见意为主，笔画折卦为辅。
//
// **这一术与其余各术的分工不同，值得先说清楚。**
// 六爻求签的熵源在服务端（红线①防挑卦）；八字紫微奇门六壬的盘是纯计算（红线③禁 LLM 硬算）。
// 测字两样都不是：熵源是缘主自己写下的那个字——他选什么字本身就是占，这是测字的本义，
// 服务端再掷一次反而是错的；而「拆」是字形字义的判断（「相」拆木与目、「好」拆女与子），
// 那是模型的知识，不是查表算得出来的。
//
// 所以这个引擎只做一件模型做不了的事：**把笔画折成卦，并且在笔画没有权威底本时拒绝折。**
// 笔画表（xingming-strokes.json）只收了 426 个姓名常用字，实测缘主问卜写的字
// （家財病婚官运聚散……）命中率约两成半。折不出来是常态，不是故障——
// 传统测字（谢石、邵康节一路）本来就以拆字断意为主，卦是锦上添花。
//
// 缺笔画时**绝不按 0 折**：0 会折出一个看着完全正常的卦，缘主分不出真假。
// 这与 xingming.mjs 「笔画不全就不出吉凶」是同一条规矩，理由也同一条。
import { loadAsset } from './data.mjs'
import { buildPan, qiguaByNumbers } from './meihua.mjs'

// 走 data.mjs（唯一那份水合缓存），不自己读盘。
//
// 这里从前是 readFileSync + `catch { return {} }`，而且路径是从 __dirname 往上找
// docs/knowledge-base/data——镜像里根本没有那个目录。于是生产上笔画表恒为空，
// strokeOf 恒 null，**测字永远折不出卦**：`complete:false`、日志干净、/health 绿、
// 测试全绿（测试有夹具文件，读得到）。这个洞就是这么藏了很久的。
//
// 拿不到就抛：笔画表不是选配的。
const strokesTable = () => loadAsset('xingming-strokes.json')

export const ENGINE_VERSION = 'cezi@0.1.0'

function strokeOf(ch) {
  if (ch === '_meta') return null
  const v = strokesTable()[ch]
  return typeof v === 'number' ? v : null
}

/** 一段（可能多字）的笔画合计；有一个字查不到就整段作废。 */
function strokesOf(text) {
  const chars = [...String(text || '').trim()]
  if (!chars.length) return { total: null, chars: [], unknown: [] }
  const each = chars.map((c) => ({ char: c, strokes: strokeOf(c) }))
  const unknown = each.filter((x) => x.strokes == null).map((x) => x.char)
  return {
    total: unknown.length ? null : each.reduce((s, x) => s + x.strokes, 0),
    chars: each,
    unknown,
  }
}

/**
 * @param {object} a
 * @param {string} a.char   缘主写下的字（或词），原样记录
 * @param {string} a.upper  模型拆出的上半/左半（如「相」的「木」）
 * @param {string} a.lower  模型拆出的下半/右半（如「相」的「目」）
 * @param {string} a.note   模型对这个拆法的依据，原样带回盘面备查
 */
export function computeCezi({ char = '', upper = '', lower = '', note = '' } = {}) {
  const subject = String(char).trim()
  if (!subject) throw Object.assign(new Error('没有要测的字'), { statusCode: 400 })

  const up = strokesOf(upper)
  const low = strokesOf(lower)
  const unknown = [...new Set([...up.unknown, ...low.unknown])]
  // 两半都得有笔画才折得成卦。没拆（只给了字）也折不成——那就纯断字象。
  const foldable = up.total != null && low.total != null

  const base = {
    engineVersion: ENGINE_VERSION,
    method: '测字·拆字见意',
    subject,
    split: {
      upper: upper || null,
      lower: lower || null,
      note: note || null,
      upperStrokes: up.total,
      lowerStrokes: low.total,
      detail: { upper: up.chars, lower: low.chars },
    },
    note: '测字为传统术数说法，作文化参详，非科学结论。',
  }

  if (!foldable) {
    return {
      ...base,
      complete: false,
      unresolved: {
        chars: unknown,
        reason: unknown.length
          ? '这些字的康熙笔画尚未收录，折不出卦'
          : '没有给出可折卦的两半（上/左 与 下/右）',
        note: '**不要自己数笔画补上**——康熙笔画与现代笔画在偏旁上就不一样，'
          + '数错一画换一个卦，而卦面照样自洽、缘主看不出来。没有卦就按字象断，那是测字的正法。',
      },
    }
  }

  // 折卦沿用梅花两数法：上卦=上半笔画 mod8、下卦=下半 mod8、动爻=合数 mod6。
  //
  // **卦面摊在顶层，不套一层 chart。** 视觉层的 source_ref 是 `/ben`、`/hu`、`/tiYong`
  // 这样的顶层路径（见 visual/builders.build_meihua_visual）；套一层就全都指空，
  // 而图还是画得出来——只是每个节点都失去出处，正是最难发现的那种坏法。
  const pan = buildPan(qiguaByNumbers(up.total, low.total))
  return {
    ...pan,
    ...base,
    foldedVia: pan.engineVersion,
    engineVersion: ENGINE_VERSION,
    complete: true,
    unresolved: null,
  }
}
