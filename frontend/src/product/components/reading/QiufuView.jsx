// 求签视图：一枚签牌 —— 签号 + 吉凶级 + 七言四句签诗 + 白话提点。
const LEVEL_CLS = (lv) => (lv?.includes('上上') || lv?.includes('上吉') ? 'lv-best' : lv?.includes('上') || lv?.includes('中吉') ? 'lv-good' : lv?.includes('中') ? 'lv-mid' : 'lv-bad')

export function qiufuNodeDetails(node) {
  if (!node) return []
  const d = node.data || {}
  return [['签号', d.num ? `第 ${d.num} 签` : null], ['签品', d.level], ['提点', d.plain], ['宜忌', d.scene]].filter(([, v]) => v)
}
export function qiufuInitialId() { return 'qiufu.qian' }

export default function QiufuView({ nodeMap }) {
  const q = nodeMap.get('qiufu.qian')?.data || {}
  return (
    <div className="xj-vg-stage qf-stage">
      <div className={`qf-lot ${LEVEL_CLS(q.level)}`}>
        <div className="qf-head"><span>第 {q.num} 签</span><b className="serif">{q.level}</b></div>
        <div className="qf-poem serif">
          {(q.poem || []).map((line, i) => <p key={i}>{line}</p>)}
        </div>
        <p className="qf-plain">{q.plain}</p>
        {q.scene && <p className="qf-scene">{q.scene}</p>}
      </div>
    </div>
  )
}
