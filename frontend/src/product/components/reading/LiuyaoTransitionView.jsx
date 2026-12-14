// 六爻视图（范本）：本卦↔变卦对照 + 逐爻阴阳杠 + 动爻高亮 + 世应连线。
// 消费通用 semantic_graph（liuyao.hex.* / liuyao.line.*）与其边（transforms_to/contains/changes_to/world_response）。
// 是 VisualReadingRouter 的 layout_type='liuyao_transition' 分支；其它体系照此形态各写一支。
const POSITIONS = ['初', '二', '三', '四', '五', '上']

function YaoGlyph({ yinYang, moving }) {
  const yin = yinYang === '阴'
  return (
    <span className={`xj-vg-yao ${moving ? 'is-moving' : ''}`} aria-label={`${yinYang}${moving ? '动爻' : ''}`}>
      {yin ? <><i /><i /></> : <i className="is-full" />}
    </span>
  )
}

// 供 Inspector 渲染「当前节点事实行」；随节点 kind 返回不同事实。
export function liuyaoNodeDetails(node) {
  if (!node) return []
  const data = node.data || {}
  if (node.kind === 'hexagram') {
    return [
      ['阶段', data.stage === 'changed' ? '变卦' : '本卦'],
      ['卦宫', data.palace],
      ['宫五行', data.palaceElement],
      ['世应', data.worldLine ? `世 ${data.worldLine} · 应 ${data.responseLine}` : null],
    ].filter(([, value]) => value)
  }
  return [
    ['爻位', `${POSITIONS[(data.position || 1) - 1]}爻`],
    ['阴阳', data.yinYang],
    ['六神', data.liuShen],
    ['六亲', data.relative],
    ['纳甲', [data.najia, data.element].filter(Boolean).join(' · ')],
    ['标记', (data.marks || []).join(' · ')],
  ].filter(([, value]) => value)
}

export function liuyaoInitialId() {
  return 'liuyao.hex.primary'
}

export default function LiuyaoTransitionView({ visual, nodeMap, graph, selectedId, onSelect }) {
  const primary = nodeMap.get('liuyao.hex.primary')
  const changed = nodeMap.get('liuyao.hex.changed')
  const selected = nodeMap.get(selectedId) || primary
  const worldEdge = graph.edges.find((edge) => edge.kind === 'world_response')

  return (
    <>
      <header className="xj-vg-head">
        <div>
          <span className="xj-vg-kicker">卦已起 · 逐爻摊开给你看</span>
          <h2 className="serif">这一卦的盘面</h2>
        </div>
        <div className="xj-vg-legend">
          <span><i className="fixed" />靜爻</span>
          <span><i className="moving" />動爻</span>
          {visual.summary?.verified && <span><i className="verified" />盤面已核對</span>}
        </div>
      </header>

      <div className="xj-vg-stage">
        <button
          type="button"
          className={`xj-vg-hex ${selected?.id === primary?.id ? 'is-selected' : ''}`}
          onClick={() => onSelect(primary.id)}
        >
          <small>本卦 · 事之根基</small>
          <b className="serif">{primary?.label}</b>
          <span>{primary?.data?.palace || '卦局'}</span>
        </button>
        <div className="xj-vg-transform"><span>动爻引变</span><i>⟶</i></div>
        {changed ? (
          <button
            type="button"
            className={`xj-vg-hex changed ${selected?.id === changed.id ? 'is-selected' : ''}`}
            onClick={() => onSelect(changed.id)}
          >
            <small>变卦 · 事势所向</small>
            <b className="serif">{changed.label}</b>
            <span>{changed.data?.palace || '变化结果'}</span>
          </button>
        ) : <div className="xj-vg-hex is-static"><small>無動爻</small><b className="serif">無變卦</b></div>}

        <div className="xj-vg-lines">
          {[6, 5, 4, 3, 2, 1].map((position) => {
            const left = nodeMap.get(`liuyao.line.primary.${position}`)
            const right = nodeMap.get(`liuyao.line.changed.${position}`)
            if (!left) return null
            const moving = Boolean(left.data?.moving)
            const relation = graph.edges.find((edge) => edge.source === left.id && edge.target === right?.id)
            return (
              <div className={`xj-vg-row ${moving ? 'is-moving' : ''}`} key={position}>
                <button
                  type="button"
                  className={`xj-vg-node ${selected?.id === left.id ? 'is-selected' : ''}`}
                  onClick={() => onSelect(left.id)}
                >
                  <span className="xj-vg-pos">{POSITIONS[position - 1]}</span>
                  <YaoGlyph yinYang={left.data?.yinYang} moving={moving} />
                  <span className="xj-vg-label">
                    <b>{left.data?.relative || left.label}</b>
                    <small>{[left.data?.liuShen, left.data?.najia, left.data?.element].filter(Boolean).join(' · ')}</small>
                  </span>
                  <span className="xj-vg-marks">{(left.data?.marks || []).join('')}</span>
                </button>
                <div className={`xj-vg-link ${moving ? 'is-moving' : ''}`}>
                  <i />
                  <span>{relation?.label || (right ? '承接' : '')}</span>
                </div>
                {right ? (
                  <button
                    type="button"
                    className={`xj-vg-node changed ${selected?.id === right.id ? 'is-selected' : ''}`}
                    onClick={() => onSelect(right.id)}
                  >
                    <span className="xj-vg-pos">{POSITIONS[position - 1]}</span>
                    <YaoGlyph yinYang={right.data?.yinYang} moving={moving} />
                    <span className="xj-vg-label">
                      <b>{right.data?.relative || right.label}</b>
                      <small>{[right.data?.najia, right.data?.element].filter(Boolean).join(' · ')}</small>
                    </span>
                    <span className="xj-vg-marks">{moving ? '变' : ''}</span>
                  </button>
                ) : <div />}
              </div>
            )
          })}
        </div>

        {worldEdge && (
          <div className="xj-vg-world">
            <span>世</span><i /><span>应</span>
            <small>{nodeMap.get(worldEdge.source)?.label} 與 {nodeMap.get(worldEdge.target)?.label}，分別代表你與所問對象</small>
          </div>
        )}
      </div>
    </>
  )
}
