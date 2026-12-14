// 姓名五格三才（熊崎氏通行口径，传统说法）。纯计算 + 数理/三才断语查表。
import { loadAsset } from './data.mjs'

// 取不到就抛，**不要 `|| {}` 那种兜底**：空表不会让姓名学报错，只会让五格全 0、
// 吉凶被悄悄撤掉，前端显示成「这个名字查不到」——把「数据没到位」说成了「查过了，没有」。
const strokesTable = () => loadAsset('xingming-strokes.json')
const shuliTable = () => loadAsset('xingming-shuli.json')
const sancaiTable = () => loadAsset('xingming-sancai.json')

export const ENGINE_VERSION = 'xingming@0.1.0'

// 尾数 → 五行：1,2木 3,4火 5,6土 7,8金 9,0水
const WUXING_BY_TAIL = ['水', '木', '木', '火', '火', '土', '土', '金', '金', '水']
const wuxingOf = (n) => WUXING_BY_TAIL[n % 10]

function strokeOf(ch) {
  const t = strokesTable()
  // _meta 是来源标注，不是字
  if (ch === '_meta') return null
  const v = t[ch]
  return typeof v === 'number' ? v : null
}

// 灵动数理：格数 1..81 直查；>81 取 (n-1)%80+1
function shuliOf(num) {
  const table = shuliTable()
  const key = num > 81 ? ((num - 1) % 80) + 1 : num
  return table.find((r) => r.num === key) || { num: key, luck: '半吉', name: '', brief: '' }
}

function sancaiOf(tian, ren, di) {
  const combo = wuxingOf(tian) + wuxingOf(ren) + wuxingOf(di)
  const st = sancaiTable()
  const rows = st.rows || st
  const hit = Array.isArray(rows) ? rows.find((r) => r.combo === combo) : null
  return hit || { combo, luck: '半吉', brief: '三才配置以五行生克参详。' }
}

export function computeXingming({ surname = '', given = '', gender = '' } = {}) {
  const sChars = [...surname.trim()]
  const gChars = [...given.trim()]
  if (!sChars.length || !gChars.length) throw Object.assign(new Error('姓名不完整'), { statusCode: 400 })

  const sStroke = sChars.map((c) => ({ char: c, strokes: strokeOf(c) }))
  const gStroke = gChars.map((c) => ({ char: c, strokes: strokeOf(c) }))
  const unknown = [...sStroke, ...gStroke].filter((x) => x.strokes == null).map((x) => x.char)
  // 缺笔画的字按 0 计——格数照算，但下面会把吉凶整个撤掉（见 complete）。
  const sv = sStroke.map((x) => x.strokes || 0)
  const gv = gStroke.map((x) => x.strokes || 0)
  const sum = (a) => a.reduce((p, c) => p + c, 0)

  const single = sv.length === 1
  const singleName = gv.length === 1
  const tian = single ? sv[0] + 1 : sum(sv)
  const ren = sv[sv.length - 1] + gv[0]
  const di = singleName ? gv[0] + 1 : sum(gv)
  const zong = sum(sv) + sum(gv)
  const wai = (single && singleName) ? 2 : (zong - ren + 1)

  const grids = [
    { key: 'tian', label: '天格', num: tian, note: '祖运·先天' },
    { key: 'ren', label: '人格', num: ren, note: '主运·性情核心' },
    { key: 'di', label: '地格', num: di, note: '前运·青年' },
    { key: 'wai', label: '外格', num: wai, note: '副运·社交' },
    { key: 'zong', label: '总格', num: zong, note: '后运·中晚年' },
  ].map((g) => ({ ...g, wuxing: wuxingOf(g.num), ...shuliOf(g.num) }))

  // 笔画表收字有限（见数据文件的 _meta）。缺一个字，五格里至少有三格是错的，
  // 而 shuliOf 照样查得出「大吉」「凶」——那才是最坏的形态：
  // 数字全错，标签却笃定。实测「王萱萱」地格算 0、总格判凶、三才「土火水 凶」，
  // 萱字并不生僻。
  //
  // 补一张几千字的康熙笔画表需要权威底本，没有底本就不能补——凭记忆写笔画数，
  // 和让模型现推卦象是同一种错。所以这里改成：**笔画不全就不出吉凶**。
  // 格数仍然回报（便于缘主自己核对、也便于将来补表后回溯），但吉凶一律撤掉。
  const complete = unknown.length === 0
  const stripped = complete ? grids : grids.map((g) => ({
    ...g, luck: null, name: '', brief: '',
  }))

  return {
    engineVersion: ENGINE_VERSION,
    method: '姓名五格·三才数理',
    input: { surname, given, gender },
    strokes: { surname: sStroke, given: gStroke, unknown },
    complete,
    grids: stripped,
    sancai: complete
      ? sancaiOf(tian, ren, di)
      : { combo: null, luck: null, brief: '' },
    unresolved: complete ? null : {
      chars: unknown,
      reason: '这些字的康熙笔画尚未收录，格数与吉凶都无从算起',
      note: '格数栏里的数字是把未收录的字按 0 计得出的，**不可据以下断**',
    },
    note: '康熙笔画与数理断语为传统姓名学（熊崎氏）说法，作文化参详，非科学结论。',
  }
}
