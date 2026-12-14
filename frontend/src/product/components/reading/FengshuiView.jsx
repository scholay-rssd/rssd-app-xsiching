// 八宅风水视图：后天八卦九宫，八方各标游年星与吉凶（吉绿凶红），命卦伏位居中高亮。
const CELL = { // 卦 → [row,col]（后天八卦盘位，中央留命卦）
  巽: [1, 1], 离: [1, 2], 坤: [1, 3],
  震: [2, 1], 兑: [2, 3],
  艮: [3, 1], 坎: [3, 2], 乾: [3, 3],
}

export function fengshuiNodeDetails(node) {
  if (!node) return []
  const d = node.data || {}
  return [['方位', d.direction], ['卦', d.gua], ['游年星', d.star], ['吉凶', d.luck]].filter(([, v]) => v)
}
export function fengshuiInitialId(nodeMap, graph) {
  return graph.nodes.find((n) => n.kind === 'direction' && n.data?.isSelf)?.id || graph.nodes[0]?.id
}

export default function FengshuiView({ visual, nodeMap, graph, selectedId, onSelect }) {
  const dirs = graph.nodes.filter((n) => n.kind === 'direction')
  const mg = (visual.regions?.[0]?.data) || {}
  return (
    <div className="xj-vg-stage fs-stage">
      <div className="fs-grid">
        {dirs.map((n) => {
          const pos = CELL[n.data?.gua]
          if (!pos) return null
          const luck = n.data?.luck === '吉' ? 'is-ji' : n.data?.luck === '凶' ? 'is-xiong' : ''
          return (
            <button
              type="button"
              key={n.id}
              className={`fs-cell ${luck} ${n.data?.isSelf ? 'is-self' : ''} ${selectedId === n.id ? 'is-selected' : ''}`}
              style={{ gridRow: pos[0], gridColumn: pos[1] }}
              onClick={() => onSelect(n.id)}
            >
              <small>{n.data?.direction}</small>
              <b className="serif">{n.data?.star}</b>
              <em>{n.data?.gua}{n.data?.isSelf ? ' · 伏位' : ''}</em>
            </button>
          )
        })}
        <div className="fs-center" style={{ gridRow: 2, gridColumn: 2 }}>
          <small>命卦</small>
          <b className="serif">{mg.mingGua}</b>
          <em>{mg.group}</em>
        </div>
      </div>
      <div className="fs-legend"><span className="is-ji">■ 四吉方</span><span className="is-xiong">■ 四凶方</span></div>
    </div>
  )
}
