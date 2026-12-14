// 奇门遁甲视图：洛书九宫盘，每宫 八神/天盘星/八门/地盘干，值符宫金框、值使宫标记，吉门绿凶门红。
const CELL = { 4: [1, 1], 9: [1, 2], 2: [1, 3], 3: [2, 1], 5: [2, 2], 7: [2, 3], 8: [3, 1], 1: [3, 2], 6: [3, 3] }

export function qimenNodeDetails(node) {
  if (!node) return []
  const d = node.data || {}
  return [['宫', `${d.palace} 宫`], ['天盘星', d.skyStar], ['八门', d.gate], ['八神', d.spirit], ['地盘干', d.earthStem],
    ['门', d.gateLuck], ['星', d.starLuck]].filter(([, v]) => v)
}
export function qimenInitialId(nodeMap, graph) {
  return graph.nodes.find((n) => n.data?.isZhiFu)?.id || graph.nodes[0]?.id
}

export default function QimenView({ visual, graph, selectedId, onSelect }) {
  const pals = graph.nodes.filter((n) => n.kind === 'palace')
  const meta = visual.chart_snapshot?.meta || {}
  return (
    <div className="xj-vg-stage qm-stage">
      <div className="qm-head"><b className="serif">{meta.juName}</b><span>{meta.term}{meta.yuan} · 值符：{meta.zhiFuStar} · 值使：{meta.zhiShiGate}</span></div>
      <div className="qm-grid">
        {pals.map((p) => {
          const pos = CELL[p.data?.palace]
          if (!pos) return null
          const center = p.data?.palace === 5
          const cls = ['qm-cell', p.data?.isZhiFu ? 'is-fu' : '', p.data?.isZhiShi ? 'is-shi' : '',
            p.data?.gateLuck === '吉' ? 'is-ji' : p.data?.gateLuck === '凶' ? 'is-xiong' : '',
            selectedId === p.id ? 'is-selected' : '', center ? 'is-center' : ''].join(' ')
          return (
            <button type="button" key={p.id} className={cls} style={{ gridRow: pos[0], gridColumn: pos[1] }} onClick={() => onSelect(p.id)}>
              <span className="qm-spirit">{p.data?.spirit}</span>
              <span className="qm-star serif">{p.data?.skyStar}</span>
              <span className="qm-gate serif">{center ? '中五' : p.data?.gate}</span>
              <span className="qm-stem">{p.data?.earthStem}{p.data?.isZhiFu ? ' 符' : p.data?.isZhiShi ? ' 使' : ''}</span>
            </button>
          )
        })}
      </div>
      <div className="qm-legend"><span className="is-ji">■ 吉門</span><span className="is-xiong">■ 凶門</span><span>金色邊框：值符宮</span></div>
    </div>
  )
}
