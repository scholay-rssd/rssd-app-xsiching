// 紫微视图：十二宫 4×4 地盘（十二地支固定盘位，中央置命主信息）。
// 命宫高亮，主星列出，四化(禄权科忌)着色标注；点宫位联动 Inspector；三方四正在选中时高亮。
// 消费 ziwei.palace.* / ziwei.star.* 语义图 + 12 宫 region。
const CELL = { // 地支 → [row,col]（1-based grid），中央 2×2 留给命主信息
  巳: [1, 1], 午: [1, 2], 未: [1, 3], 申: [1, 4],
  酉: [2, 4], 戌: [3, 4], 亥: [4, 4], 子: [4, 3],
  丑: [4, 2], 寅: [4, 1], 卯: [3, 1], 辰: [2, 1],
}
const SIHUA_CLASS = { 禄: 'lu', 权: 'quan', 科: 'ke', 忌: 'ji' }

export function ziweiNodeDetails(node) {
  if (!node) return []
  const d = node.data || {}
  if (node.kind === 'palace') {
    return [['宫位', d.palace], ['地支', d.branch], ['宫干', d.gan],
      ['主星', (d.stars || []).join('、') || '无主星'],
      ['命/身', [d.isSoul && '命宫', d.isBody && '身宫'].filter(Boolean).join(' · ')]].filter(([, v]) => v)
  }
  if (node.kind === 'star') {
    return [['星曜', node.label], ['类别', d.type], ['四化', d.sihua]].filter(([, v]) => v)
  }
  return []
}

export function ziweiInitialId(nodeMap, graph) {
  const soul = graph.nodes.find((n) => n.kind === 'palace' && n.data?.isSoul)
  return soul?.id || graph.nodes.find((n) => n.kind === 'palace')?.id
}

export default function ZiweiPalaceView({ visual, nodeMap, graph, selectedId, onSelect }) {
  const palaces = graph.nodes.filter((n) => n.kind === 'palace')
  const chart = visual.chart_snapshot || {}
  // 选中宫位的三方四正目标（高亮）
  const sanfang = new Set(
    graph.edges.filter((e) => e.kind === 'sanfang_sizheng' && e.source === selectedId).map((e) => e.target),
  )

  return (
    <div className="xj-vg-stage zw-stage">
      <div className="zw-grid">
        {palaces.map((p) => {
          const branch = p.data?.branch
          const pos = CELL[branch]
          if (!pos) return null
          const stars = (p.data?.stars || []).map((name) => nodeMap.get(`ziwei.star.${branch}.${name}`)).filter(Boolean)
          const cls = [
            'zw-cell',
            p.data?.isSoul ? 'is-soul' : '',
            selectedId === p.id ? 'is-selected' : '',
            sanfang.has(p.id) ? 'is-sanfang' : '',
          ].join(' ')
          return (
            <button
              type="button"
              key={p.id}
              className={cls}
              style={{ gridRow: pos[0], gridColumn: pos[1] }}
              onClick={() => onSelect(p.id)}
            >
              <span className="zw-stars">
                {stars.map((s) => (
                  <em key={s.id} className={s.data?.type === '主' ? 'is-main' : ''}>
                    {s.label}{s.data?.sihua && <i className={`zw-sihua ${SIHUA_CLASS[s.data.sihua] || ''}`}>{s.data.sihua}</i>}
                  </em>
                ))}
              </span>
              <span className="zw-palace-name">
                <b>{p.data?.palace}</b>
                {p.data?.isSoul && <i className="zw-badge">命</i>}
                {p.data?.isBody && <i className="zw-badge body">身</i>}
                <small>{branch}</small>
              </span>
            </button>
          )
        })}
        <div className="zw-center" style={{ gridRow: '2 / 4', gridColumn: '2 / 4' }}>
          <b className="serif">{chart.yearGanzhi} 年</b>
          <span>{(chart.ju || {}).name}</span>
          <small>命 {chart.soulBranch} · 身 {chart.bodyBranch}</small>
          {chart.sihua && <small className="zw-center-sihua">生年四化 · {chart.sihua.stem}干</small>}
          {/* 这张盘的时辰是按缘主报的出生地算的，还是按标准经线估的——KB 05 原话
              「产品必须把这一差异显示出来」。时辰一移，命宫跟着换一格，整张盘都不同
              （实测 1992-03-15 07:20 生于北京：真太阳时 6:56，辰→卯，命宫亥→子）。
              **不要再看 applied**：真太阳时改成恒启用之后它永远是 true，
              照它分支等于把「没填出生地」这件事说成了「已按出生地算」。 */}
          {chart.trueSolar && (
            <small className={`zw-center-ts${chart.trueSolar.longitudeProvided ? ' is-on' : ''}`}>
              {chart.trueSolar.longitudeProvided
                ? `真太阳时${chart.trueSolar.shiftedDay ? ' · 晚子时进一日' : ''}`
                : `未填寫出生地，本次真太陽時按標準經線估算${chart.trueSolar.shiftedDay ? ' · 晚子時進一日' : ''}`}
            </small>
          )}
        </div>
      </div>
    </div>
  )
}
