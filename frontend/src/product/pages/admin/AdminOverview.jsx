import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CalendarDays,
  CheckCircle2,
  Clock3,
  RefreshCw,
  ScrollText,
  Settings2,
  Users,
} from 'lucide-react'
import { Link } from 'react-router-dom'

import { api } from '../../../core/api.js'

const SYSTEM_LABELS = {
  liuyao: '六爻', meihua: '梅花易数', bazi: '八字', ziwei: '紫微斗数',
  huangli: '黄历', fengshui: '风水', qiufu: '求签', qimen: '奇门遁甲', liuren: '大六壬',
}

const STATUS_LABELS = {
  awaiting_input: '等待用户补充', ready: '等待执行', queued: '排队中', running: '运行中',
  completed: '已完成', failed: '失败', cancelled: '已取消',
}

const GRANULARITY_LABELS = { day: '按日', week: '按周', month: '按月' }
const number = new Intl.NumberFormat('zh-CN')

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

function formatDate(value, includeYear = false) {
  if (!value) return '—'
  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('zh-CN', includeYear
    ? { year: 'numeric', month: 'short', day: 'numeric' }
    : { month: 'numeric', day: 'numeric' })
}

function formatStamp(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function percent(value) {
  return value == null ? '—' : `${(Number(value) * 100).toFixed(Number(value) >= 0.1 ? 1 : 2)}%`
}

function KpiCard({ icon: Icon, label, value, note, tone = '' }) {
  return (
    <article className={`xj-dashboard-kpi ${tone ? `is-${tone}` : ''}`}>
      <div className="xj-dashboard-kpi-head"><span>{label}</span><Icon size={17} aria-hidden="true" /></div>
      <b>{value}</b>
      <small>{note}</small>
    </article>
  )
}

function Panel({ title, subtitle, action, className = '', children }) {
  return (
    <section className={`xj-dashboard-panel ${className}`}>
      <header className="xj-dashboard-panel-head">
        <div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        {action}
      </header>
      {children}
    </section>
  )
}

function TrendChart({ series }) {
  const values = series.flatMap((row) => [row.new_users || 0, row.castings || 0, row.agent_runs || 0])
  const max = Math.max(1, ...values)
  const labelStep = Math.max(1, Math.ceil(series.length / 7))
  if (!series.length) return <div className="xj-dashboard-empty">所选时间内还没有可展示的数据。</div>

  return (
    <div className="xj-trend-wrap">
      <div className="xj-trend-legend" aria-hidden="true">
        <span><i className="is-users" />新增用户</span>
        <span><i className="is-castings" />起卦量</span>
        <span><i className="is-runs" />Agent 运行</span>
      </div>
      <div className="xj-trend-chart" role="img"
        aria-label={`业务趋势，共 ${series.length} 个时间点；展示新增用户、起卦量和 Agent 运行量。`}>
        <div className="xj-trend-axis" aria-hidden="true"><span>{number.format(max)}</span><span>0</span></div>
        <div className="xj-trend-scroll">
          <div className="xj-trend-grid">
            {series.map((row, index) => {
              const label = formatDate(row.period_start)
              const details = `${label}：新增用户 ${row.new_users || 0}，起卦 ${row.castings || 0}，Agent 运行 ${row.agent_runs || 0}`
              return (
                <div className="xj-trend-bucket" key={`${row.period_start}-${index}`} title={details}>
                  <div className="xj-trend-bars" aria-hidden="true">
                    <i className="is-users" style={{ height: `${(row.new_users || 0) / max * 100}%` }} />
                    <i className="is-castings" style={{ height: `${(row.castings || 0) / max * 100}%` }} />
                    <i className="is-runs" style={{ height: `${(row.agent_runs || 0) / max * 100}%` }} />
                  </div>
                  <span>{index % labelStep === 0 || index === series.length - 1 ? label : ''}</span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <details className="xj-trend-data">
        <summary>查看趋势数据表</summary>
        <div>
          <table>
            <thead><tr><th>日期</th><th>新增用户</th><th>起卦量</th><th>Agent 运行</th></tr></thead>
            <tbody>{series.map((row) => (
              <tr key={`table-${row.period_start}`}>
                <td>{formatDate(row.period_start, true)}</td>
                <td>{number.format(row.new_users || 0)}</td>
                <td>{number.format(row.castings || 0)}</td>
                <td>{number.format(row.agent_runs || 0)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

function ShareList({ rows = [], labels = {}, empty = '暂无数据' }) {
  const max = Math.max(1, ...rows.map((row) => row.count || 0))
  if (!rows.length) return <div className="xj-dashboard-empty">{empty}</div>
  return (
    <div className="xj-share-list">
      {rows.map((row) => (
        <div className="xj-share-row" key={row.key}>
          <span>{labels[row.key] || row.key}</span>
          <i aria-hidden="true"><em style={{ width: `${(row.count || 0) / max * 100}%` }} /></i>
          <b>{number.format(row.count || 0)}</b>
          <small>{percent(row.share || 0)}</small>
        </div>
      ))}
    </div>
  )
}

function HealthRow({ label, ready, detail, href, state }) {
  const stateLabel = state || (ready ? '正常' : (href ? '需配置' : '异常'))
  const content = <>
    <span className={`xj-health-icon ${ready ? 'is-ready' : 'is-warning'}`}>
      {ready ? <CheckCircle2 size={17} /> : <AlertTriangle size={17} />}
    </span>
    <div><b>{label}</b><small>{detail || (ready ? '运行正常' : '需要处理')}</small></div>
    <span className={`xj-health-state ${ready ? 'is-ready' : 'is-warning'}`}>{stateLabel}</span>
    {href && <ArrowRight size={15} aria-hidden="true" />}
  </>
  return href ? <Link className="xj-health-row" to={href}>{content}</Link> : <div className="xj-health-row">{content}</div>
}

function ConfigRow({ label, configured, detail, href }) {
  return (
    <Link className="xj-config-row" to={href}>
      <span className={`xj-config-dot ${configured ? 'is-ready' : 'is-warning'}`} />
      <div><b>{label}</b><small>{detail}</small></div>
      <span>{configured ? '已完成' : '去配置'}</span>
      <ArrowRight size={15} aria-hidden="true" />
    </Link>
  )
}

export default function AdminOverview() {
  const initialRange = useMemo(() => rangeFor(30), [])
  const [filters, setFilters] = useState({ ...initialRange, granularity: 'day' })
  const [draft, setDraft] = useState({ ...initialRange, granularity: 'day' })
  const [activePreset, setActivePreset] = useState('30')
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [filterErr, setFilterErr] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const next = await api.adminDashboard(filters)
      setData(next)
      setErr('')
    } catch (error) {
      setErr(error.message || '运营数据暂时无法读取，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }, [filters])

  useEffect(() => { load() }, [load])

  const applyPreset = (days) => {
    const next = { ...rangeFor(days), granularity: days >= 90 ? 'week' : 'day' }
    setDraft(next); setFilters(next); setFilterErr(''); setActivePreset(String(days))
  }

  const applyCustom = (event) => {
    event.preventDefault()
    if (!draft.start || !draft.end) { setFilterErr('请选择完整的开始和结束日期。'); return }
    if (draft.start > draft.end) { setFilterErr('开始日期不能晚于结束日期。'); return }
    const days = Math.floor((new Date(`${draft.end}T00:00:00`) - new Date(`${draft.start}T00:00:00`)) / 86400000) + 1
    if (days > 366) { setFilterErr('单次最多查看 366 天，请缩短时间范围。'); return }
    setFilterErr(''); setActivePreset('custom'); setFilters(draft)
  }

  if (err && !data) {
    return <div className="xj-admin-page"><div className="xj-err">{err}</div><button className="xj-btn-ghost" onClick={load}>重新加载</button></div>
  }

  const summary = data?.summary || {}
  const quality = data?.quality || {}
  const breakdowns = data?.breakdowns || {}
  const health = data?.health || {}
  const services = health.services || health
  const queue = health.turn_queue || {}
  const config = data?.config_status || {}
  const period = data?.period || filters
  const rangeLabel = `${formatDate(period.start, true)} – ${formatDate(period.end, true)}`
  const failures = Number(summary.agent_failed || 0)
  const stale = Number(queue.stale_running || 0)
  const queued = Number(queue.queued || 0)
  const inconsistent = Number(quality.inconsistent || 0)
  const attentionCount = failures + stale + inconsistent
  const agentConfig = config.agent || {}
  const embeddingConfig = config.embeddings || {}
  const wechatConfig = config.wechat || {}
  const smsConfig = config.sms || {}
  const smsProvider = String(smsConfig.provider || '').toLowerCase()
  const smsProductionReady = !!smsConfig.configured
    && !smsConfig.skip_verify
    && !['dev', 'mock', 'fake', 'noop'].includes(smsProvider)
  const sourceLabel = data?.meta?.source === 'transactional_database'
    ? '业务主库'
    : (data?.meta?.source || data?.meta?.sources?.join?.('、') || '业务主库实时聚合')
  const freshnessLabel = data?.meta?.freshness === 'live'
    ? '每次打开或手动刷新时重新计算'
    : (data?.meta?.freshness || '每次打开或手动刷新时重新计算')
  const runHref = (status = '') => {
    const query = new URLSearchParams({ start: period.start, end: period.end })
    if (status) query.set('status', status)
    return `/admin/sessions?${query}`
  }

  return (
    <div className="xj-admin-page xj-dashboard-page">
      <div className="xj-admin-title-row xj-dashboard-title-row">
        <div>
          <div className="serif xj-admin-title">运营总览</div>
          <p className="xj-muted">先看业务变化，再处理运行异常；本页所有指标使用同一时间范围。</p>
        </div>
        <button className="xj-btn-ghost xj-dashboard-refresh" onClick={load} disabled={busy}>
          <RefreshCw size={15} className={busy ? 'is-spinning' : ''} aria-hidden="true" />
          {busy ? '更新中…' : '刷新数据'}
        </button>
      </div>

      <form className="xj-dashboard-toolbar" onSubmit={applyCustom}>
        <div className="xj-dashboard-presets" aria-label="快捷时间范围">
          {[['1', '今天'], ['7', '近 7 天'], ['30', '近 30 天'], ['90', '近 90 天']].map(([days, label]) => (
            <button type="button" aria-pressed={activePreset === days} className={activePreset === days ? 'active' : ''}
              key={days} onClick={() => applyPreset(Number(days))}>{label}</button>
          ))}
        </div>
        <div className="xj-dashboard-date-fields">
          <CalendarDays size={16} aria-hidden="true" />
          <label><span>开始日期</span><input type="date" value={draft.start}
            onChange={(event) => { setDraft({ ...draft, start: event.target.value }); setActivePreset('custom') }} /></label>
          <span className="xj-dashboard-date-sep">至</span>
          <label><span>结束日期</span><input type="date" value={draft.end}
            onChange={(event) => { setDraft({ ...draft, end: event.target.value }); setActivePreset('custom') }} /></label>
          <label className="xj-dashboard-grain"><span>统计粒度</span><select value={draft.granularity}
            onChange={(event) => { setDraft({ ...draft, granularity: event.target.value }); setActivePreset('custom') }}>
            <option value="day">按日</option><option value="week">按周</option><option value="month">按月</option>
          </select></label>
          <button className="xj-btn" disabled={busy}>应用</button>
        </div>
        {filterErr && <div className="xj-err" role="alert">{filterErr}</div>}
      </form>

      <div className="xj-dashboard-context">
        <span>{rangeLabel} · {GRANULARITY_LABELS[period.granularity] || period.granularity}</span>
        <span>数据生成于 {formatStamp(data?.generated_at)}{period.timezone ? ` · ${period.timezone}` : ''}</span>
      </div>
      {err && <div className="xj-err" role="alert">刷新未成功，当前仍显示上一次数据：{err}</div>}

      <section className={`xj-dashboard-kpis ${busy && data ? 'is-loading' : ''}`} aria-label="核心指标">
        <KpiCard icon={Users} label="新增用户" value={number.format(summary.new_users || 0)} note="所选时间内完成注册" />
        <KpiCard icon={Activity} label="活跃用户" value={number.format(summary.active_users || 0)} note="所选时间内有实际使用" />
        <KpiCard icon={ScrollText} label="起卦量" value={number.format(summary.castings || 0)} note="所选时间内创建的卦例" />
        <KpiCard icon={CheckCircle2} label="完成会话" value={number.format(summary.completed_conversations || 0)} note="已形成完整结果的会话" />
        <KpiCard icon={Bot} label="Agent 成功率" value={percent(summary.agent_success_rate)} note="完成 ÷（完成 + 失败）"
          tone={summary.agent_success_rate != null && summary.agent_success_rate < 0.95 ? 'warning' : 'good'} />
        <KpiCard icon={AlertTriangle} label="失败运行" value={number.format(failures)} note="建议优先查看失败原因" tone={failures ? 'danger' : 'good'} />
      </section>

      <div className="xj-dashboard-primary-grid">
        <Panel className="is-trend" title="业务趋势" subtitle={`${rangeLabel}，${GRANULARITY_LABELS[period.granularity] || '按日'}汇总`}>
          <TrendChart series={data?.series || []} />
        </Panel>
        <Panel className="is-attention" title="待处理事项" subtitle="按影响优先级汇总，不用逐页寻找"
          action={<span className={`xj-dashboard-count ${attentionCount ? 'is-warning' : 'is-ready'}`}>{attentionCount} 条待看</span>}>
          <div className="xj-attention-list">
            <Link to={runHref('failed')}>
              <span className={failures ? 'is-danger' : 'is-ready'}><AlertTriangle size={17} /></span>
              <div><b>失败运行</b><small>{failures ? '查看错误原因与最后一步' : '所选时间内没有失败'}</small></div>
              <strong>{number.format(failures)}</strong><ArrowRight size={15} />
            </Link>
            <Link to={runHref('running')}>
              <span className={stale ? 'is-warning' : 'is-ready'}><Clock3 size={17} /></span>
              <div><b>长时间未完成</b><small>{stale ? '可能卡住，需要确认运行状态' : '没有发现长时间运行'}</small></div>
              <strong>{number.format(stale)}</strong><ArrowRight size={15} />
            </Link>
            <Link to="/admin/castings?quality=inconsistent">
              <span className={inconsistent ? 'is-warning' : 'is-ready'}><ScrollText size={17} /></span>
              <div><b>盘面一致性异常</b><small>{inconsistent ? '复核盘面事实与解读' : '已检查内容未发现异常'}</small></div>
              <strong>{number.format(inconsistent)}</strong><ArrowRight size={15} />
            </Link>
          </div>
          <div className="xj-queue-note">当前排队 {number.format(queued)} · 运行中 {number.format(queue.running || 0)}</div>
        </Panel>
      </div>

      <div className="xj-dashboard-secondary-grid">
        <Panel title="术数使用分布" subtitle="所选时间内的起卦量与占比"
          action={<Link to="/admin/castings">查看质检 <ArrowRight size={14} /></Link>}>
          <ShareList rows={breakdowns.systems || []} labels={SYSTEM_LABELS} empty="所选时间内暂无卦例" />
        </Panel>
        <Panel title="Agent 运行状态" subtitle="所选时间内各状态的运行数量"
          action={<Link to={runHref()}>运行明细 <ArrowRight size={14} /></Link>}>
          <ShareList rows={breakdowns.agent_statuses || []} labels={STATUS_LABELS} empty="所选时间内暂无运行" />
        </Panel>
        <Panel title="服务健康" subtitle="当前配置与任务队列状态，不受时间筛选影响">
          <div className="xj-health-list">
            <HealthRow label="排盘引擎" ready={services.deterministic_engine?.ready}
              detail={services.deterministic_engine?.detail || `${services.deterministic_engine?.engines?.length || 0} 个引擎可用`} />
            <HealthRow label="Agent 服务" ready={services.agent?.ready}
              state={services.agent?.ready ? '正常' : (agentConfig.configured ? '异常' : '需配置')}
              detail={services.agent?.detail || services.agent?.model || '尚未配置'} href="/admin/harness" />
            <HealthRow label="知识检索" ready={services.embeddings?.ready}
              state={services.embeddings?.ready ? '正常' : (embeddingConfig.configured ? '异常' : '需配置')}
              detail={services.embeddings?.detail || services.embeddings?.model || '尚未配置'} href="/admin/kb/settings" />
          </div>
        </Panel>
      </div>

      <section className="xj-dashboard-config-zone">
        <header>
          <div className="xj-dashboard-config-icon"><Settings2 size={19} aria-hidden="true" /></div>
          <div><h2>系统配置</h2><p>连接、密钥与通道集中在这里维护，与日常运营数据分开。</p></div>
        </header>
        <div className="xj-dashboard-config-grid">
          <ConfigRow label="Agent 与模型" configured={agentConfig.configured ?? services.agent?.ready}
            detail={agentConfig.model || services.agent?.model || '配置模型与服务连接'} href="/admin/harness" />
          <ConfigRow label="知识索引" configured={embeddingConfig.configured ?? services.embeddings?.ready}
            detail={embeddingConfig.model || services.embeddings?.model || '配置向量模型与索引'} href="/admin/kb/settings" />
          <ConfigRow label="微信登录" configured={wechatConfig.configured}
            detail={wechatConfig.configured ? (wechatConfig.enabled ? '通道已启用' : '已配置，当前停用') : '配置登录回调与密钥'} href="/admin/channels" />
          <ConfigRow label="短信登录" configured={smsProductionReady}
            detail={smsConfig.skip_verify || ['dev', 'mock', 'fake', 'noop'].includes(smsProvider)
              ? '当前为开发旁路，不可用于正式环境'
              : smsConfig.configured
                ? (smsConfig.enabled ? `${smsConfig.provider || '短信'}通道已启用` : '已配置，当前停用')
                : '配置短信服务与模板'} href="/admin/channels" />
        </div>
      </section>

      <details className="xj-dashboard-meta">
        <summary>查看指标口径与数据来源</summary>
        <div>
          <p><b>数据来源：</b>{sourceLabel}</p>
          <p><b>刷新方式：</b>{freshnessLabel}</p>
          <p><b>时间口径：</b>{period.timezone || '系统时区'}，开始与结束日期均包含在统计范围内。</p>
          <p><b>成功率：</b>已完成运行 ÷（已完成运行 + 失败运行）；排队、运行中与取消不计入分母。</p>
          <p><b>一致率：</b>仅反映关键盘面事实检查，不等同于完整解读质量评分。</p>
        </div>
      </details>
    </div>
  )
}
