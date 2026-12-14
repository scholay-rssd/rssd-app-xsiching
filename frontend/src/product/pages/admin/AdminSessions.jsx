import { useCallback, useEffect, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'

import { api } from '../../../core/api.js'

const STATUS_LABELS = {
  queued: '排队中',
  running: '运行中',
  completed: '已完成',
  failed: '失败',
}

const EVENT_LABELS = {
  start: '开始处理',
  trace: '执行步骤',
  ritual: '交互步骤',
  card: '生成结果卡片',
  say: '输出回复',
  ask: '等待用户补充',
  choices: '提供选择项',
  meta: '更新运行状态',
  done: '处理完成',
  error: '运行失败',
}

function dayKey(date) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function rangeFor(days) {
  const end = new Date()
  const start = new Date(end)
  start.setDate(start.getDate() - Math.max(0, days - 1))
  return { start: dayKey(start), end: dayKey(end) }
}

function initialFilters(params) {
  const fallback = rangeFor(7)
  const start = params.get('start') || fallback.start
  const end = params.get('end') || fallback.end
  const status = STATUS_LABELS[params.get('status')] ? params.get('status') : ''
  return { start, end, search: params.get('search') || '', status }
}

const when = (value) => value
  ? new Date(value)
    .toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .replace(/\//g, '-')
  : '—'

function elapsed(start, end) {
  if (!start) return '尚未开始'
  const milliseconds = new Date(end || Date.now()).getTime() - new Date(start).getTime()
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '—'
  const seconds = Math.max(1, Math.round(milliseconds / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`
}

function effectiveStatus(row) {
  return row.is_stale ? 'stale' : row.status
}

function statusLabel(row) {
  return row.is_stale ? '运行超时' : (STATUS_LABELS[row.status] || row.status)
}

export default function AdminSessions() {
  const [params, setParams] = useSearchParams()
  const [initial] = useState(() => initialFilters(params))
  const [filters, setFilters] = useState(initial)
  const [draft, setDraft] = useState(initial)
  const [activePreset, setActivePreset] = useState(params.has('start') || params.has('end') ? 'custom' : '7')
  const [rows, setRows] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailId, setDetailId] = useState(null)
  const [stamp, setStamp] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [filterErr, setFilterErr] = useState('')

  const load = useCallback(async () => {
    setBusy(true)
    setErr('')
    setDetail(null)
    setDetailId(null)
    try {
      setRows(await api.adminAgentTurns(filters))
      setStamp(new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))
    } catch (error) {
      setErr(error.message || '运行记录暂时无法读取，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }, [filters])

  useEffect(() => { load() }, [load])

  const updateUrl = (next) => {
    const nextParams = new URLSearchParams(params)
    for (const key of ['start', 'end', 'search', 'status']) {
      if (next[key]) nextParams.set(key, next[key])
      else nextParams.delete(key)
    }
    setParams(nextParams, { replace: true })
  }

  const apply = (event) => {
    event.preventDefault()
    if (!draft.start || !draft.end) { setFilterErr('请选择完整的开始和结束日期。'); return }
    if (draft.start > draft.end) { setFilterErr('开始日期不能晚于结束日期。'); return }
    const days = Math.floor((new Date(`${draft.end}T00:00:00`) - new Date(`${draft.start}T00:00:00`)) / 86400000) + 1
    if (days > 366) { setFilterErr('单次最多查看 366 天，请缩短时间范围。'); return }
    setFilterErr('')
    setFilters(draft)
    updateUrl(draft)
  }

  const applyPreset = (days) => {
    const next = { ...draft, ...rangeFor(days) }
    setDraft(next)
    setFilters(next)
    setFilterErr('')
    setActivePreset(String(days))
    updateUrl(next)
  }

  const open = async (id) => {
    setErr('')
    try {
      setDetail(await api.adminAgentTurn(id))
      setDetailId(id)
    } catch (error) {
      setErr(error.message || '运行详情暂时无法读取，请稍后重试。')
    }
  }

  useEffect(() => {
    if (!detail) return
    document.querySelector('.xj-admin-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [detail])

  const close = () => { setDetail(null); setDetailId(null) }

  return (
    <div className="xj-admin-page xj-agent-runs-page">
      <div className="xj-admin-title-row">
        <div>
          <div className="serif xj-admin-title">Agent 运行监控</div>
          <p className="xj-muted">监控每条用户请求的排队、处理、重试与失败；排盘和解读内容请到「解读质检」复核。</p>
        </div>
        <div className="xj-admin-title-actions">
          {stamp && <span className="xj-admin-stamp">数据截至 {stamp}</span>}
          <Link className="xj-btn-ghost" to="/admin/castings">打开解读质检</Link>
          <button type="button" className="xj-btn-ghost" onClick={load} disabled={busy}>{busy ? '取数中…' : '刷新'}</button>
        </div>
      </div>

      <form className="xj-dashboard-toolbar xj-agent-toolbar" onSubmit={apply}>
        <div className="xj-dashboard-presets" aria-label="快捷时间范围">
          {[[1, '今天'], [7, '近 7 天'], [30, '近 30 天'], [90, '近 90 天']].map(([days, label]) => (
            <button type="button" aria-pressed={activePreset === String(days)} className={activePreset === String(days) ? 'active' : ''}
              key={days} onClick={() => applyPreset(days)}>{label}</button>
          ))}
        </div>
        <div className="xj-dashboard-date-fields">
          <CalendarDays size={16} aria-hidden="true" />
          <label><span>开始日期</span><input type="date" value={draft.start}
            onChange={(event) => { setDraft({ ...draft, start: event.target.value }); setActivePreset('custom') }} /></label>
          <span className="xj-dashboard-date-sep">至</span>
          <label><span>结束日期</span><input type="date" value={draft.end}
            onChange={(event) => { setDraft({ ...draft, end: event.target.value }); setActivePreset('custom') }} /></label>
        </div>
        <div className="xj-admin-filters xj-agent-query-fields">
          <input
            className="xj-input"
            aria-label="搜索运行记录"
            placeholder="搜索账号、用户请求、对话或运行 ID"
            value={draft.search}
            onChange={(event) => setDraft({ ...draft, search: event.target.value })}
          />
          <select
            className="xj-input"
            aria-label="运行状态"
            value={draft.status}
            onChange={(event) => setDraft({ ...draft, status: event.target.value })}
          >
            <option value="">全部状态</option>
            {Object.entries(STATUS_LABELS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
          <button className="xj-btn" disabled={busy}>{busy ? '查询中…' : '应用筛选'}</button>
        </div>
        {filterErr && <div className="xj-err" role="alert">{filterErr}</div>}
      </form>

      {err && <div className="xj-err" role="alert">{err}</div>}
      <div className="xj-admin-table-wrap">
        <table className="xj-table xj-admin-table is-runs">
          <thead>
            <tr>
              <th>运行 / 用户</th>
              <th>用户请求</th>
              <th>所属对话</th>
              <th>状态</th>
              <th>处理记录</th>
              <th>开始时间</th>
              <th>耗时 / 更新</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((row) => (
              <tr key={row.run_id} className={detailId === row.run_id ? 'is-selected' : ''}>
                <td>
                  <button type="button" className="xj-table-link" onClick={() => open(row.run_id)}>{row.run_id.slice(0, 8)}</button>
                  <small>{row.user.email}</small>
                </td>
                <td className="xj-table-question"><span>{row.question || '（没有可显示的用户请求）'}</span></td>
                <td><span>{row.conversation_title || '未命名对话'}</span></td>
                <td><span className={`xj-phase is-${effectiveStatus(row)}`}>{statusLabel(row)}</span></td>
                <td>{row.attempts || 0} 次尝试<small>{row.event_count || 0} 个事件</small></td>
                <td className="is-time">{when(row.started_at || row.created_at)}</td>
                <td>{elapsed(row.started_at, row.completed_at || row.updated_at)}<small>更新 {when(row.updated_at)}</small></td>
              </tr>
            ))}
            {rows === null && !err && <tr><td colSpan="7" className="xj-empty">正在读取运行记录…</td></tr>}
            {rows?.length === 0 && <tr><td colSpan="7" className="xj-empty">所选时间和筛选条件下没有运行记录。</td></tr>}
          </tbody>
        </table>
      </div>

      {detail && <RunDetail detail={detail} onClose={close} />}
    </div>
  )
}

function RunDetail({ detail, onClose }) {
  return (
    <section className="xj-admin-detail">
      <div className="xj-admin-panel-head">
        <div><h2>运行 {detail.run_id.slice(0, 8)}</h2><p>{detail.user.email} · {detail.conversation_title || '未命名对话'}</p></div>
        <button type="button" className="xj-btn-ghost" onClick={onClose}>关闭</button>
      </div>
      <div className="xj-detail-meta">
        <span>状态 <b>{statusLabel(detail)}</b></span>
        <span>尝试次数 <b>{detail.attempts || 0}</b></span>
        <span>事件数量 <b>{detail.event_count ?? detail.events?.length ?? 0}</b></span>
        <span>开始时间 <b>{when(detail.started_at || detail.created_at)}</b></span>
        <span>处理耗时 <b>{elapsed(detail.started_at, detail.completed_at || detail.updated_at)}</b></span>
        {detail.status === 'running' && detail.lease_until && <span>本次处理有效至 <b>{when(detail.lease_until)}</b></span>}
      </div>
      <div className="xj-detail-question"><small>用户请求</small><p>{detail.question || '（没有可显示的用户请求）'}</p></div>
      {detail.error && <div className="xj-err"><b>失败原因：</b>{detail.error}</div>}

      <div className="xj-agent-trace-grid is-single">
        <Trace rows={detail.events || []} />
      </div>
    </section>
  )
}

function Trace({ rows }) {
  return (
    <div className="xj-agent-trace">
      <h3 className="serif">运行事件</h3>
      <div>
        {rows.map((row) => (
          <article key={row.seq} className={row.type === 'error' ? 'is-failed' : ''}>
            <span>{row.seq}</span>
            <div>
              <b>{EVENT_LABELS[row.type] || '运行事件'}</b>
              <small>{when(row.created_at)}</small>
              {row.summary && <p>{row.summary}</p>}
            </div>
          </article>
        ))}
        {!rows.length && <div className="xj-empty">该运行尚未产生可查看的事件。</div>}
      </div>
    </div>
  )
}
