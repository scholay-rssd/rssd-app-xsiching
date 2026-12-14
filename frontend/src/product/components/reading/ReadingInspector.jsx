// 共享「过程分析」检视区（体系无关）：层 tab（根基/所问映射/追问）+ 当前节点事实
// + 锚定该节点的 insight + 经典证据引文（可点开看完整原文与出处，兑现「可核对」承诺）。
import { useState } from 'react'

function EvidenceBlock({ item }) {
  const [open, setOpen] = useState(false)
  const hasFull = item.full && item.full.trim() && item.full.trim() !== (item.quote || '').trim()
  return (
    <blockquote className="xj-evidence">
      <b>{item.title}</b>
      <span>{open && hasFull ? item.full : item.quote}</span>
      <div className="xj-evidence-foot">
        <cite>{item.source || '经典'}</cite>
        {hasFull && (
          <button type="button" className="xj-evidence-toggle" onClick={() => setOpen((v) => !v)}>
            {open ? '收起' : '展开原文 ▾'}
          </button>
        )}
      </div>
    </blockquote>
  )
}

export default function ReadingInspector({ visual, selected, selectedDetails = [], layerId, onLayerChange }) {
  const layers = visual?.insight_layers || []
  const selectedLayer = layers.find((layer) => layer.id === layerId) || layers[0]
  const all = selectedLayer?.insights || []
  const insights = all.filter((item) => (item.anchor_ids || []).includes(selected?.id))
  // **盘级洞见**：没有锚点的那些，说的是整张盘而不是某一爻——
  // 用神取了哪个六亲、为什么这么取、占日月建旬空。推演层里这类占了三分之一，
  // 而且恰恰是最要紧的几条。只按锚点过滤的话它们一条都不会露面：
  // 缘主点遍六爻，看到的全是枝节，看不到「这一卦到底按什么在断」。
  const overall = all.filter((item) => !(item.anchor_ids || []).length)
  const evidenceMap = new Map((visual?.evidence || []).map((item) => [item.id, item]))

  return (
    <div className="xj-vg-inspector">
      <div className="xj-vg-tabs">
        {layers.map((layer) => (
          <button
            type="button"
            key={layer.id}
            className={layer.id === selectedLayer?.id ? 'active' : ''}
            onClick={() => onLayerChange(layer.id)}
          >
            {layer.label}
          </button>
        ))}
      </div>
      <div className="xj-vg-detail">
        <div className="xj-vg-detail-facts">
          <small>目前所選</small>
          <h3 className="serif">{selected?.label}</h3>
          {selectedDetails.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value}</b></div>
          ))}
        </div>
        {overall.length > 0 && (
          <div className="xj-vg-detail-overall">
            <small>這一卦整體</small>
            {overall.map((insight) => (
              <article key={insight.id}>
                <div className="xj-vg-insight-title">
                  <span>{insight.certainty === 'fixed' ? '盤面資訊' : '就你所問'}</span>
                  <h3 className="serif">{insight.title}</h3>
                </div>
                <p>{insight.explanation}</p>
              </article>
            ))}
          </div>
        )}
        <div className="xj-vg-detail-insights">
          {insights.length ? insights.map((insight) => (
            <article key={insight.id}>
              <div className="xj-vg-insight-title">
                <span>{insight.certainty === 'fixed' ? '盤面資訊' : '就你所問'}</span>
                <h3 className="serif">{insight.title}</h3>
              </div>
              <p>{insight.explanation}</p>
              {(insight.evidence_ids || []).map((id) => evidenceMap.get(id)).filter(Boolean).map((item) => (
                <EvidenceBlock key={item.id} item={item} />
              ))}
            </article>
          )) : (
            <div className="xj-vg-empty">
              「{selectedLayer?.label}」暫未單獨解讀這一處。請選擇其他位置，或切換上方分類。
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
