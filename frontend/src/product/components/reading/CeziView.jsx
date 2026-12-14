// 测字视图：那个字本身就是盘。
//
// 与别的体系不同，测字的主体是缘主写下的那一个字——他在千万字里偏偏落笔这一个，
// 这本身就是占。所以字要大、要居中、要先看见；拆出的两半列在两侧，是「怎么读它」。
//
// 卦是**附加**：折卦要康熙笔画，而笔画表只收姓名常用字，缘主问卜写的字多半不在其中。
// 折不出卦是常态，不是故障——所以无卦时这一屏要自己站得住，不能看着像加载失败。
import MeihuaFlowView, { meihuaNodeDetails } from './MeihuaFlowView.jsx'

export function ceziNodeDetails(node) {
  if (!node) return []
  const d = node.data || {}
  if (node.id === 'cezi.glyph') {
    return [['所测之字', d.char], ['拆法', d.note]].filter(([, v]) => v)
  }
  if (node.id?.startsWith('cezi.part.')) {
    return [
      ['部件', d.part],
      ['位置', d.position],
      ['康熙筆畫', d.strokes == null ? '暫未查到康熙筆畫，因此本次不折卦' : `${d.strokes} 畫`],
    ].filter(([, v]) => v)
  }
  return meihuaNodeDetails(node)
}

export function ceziInitialId() { return 'cezi.glyph' }

export default function CeziView({ visual, nodeMap, selectedId, onSelect }) {
  const glyph = nodeMap.get('cezi.glyph')?.data || {}
  const parts = ['upper', 'lower']
    .map((k) => nodeMap.get(`cezi.part.${k}`))
    .filter(Boolean)
  // 顶层有本卦即说明折成了（见 agent/src/agent/tools/presentation.ts 的 buildCezi）
  const folded = nodeMap.has('meihua.hex.ben')

  return (
    <div className="xj-vg-stage cz-stage">
      <div className="cz-glyph-row">
        <button
          type="button"
          className={`cz-glyph${selectedId === 'cezi.glyph' ? ' is-on' : ''}`}
          onClick={() => onSelect?.('cezi.glyph')}
        >
          <b className="serif">{glyph.char}</b>
        </button>
        {parts.length > 0 && (
          <div className="cz-parts">
            {parts.map((p) => (
              <button
                type="button"
                key={p.id}
                className={`cz-part${selectedId === p.id ? ' is-on' : ''}${p.data?.strokes == null ? ' is-unresolved' : ''}`}
                onClick={() => onSelect?.(p.id)}
              >
                <span className="serif">{p.data?.part}</span>
                <small>{p.data?.strokes == null ? '暫未查到筆畫' : `${p.data.strokes} 畫`}</small>
              </button>
            ))}
          </div>
        )}
      </div>
      {glyph.note && <p className="cz-note">{glyph.note}</p>}
      {folded
        ? <MeihuaFlowView visual={visual} nodeMap={nodeMap} selectedId={selectedId} onSelect={onSelect} />
        : <p className="cz-nofold">這個字暫未折成卦，本次將按字形與拆字來解讀。</p>}
    </div>
  )
}
