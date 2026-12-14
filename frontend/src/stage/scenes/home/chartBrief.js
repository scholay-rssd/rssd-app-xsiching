// 盘面类卡片：排在断语**之前**。其余（卦书卷轴、案卷摘要、经典出处）是解读的延伸，排在之后。
export const CHART_CARD_KINDS = new Set(['chart', 'huangli'])
/** 卦象凭据：对话里只留这么多。
 *
 * 完整的可交互面板（点每一爻查含义、盘面/根基分页）是**研习**时要的东西，
 * 而对话里的缘主不是来研习的——他问的是「该守该动」，道长接下来会把体用生克
 * 全用话讲一遍。整块面板摆在断语前面，等于把他要的答案推到半屏之外，
 * 换来一张他不会去点的图。
 *
 * 但盘不能不要：它是这个产品与「会算命的聊天机器人」之间唯一看得见的区别，
 * 红线②（断语必须对得上盘）之所以成立，就是因为盘独立于模型。
 * 缘主哪怕只瞥一眼确认「道长真的起了一卦」，这一眼也值。
 *
 * 所以对话里给的是**凭据**：主名 + 一句定断 + 卦画，点开才是完整面板。
 */
export function chartBrief(visual) {
  const summary = visual?.summary
  if (summary && typeof summary === 'object') return summary
  return {
    name: visual?.system || '盘面',
    sub: null,
    verdict: null,
    tags: [],
    yao: null,
    moving: [],
    seal: '盘',
    art: '/dao-flat/ritual-desk.webp',
  }
}
