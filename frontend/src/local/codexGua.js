// 六十四卦录（/api/codex/gua）在本地模式下的数据。
//
// 网页后端里它来自 codex_entries 表；网站版、手机 APP 和微应用没有那张表，
// 从前这条请求落到开发用的 Mock 上，只有一条「乾」——首页的今日一签于是天天是乾，
// 图鉴的卦录也只有一卦。事实源改为随包带着的 docs/knowledge-base/data/hexagrams-full.json
//（Agent 排盘用的同一份）。这里只做字段对齐，不改任何卦爻辞。

const NATURE = { 乾: '天', 坤: '地', 震: '雷', 巽: '风', 坎: '水', 离: '火', 艮: '山', 兑: '泽' }

/** 卦的全称里的象：上下同卦是「乾为天」的「天」，否则是「水雷屯」的「水雷」。 */
function imagery(upper, lower) {
  const up = NATURE[upper]
  const low = NATURE[lower]
  if (!up || !low) return ''
  return upper === lower ? up : up + low
}

/**
 * hexagrams-full.json 的 hexagrams 数组 → 图鉴条目。
 * 结构与 codex_entries 的应答一致：{key,title,summary,body,source,img,data}。
 */
export function guaEntries(hexagrams) {
  if (!Array.isArray(hexagrams)) return []
  const byId = new Map(hexagrams.map((gua) => [gua.id, gua]))
  const ref = (id) => {
    const gua = byId.get(id)
    return gua ? { key: gua.name, name: gua.name } : null
  }
  return hexagrams.map((gua) => {
    const upper = gua.composition?.upper || ''
    const lower = gua.composition?.lower || ''
    return {
      key: gua.name,
      title: `${gua.name}卦`,
      summary: gua.meaning || '',
      body: gua.originalText || '',
      source: '《周易》',
      img: '',
      data: {
        id: gua.id,
        symbol: gua.symbol || '',
        upper,
        lower,
        imagery: imagery(upper, lower),
        guaci: gua.originalText || '',
        daxiang: gua.daxiang || '',
        tuan: gua.tuan || '',
        yaoci: Array.isArray(gua.yaoci) ? gua.yaoci : [],
        yong: gua.yong || null,
        wuxing: gua.wuxing || '',
        palaceName: gua.guagong?.palaceName || '',
        rank: gua.guagong?.rank || '',
        cuo: ref(gua.cuo),
        zong: ref(gua.zong),
        hu: ref(gua.hu),
      },
    }
  })
}
