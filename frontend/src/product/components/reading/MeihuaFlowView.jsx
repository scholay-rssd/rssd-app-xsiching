// 梅花视图：本卦→互卦→变卦 三段流程，每段一张卦牌（HexagramLines 爻象 + 名）；
// 本卦标出体/用经卦与动爻，体用生克关系作主断标签。消费 meihua.* 语义图 + 三 region。
import HexagramLines, { linesFromBinary } from '../../../components/HexagramLines.jsx'

const REL_LUCK = (luck) => (luck && (luck.includes('吉') ? 'good' : luck.includes('凶') ? 'bad' : ''))

function hexLines(binary, movingLine) {
  if (!binary) return null
  const lines = linesFromBinary(binary) // 下→上
  if (movingLine && lines[movingLine - 1]) lines[movingLine - 1].moving = true
  return lines
}

function HexCard({ node, onSelect, selectedId, tag, movingLine }) {
  if (!node) return null
  const lines = hexLines(node.data?.binary, movingLine)
  return (
    <button
      type="button"
      className={`mh-hex ${selectedId === node.id ? 'is-selected' : ''}`}
      onClick={() => onSelect(node.id)}
    >
      <small className="mh-hex-tag">{tag}</small>
      {lines && <HexagramLines lines={lines} width={72} barHeight={9} gap={7} showMoving dot className="mh-hex-glyph" />}
      <b className="serif">{node.label}</b>
      <span className="mh-hex-trig">{node.data?.lower}下 · {node.data?.upper}上</span>
    </button>
  )
}

export function meihuaNodeDetails(node) {
  if (!node) return []
  const data = node.data || {}
  if (node.kind === 'hexagram') {
    return [['所处', data.role], ['上卦', data.upper], ['下卦', data.lower]].filter(([, v]) => v)
  }
  if (node.kind === 'trigram') {
    return [['经卦', data.name], ['五行', data.wuxing], ['体/用', data.role], ['卦性', data.nature]].filter(([, v]) => v)
  }
  return [['动爻', data.position ? `第${data.position}爻` : null], ['所在', data.inTrigram]].filter(([, v]) => v)
}

export function meihuaInitialId() {
  return 'meihua.hex.ben'
}

export default function MeihuaFlowView({ nodeMap, graph, selectedId, onSelect }) {
  const ben = nodeMap.get('meihua.hex.ben')
  const hu = nodeMap.get('meihua.hex.hu')
  const bian = nodeMap.get('meihua.hex.bian')
  const tiTrig = [nodeMap.get('meihua.trigram.ben.upper'), nodeMap.get('meihua.trigram.ben.lower')].find((n) => n?.data?.role === '体')
  const yongTrig = [nodeMap.get('meihua.trigram.ben.upper'), nodeMap.get('meihua.trigram.ben.lower')].find((n) => n?.data?.role === '用')
  const tiyongEdge = graph.edges.find((e) => e.kind === 'tiyong')
  const bianEdge = graph.edges.find((e) => e.kind === 'wuxing_relation' && e.id === 'meihua.edge.bian.vsti')
  const moving = ben?.data?.movingLine

  return (
    <div className="xj-vg-stage mh-stage">
      <div className="mh-flow">
        <div className="mh-col">
          <HexCard node={ben} onSelect={onSelect} selectedId={selectedId} tag="本卦 · 现状" movingLine={moving} />
          <div className="mh-tiyong">
            {[tiTrig, yongTrig].filter(Boolean).map((t) => (
              <button
                key={t.id}
                type="button"
                className={`mh-trig ${t.data?.role === '体' ? 'is-ti' : 'is-yong'} ${selectedId === t.id ? 'is-selected' : ''}`}
                onClick={() => onSelect(t.id)}
              >
                <span>{t.data?.role}</span><b>{t.data?.name}</b><em>{t.data?.wuxing}</em>
              </button>
            ))}
          </div>
        </div>

        <div className="mh-arrow">
          <i>⟶</i>
          {tiyongEdge && <span className={`mh-rel ${REL_LUCK(tiyongEdge.data?.luck)}`}>{tiyongEdge.data?.type} · {tiyongEdge.data?.luck}</span>}
          <small>体用主断</small>
        </div>

        <HexCard node={hu} onSelect={onSelect} selectedId={selectedId} tag="互卦 · 过程" />

        <div className="mh-arrow">
          <i>⟶</i>
          {bianEdge && <span className={`mh-rel ${REL_LUCK(bianEdge.data?.luck)}`}>{bianEdge.data?.type} · {bianEdge.data?.luck}</span>}
          <small>动爻引变</small>
        </div>

        <HexCard node={bian} onSelect={onSelect} selectedId={selectedId} tag="变卦 · 结果" />
      </div>
    </div>
  )
}
