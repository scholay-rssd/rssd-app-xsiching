// 八字视图：规范四柱排盘（年月日时 × 天干/地支/藏干）+ 五行强弱柱。
// 日主天干高亮；十神以标签挂在各干；消费 bazi.* 语义图 + 4 柱 region + 五行 region。
const WUXING_COLOR = { 木: '#6fae7a', 火: '#c9675e', 土: '#c2a15a', 金: '#c9c2ad', 水: '#6f93b8' }

export function baziNodeDetails(node) {
  if (!node) return []
  const d = node.data || {}
  if (node.kind === 'gan') {
    return [['柱', d.pillar], ['天干', d.gan], ['五行', d.wuxing], ['十神', d.shishen]].filter(([, v]) => v)
  }
  if (node.kind === 'zhi') {
    const cang = (d.cangGan || []).map((c) => `${c.gan}(${c.shiShen})`).join('、')
    return [['柱', d.pillar], ['地支', d.zhi], ['藏干', cang]].filter(([, v]) => v)
  }
  if (node.kind === 'element') {
    return [['五行', d.element], ['数量', String(d.count)], ['占比', `${Math.round((d.ratio || 0) * 100)}%`]].filter(([, v]) => v)
  }
  return []
}

export function baziInitialId(nodeMap) {
  return nodeMap.has('bazi.gan.2') ? 'bazi.gan.2' : 'bazi.gan.0'
}

export default function BaziPillarsView({ visual, nodeMap, selectedId, onSelect }) {
  const pillarRegions = (visual.regions || []).filter((r) => r.kind === 'pillar')
  const wxRegion = (visual.regions || []).find((r) => r.kind === 'wuxing')
  const wxNodes = (wxRegion?.member_ids || []).map((id) => nodeMap.get(id)).filter(Boolean)
  const maxCount = Math.max(1, ...wxNodes.map((n) => n.data?.count || 0))

  return (
    <div className="xj-vg-stage bz-stage">
      <div className="bz-pillars">
        {pillarRegions.map((region) => {
          const gan = nodeMap.get(region.member_ids[0])
          const zhi = nodeMap.get(region.member_ids[1])
          const isDay = gan?.data?.isDayMaster
          return (
            <div className={`bz-pillar ${isDay ? 'is-day' : ''}`} key={region.id}>
              <span className="bz-pillar-name">{region.label}{isDay && <em>· 日主</em>}</span>
              <button
                type="button"
                className={`bz-gan ${selectedId === gan?.id ? 'is-selected' : ''}`}
                onClick={() => gan && onSelect(gan.id)}
                style={{ color: WUXING_COLOR[gan?.data?.wuxing] }}
              >
                <b className="serif">{gan?.label}</b>
                <small>{gan?.data?.shishen}</small>
              </button>
              <button
                type="button"
                className={`bz-zhi ${selectedId === zhi?.id ? 'is-selected' : ''}`}
                onClick={() => zhi && onSelect(zhi.id)}
              >
                <b className="serif">{zhi?.label}</b>
              </button>
              <div className="bz-cang">
                {(zhi?.data?.cangGan || []).map((c, i) => (
                  <span key={i} style={{ color: WUXING_COLOR[c.wuxing] }}>{c.gan}<em>{c.shiShen}</em></span>
                ))}
              </div>
            </div>
          )
        })}
      </div>

      <div className="bz-wuxing">
        <span className="bz-wuxing-title">五行强弱</span>
        <div className="bz-wuxing-bars">
          {wxNodes.map((n) => (
            <button
              type="button"
              key={n.id}
              className={`bz-wx ${selectedId === n.id ? 'is-selected' : ''} ${n.data?.absent ? 'is-absent' : ''}`}
              onClick={() => onSelect(n.id)}
            >
              <span className="bz-wx-bar" style={{ height: `${Math.max(6, (n.data?.count / maxCount) * 56)}px`, background: WUXING_COLOR[n.data?.element] }} />
              <b>{n.label}</b>
              <em>{n.data?.count}</em>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
