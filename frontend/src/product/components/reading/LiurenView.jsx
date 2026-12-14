// 大六壬视图：四课(上神/下神) + 三传(初中末)。发用法与旬空在 Inspector。
const REL_CLS = (r) => (r === '贼' ? 'is-zei' : r === '克' ? 'is-ke' : r === '生' ? 'is-sheng' : 'is-bi')

export function liurenNodeDetails(node) {
  if (!node) return []
  const d = node.data || {}
  if (node.kind === 'ke') return [['课', `第${d.index}课`], ['上神', d.upper], ['下神', d.lower], ['关系', d.relation]].filter(([, v]) => v)
  return [['传', d.pos], ['神', d.zhi]].filter(([, v]) => v)
}
export function liurenInitialId() { return 'liuren.chuan.chu' }

export default function LiurenView({ visual, graph, selectedId, onSelect }) {
  const kes = graph.nodes.filter((n) => n.kind === 'ke')
  const chuans = graph.nodes.filter((n) => n.kind === 'chuan')
  const meta = visual.chart_snapshot?.meta || {}
  const keTi = visual.chart_snapshot?.keTi || {}
  return (
    <div className="xj-vg-stage lr-stage">
      <div className="lr-head"><b className="serif">{keTi.gate} · {keTi.name}</b><span>日干寄{visual.chart_snapshot?.ji} · 旬空 {(meta.kongwang || []).join('')}</span></div>
      <div className="lr-sike">
        {kes.map((k) => (
          <button type="button" key={k.id} className={`lr-ke ${selectedId === k.id ? 'is-selected' : ''}`} onClick={() => onSelect(k.id)}>
            <span className="lr-ke-up serif">{k.data?.upper}</span>
            <span className={`lr-ke-rel ${REL_CLS(k.data?.relation)}`}>{k.data?.relation}</span>
            <span className="lr-ke-down serif">{k.data?.lower}</span>
            <small>{['一', '二', '三', '四'][k.data?.index - 1]}课</small>
          </button>
        ))}
      </div>
      <div className="lr-sanchuan">
        {chuans.map((c) => (
          <button type="button" key={c.id} className={`lr-chuan ${selectedId === c.id ? 'is-selected' : ''}`} onClick={() => onSelect(c.id)}>
            <span className="lr-chuan-pos">{c.data?.pos}</span>
            <b className="serif">{c.data?.zhi}</b>
          </button>
        ))}
      </div>
    </div>
  )
}
