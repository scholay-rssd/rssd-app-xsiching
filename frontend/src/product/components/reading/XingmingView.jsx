// 姓名五格视图：天/人/地/外/总 五格卡（人格居中强调）+ 三才配置。数理吉凶着色。
const LUCK_CLS = (luck) => (luck?.includes('大吉') ? 'lv-best' : luck?.includes('吉') ? 'lv-good' : luck?.includes('半') ? 'lv-mid' : 'lv-bad')
const ORDER = ['tian', 'ren', 'di', 'wai', 'zong']

export function xingmingNodeDetails(node) {
  if (!node) return []
  const d = node.data || {}
  if (node.kind === 'grid') {
    return [['格', d.label], ['数', String(d.num)], ['五行', d.wuxing], ['吉凶', d.luck], ['数理', d.shuliName], ['断语', d.brief]].filter(([, v]) => v)
  }
  return [['三才', d.combo], ['吉凶', d.luck], ['配置', d.brief]].filter(([, v]) => v)
}
export function xingmingInitialId() { return 'xingming.grid.ren' }

export default function XingmingView({ nodeMap, selectedId, onSelect }) {
  const grids = ORDER.map((k) => nodeMap.get(`xingming.grid.${k}`)).filter(Boolean)
  const sancai = nodeMap.get('xingming.sancai')
  return (
    <div className="xj-vg-stage xm-stage">
      <div className="xm-grids">
        {grids.map((g) => (
          <button
            type="button"
            key={g.id}
            className={`xm-grid ${g.data?.key === 'ren' || g.id.endsWith('.ren') ? 'is-core' : ''} ${LUCK_CLS(g.data?.luck)} ${selectedId === g.id ? 'is-selected' : ''}`}
            onClick={() => onSelect(g.id)}
          >
            <small>{g.data?.label}</small>
            <b className="serif">{g.data?.num}</b>
            <span className="xm-wx">{g.data?.wuxing}</span>
            <em>{g.data?.luck}</em>
          </button>
        ))}
      </div>
      {sancai && (
        <button type="button" className={`xm-sancai ${LUCK_CLS(sancai.data?.luck)} ${selectedId === sancai.id ? 'is-selected' : ''}`} onClick={() => onSelect(sancai.id)}>
          <span>三才配置</span>
          <b className="serif">{sancai.data?.combo}</b>
          <em>{sancai.data?.luck}</em>
          <small>{sancai.data?.brief}</small>
        </button>
      )}
    </div>
  )
}
