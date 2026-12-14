// 卜卦结果渲染路由：按 visual.layout_type 分发到各体系的盘面视图，
// 共用同一「过程分析」检视区（ReadingInspector）与同一套选中/层状态。
// 新增体系 = 在 LAYOUTS 注册 {Stage, nodeDetails, initialId}，不动此文件其它部分。
import { useEffect, useMemo, useRef, useState } from 'react'
import ReadingInspector from '../../product/components/reading/ReadingInspector.jsx'
import LiuyaoTransitionView, { liuyaoNodeDetails, liuyaoInitialId } from '../../product/components/reading/LiuyaoTransitionView.jsx'
import MeihuaFlowView, { meihuaNodeDetails, meihuaInitialId } from '../../product/components/reading/MeihuaFlowView.jsx'
import BaziPillarsView, { baziNodeDetails, baziInitialId } from '../../product/components/reading/BaziPillarsView.jsx'
import ZiweiPalaceView, { ziweiNodeDetails, ziweiInitialId } from '../../product/components/reading/ZiweiPalaceView.jsx'
import HuangliView, { huangliNodeDetails, huangliInitialId } from '../../product/components/reading/HuangliView.jsx'
import XingmingView, { xingmingNodeDetails, xingmingInitialId } from '../../product/components/reading/XingmingView.jsx'
import FengshuiView, { fengshuiNodeDetails, fengshuiInitialId } from '../../product/components/reading/FengshuiView.jsx'
import QiufuView, { qiufuNodeDetails, qiufuInitialId } from '../../product/components/reading/QiufuView.jsx'
import QimenView, { qimenNodeDetails, qimenInitialId } from '../../product/components/reading/QimenView.jsx'
import LiurenView, { liurenNodeDetails, liurenInitialId } from '../../product/components/reading/LiurenView.jsx'
import CeziView, { ceziNodeDetails, ceziInitialId } from '../../product/components/reading/CeziView.jsx'
import '../../product/components/reading/reading-views.css'

const LAYOUTS = {
  liuyao_transition: { Stage: LiuyaoTransitionView, nodeDetails: liuyaoNodeDetails, initialId: liuyaoInitialId },
  meihua_flow: { Stage: MeihuaFlowView, nodeDetails: meihuaNodeDetails, initialId: meihuaInitialId },
  bazi_pillars: { Stage: BaziPillarsView, nodeDetails: baziNodeDetails, initialId: baziInitialId },
  ziwei_palace: { Stage: ZiweiPalaceView, nodeDetails: ziweiNodeDetails, initialId: ziweiInitialId },
  huangli_almanac: { Stage: HuangliView, nodeDetails: huangliNodeDetails, initialId: huangliInitialId },
  xingming_grid: { Stage: XingmingView, nodeDetails: xingmingNodeDetails, initialId: xingmingInitialId },
  fengshui_grid: { Stage: FengshuiView, nodeDetails: fengshuiNodeDetails, initialId: fengshuiInitialId },
  qiufu_lot: { Stage: QiufuView, nodeDetails: qiufuNodeDetails, initialId: qiufuInitialId },
  qimen_grid: { Stage: QimenView, nodeDetails: qimenNodeDetails, initialId: qimenInitialId },
  liuren_ke: { Stage: LiurenView, nodeDetails: liurenNodeDetails, initialId: liurenInitialId },
  // 测字有两种形态：折得出卦(cezi_glyph_pan)与折不出(cezi_glyph)。
  // 同一个 View 收两种——字象恒在，卦有则接在下面。**两个键都要注册**：
  // 少注册一个就悄悄退到 GenericStage，页面不报错，只是把盘画成一堆方块。
  cezi_glyph: { Stage: CeziView, nodeDetails: ceziNodeDetails, initialId: ceziInitialId },
  cezi_glyph_pan: { Stage: CeziView, nodeDetails: ceziNodeDetails, initialId: ceziInitialId },
}

const GENERIC_DETAIL_LABELS = {
  value: '數值',
  element: '五行',
  yin_yang: '陰陽',
  position: '位置',
  role: '作用',
  status: '狀態',
  meaning: '含義',
  note: '說明',
}

// 兜底：尚未有专属视图的 layout_type（P0 不会命中，安全网）。按分区/节点朴素铺开。
function GenericStage({ visual, nodeMap, selectedId, onSelect }) {
  const regions = visual?.regions || []
  const nodes = visual?.semantic_graph?.nodes || []
  return (
    <div className="xj-vg-stage xj-vg-generic">
      {(regions.length ? regions : [{ id: '_all', label: '盘面', member_ids: nodes.map((node) => node.id) }]).map((region) => (
        <div className="xj-vg-generic-region" key={region.id}>
          <small>{region.label}</small>
          <div className="xj-vg-generic-nodes">
            {(region.member_ids || []).map((id) => nodeMap.get(id)).filter(Boolean).map((node) => (
              <button
                type="button"
                key={node.id}
                className={`xj-vg-generic-chip ${selectedId === node.id ? 'is-selected' : ''}`}
                onClick={() => onSelect(node.id)}
              >
                {node.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function genericDetails(node) {
  if (!node) return []
  const data = node.data || {}
  return Object.entries(data)
    .filter(([key, value]) => (
      GENERIC_DETAIL_LABELS[key]
      && value !== null
      && value !== undefined
      && value !== ''
      && typeof value !== 'object'
    ))
    .slice(0, 8)
    .map(([key, value]) => [GENERIC_DETAIL_LABELS[key], String(value)])
}

/**
 * @param paged 对话里用。盘面与检视区改成左右两页，整块限高——
 *   在对话流里，一张一屏半高的卡片会把上下文全顶走，缘主得先滚过它才看得到断语。
 *   独立结果页不传这个，照旧上下铺开。
 */
export default function VisualReadingRouter({ visual, paged = false }) {
  const layout = LAYOUTS[visual?.layout_type]
  const graph = visual?.semantic_graph || { nodes: [], edges: [] }
  const nodeMap = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph.nodes])
  const [selectedId, setSelectedId] = useState(null)
  const [layerId, setLayerId] = useState(null)
  const [page, setPage] = useState(0)
  const trackRef = useRef(null)

  // 点了盘里某一处 → 自动翻到检视页：不然缘主点完不知道自己点出了什么
  const selectAndReveal = (id) => {
    setSelectedId(id)
    if (paged) goPage(1)
  }

  const goPage = (i) => {
    setPage(i)
    const track = trackRef.current
    if (track) track.scrollTo({ left: track.clientWidth * i, behavior: 'smooth' })
  }

  useEffect(() => {
    const initial = layout?.initialId?.(nodeMap, graph)
    setSelectedId((initial && nodeMap.has(initial)) ? initial : graph.nodes[0]?.id || null)
    setLayerId(visual?.insight_layers?.at(-1)?.id || 'layer.foundation')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visual?.summary?.text, visual?.layout_type])

  if (!visual) return null
  const Stage = layout?.Stage || GenericStage
  const selected = nodeMap.get(selectedId) || graph.nodes[0]
  const details = (layout?.nodeDetails || genericDetails)(selected)

  const stage = (
    <Stage visual={visual} nodeMap={nodeMap} graph={graph} selectedId={selected?.id} onSelect={selectAndReveal} />
  )
  const inspector = (
    <ReadingInspector
      visual={visual}
      selected={selected}
      selectedDetails={details}
      layerId={layerId}
      onLayerChange={setLayerId}
    />
  )

  if (!paged) {
    return (
      <section className="xj-vg" aria-label="盘面解读图">
        {stage}
        {inspector}
      </section>
    )
  }

  return (
    <section className="xj-vg xj-vg--paged" aria-label="盘面解读图">
      <div className="xj-vg-pager" role="tablist" aria-label="盤面 / 解讀依據">
        {['盤面', '解讀依據'].map((label, i) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={page === i}
            className={page === i ? 'is-on' : ''}
            onClick={() => goPage(i)}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        className="xj-vg-track"
        ref={trackRef}
        onScroll={(e) => {
          const w = e.currentTarget.clientWidth || 1
          const i = Math.round(e.currentTarget.scrollLeft / w)
          if (i !== page) setPage(i)
        }}
      >
        <div className="xj-vg-page">{stage}</div>
        <div className="xj-vg-page">{inspector}</div>
      </div>
    </section>
  )
}
