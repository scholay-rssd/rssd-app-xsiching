import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../../../core/api.js'

const SYSTEMS = { liuyao: '六爻', meihua: '梅花', bazi: '八字', ziwei: '紫微' }
// 默认格式带秒（2026/7/28 14:23:05）有 18 个字符，时间列宽度固定之后必然折行，
// 而审阅卦例只关心是哪一分钟起的盘，秒没有价值。裁到分钟并把 / 换成 -，
// 同时用 hour12:false 挡掉「下午」两个字带来的宽度抖动。
const when = (value) => value
  ? new Date(value)
    .toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .replace(/\//g, '-')
  : '—'

function Quality({ reading }) {
  if (!reading) return <span className="xj-quality is-empty">未解读</span>
  if (reading.is_stub) return <span className="xj-quality is-warn">降级解读</span>
  if (reading.consistent === false) return <span className="xj-quality is-bad">一致性异常</span>
  if (reading.consistent === true) return <span className="xj-quality is-good">一致性通过</span>
  return <span className="xj-quality">未检查</span>
}

export default function AdminCastings() {
  const [params] = useSearchParams()
  const [rows, setRows] = useState(null)
  const [filters, setFilters] = useState({ search: '', system: '', quality: params.get('quality') || '' })
  const [detail, setDetail] = useState(null)
  const [detailId, setDetailId] = useState(null)
  const [stamp, setStamp] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const load = async (next = filters) => {
    setBusy(true); setErr('')
    try {
      setRows(await api.adminCastings(next))
      // 列表只在查询时拉一次，页面开着不会自己更新。记下取数时刻，
      // 让界面明说这份数据是几点的，免得管理员盯着陈数据当实时看。
      setStamp(new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))
    }
    catch (e) { setErr(e.message) }
    finally { setBusy(false) }
  }
  useEffect(() => { load() }, [])

  const open = async (id) => {
    setErr('')
    try { setDetail(await api.adminCasting(id)); setDetailId(id) }
    catch (e) { setErr(e.message) }
  }

  // 详情渲染在表格下方，表格越长越可能落在屏幕之外——点了 ID 页面纹丝不动，
  // 操作员只会以为没反应。滚动得等 React 把详情节点提交进 DOM 之后才做得到，
  // 所以放在 effect 里；写在 open() 里那一刻节点还不存在，滚不到任何东西。
  useEffect(() => {
    if (!detail) return
    document.querySelector('.xj-admin-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [detail])

  const close = () => { setDetail(null); setDetailId(null) }

  return (
    <div className="xj-admin-page">
      <div className="xj-admin-title-row">
        <div><div className="serif xj-admin-title">解读质检</div><p className="xj-muted">复核排盘结果、解读降级与一致性异常；排队、重试和运行失败请到「Agent 运行」查看。</p></div>
        <div className="xj-admin-title-actions">
          {stamp && <span className="xj-admin-stamp">数据截至 {stamp}</span>}
          <Link className="xj-btn-ghost" to="/admin/sessions">打开运行监控</Link>
          <button className="xj-btn-ghost" onClick={() => load()} disabled={busy}>{busy ? '取数中…' : '刷新'}</button>
        </div>
      </div>

      <form className="xj-admin-filters is-wide" onSubmit={(e) => { e.preventDefault(); load() }}>
        <input className="xj-input" placeholder="搜索账号、问题或卦例 ID" value={filters.search}
          onChange={(e) => setFilters({ ...filters, search: e.target.value })} />
        <select className="xj-input" value={filters.system} onChange={(e) => setFilters({ ...filters, system: e.target.value })}>
          <option value="">全部术数</option>
          {Object.entries(SYSTEMS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select>
        <select className="xj-input" value={filters.quality} onChange={(e) => setFilters({ ...filters, quality: e.target.value })}>
          <option value="">全部质量状态</option>
          <option value="consistent">一致性通过</option>
          <option value="inconsistent">一致性异常</option>
          <option value="stub">降级解读</option>
        </select>
        <button className="xj-btn" disabled={busy}>{busy ? '查询中…' : '查询'}</button>
      </form>

      {err && <div className="xj-err">{err}</div>}
      <div className="xj-admin-table-wrap">
        {/* is-castings 是列宽契约的钩子：product.css 按 nth-child 给这 6 列分配百分比。
            往 thead 里插列、调顺序，必须同时改行渲染与下面的 colSpan，
            否则列宽会静默错位——CSS 不会报错，只会变丑。 */}
        <table className="xj-table xj-admin-table is-castings">
          <thead><tr><th>卦例</th><th>术数 / 盘面</th><th>用户</th><th>所问</th><th>解读质量</th><th>时间</th></tr></thead>
          <tbody>
            {rows?.map((row) => (
              <tr key={row.cast_id} className={detailId === row.cast_id ? 'is-selected' : ''}>
                <td><button className="xj-table-link" onClick={() => open(row.cast_id)}>{row.cast_id.slice(0, 8)}</button></td>
                <td><b>{SYSTEMS[row.system] || row.system}</b><small>{row.chart_name}</small></td>
                <td>{row.user.email}</td>
                {/* 账号与所问拆成两格：挤在一格里时所问只剩半列宽，最该读的那句话反而最窄。
                    拆开之后这一格只装纯文本，两行截断的样式对两张表通用。 */}
                {/* 文字必须包一层：截断样式加在 td 上会把它挤出表格布局，整列的分隔线与选中底色会断掉 */}
                <td className="xj-table-question"><span>{row.question || '（泛断）'}</span></td>
                <td><Quality reading={row.latest} />{row.readings > 1 && <small>{row.readings} 次解读</small>}</td>
                <td className="is-time">{when(row.created_at)}</td>
              </tr>
            ))}
            {/* rows 初始是 null：null?.map 什么都不渲染，null?.length === 0 又是 false，
                于是首次进页面只剩一个光秃秃的表头框。宽屏下它有一千多像素宽，看着像页面坏了。
                出错时不显示这行，否则报错横幅上面永远吊着一句「正在读取」。 */}
            {rows === null && !err && <tr><td colSpan="6" className="xj-empty">正在读取卦例…</td></tr>}
            {rows?.length === 0 && <tr><td colSpan="6" className="xj-empty">没有匹配的卦例。换个关键词，或把筛选条件清空再查一次。</td></tr>}
          </tbody>
        </table>
      </div>

      {detail && (
        <section className="xj-admin-detail">
          <div className="xj-admin-panel-head">
            <div><h2>{SYSTEMS[detail.system] || detail.system} · {detail.cast_id.slice(0, 8)}</h2><p>{detail.user.email} · {when(detail.created_at)}</p></div>
            <button className="xj-btn-ghost" onClick={close}>关闭</button>
          </div>
          <div className="xj-detail-question"><small>所问</small><p>{detail.question || '（泛断）'}</p></div>
          <details className="xj-chart-json">
            <summary>查看确定性盘面快照</summary>
            <pre>{JSON.stringify(detail.chart, null, 2)}</pre>
          </details>
          <div className="xj-reading-review">
            {detail.readings.map((reading, index) => (
              <article key={reading.id}>
                <div><b>第 {index + 1} 次解读</b><Quality reading={reading} /><time>{when(reading.created_at)}</time></div>
                <p>{reading.interpretation}</p>
              </article>
            ))}
            {detail.readings.length === 0 && <div className="xj-empty">该卦例尚无解读</div>}
          </div>
        </section>
      )}
    </div>
  )
}
