// 黄历视图：建除十二神成环（当前神高亮 + 吉凶）+ 宜/忌双栏。消费 huangli.* 语义图 + 3 region。
export function huangliNodeDetails(node) {
  if (!node) return []
  const d = node.data || {}
  if (node.kind === 'jianchu') return [['建除', d.name], ['吉凶', d.luck]].filter(([, v]) => v)
  if (node.kind === 'yi') return [['宜', d.text]]
  if (node.kind === 'ji') return [['忌', d.text]]
  return []
}

export function huangliInitialId(nodeMap, graph) {
  const active = graph.nodes.find((n) => n.kind === 'jianchu' && n.data?.active)
  return active?.id || graph.nodes[0]?.id
}

export default function HuangliView({ visual, nodeMap, graph, selectedId, onSelect }) {
  const chart = visual.chart_snapshot || {}
  const jianchu = graph.nodes.filter((n) => n.kind === 'jianchu')
  const active = jianchu.find((n) => n.data?.active)
  const luckClass = chart.luck && (chart.luck.includes('吉') ? 'good' : chart.luck.includes('凶') ? 'bad' : '')
  const yiNodes = graph.nodes.filter((n) => n.kind === 'yi')
  const jiNodes = graph.nodes.filter((n) => n.kind === 'ji')

  return (
    <div className="xj-vg-stage hl-stage">
      <div className="hl-head">
        <div className="hl-date">
          <b className="serif">{chart.date}</b>
          <span>{chart.dayGanzhi}日 · {chart.monthZhi}月</span>
        </div>
        <div className={`hl-verdict ${luckClass}`}>
          <b className="serif">{active?.label || chart.jianChu}日</b>
          <span>{chart.luck}</span>
        </div>
      </div>

      <div className="hl-ring">
        {jianchu.map((n) => (
          <button
            type="button"
            key={n.id}
            className={`hl-jc ${n.data?.active ? 'is-active' : ''} ${selectedId === n.id ? 'is-selected' : ''}`}
            onClick={() => onSelect(n.id)}
          >
            {n.label}
          </button>
        ))}
      </div>

      <div className="hl-cols">
        <div className="hl-col hl-yi">
          <span className="hl-col-title">宜</span>
          {yiNodes.length ? yiNodes.map((n) => (
            <button type="button" key={n.id} className={`hl-item ${selectedId === n.id ? 'is-selected' : ''}`} onClick={() => onSelect(n.id)}>{n.label}</button>
          )) : <em>—</em>}
        </div>
        <div className="hl-col hl-ji">
          <span className="hl-col-title">忌</span>
          {jiNodes.length ? jiNodes.map((n) => (
            <button type="button" key={n.id} className={`hl-item ${selectedId === n.id ? 'is-selected' : ''}`} onClick={() => onSelect(n.id)}>{n.label}</button>
          )) : <em>—</em>}
        </div>
      </div>
    </div>
  )
}
