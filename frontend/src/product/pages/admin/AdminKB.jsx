import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { api, requestJson } from '../../../core/api.js'

const SYSTEM_LABELS = {
  general: '通用',
  liuyao: '六爻',
  meihua: '梅花',
  bazi: '八字',
  ziwei: '紫微',
  huangli: '黄历',
}

const TABS = [
  ['documents', '策展文档'],
  ['structured', '结构化数据'],
  ['chunks', '向量切块'],
]

const bytes = (n = 0) => n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`

// 后端拒绝保存时把可读原因写在 detail 里（可能是一句话，也可能是带 message 的对象）：
// 原样显示给管理员，不要塌成一句通用「保存失败」。
const saveError = (e) => {
  const detail = e?.data?.detail
  const text = (typeof detail === 'string' && detail)
    || detail?.message || detail?.reason || e?.message || '保存未成功，请稍后重试。'
  // 409 = 后端拦下了会顶掉原密钥的这次写入。后端的原话面向运维，这里补一句本页的下一步动作。
  return e?.status === 409 ? `${text}（在本页要覆盖，请勾选替换确认后再保存。）` : String(text)
}

function CollectionTags({ collections = {} }) {
  return (
    <div className="xj-kb-tags">
      {Object.entries(collections).slice(0, 8).map(([key, count]) => <span key={key}>{key} · {count}</span>)}
    </div>
  )
}

export default function AdminKB() {
  const { pathname } = useLocation()
  const settingsRoute = pathname.endsWith('/settings')
  const [tab, setTab] = useState(settingsRoute ? 'settings' : 'documents')
  const [cfg, setCfg] = useState(null)
  const [form, setForm] = useState({ enabled: false, base_url: '', model: '', api_key: '' })
  const [stats, setStats] = useState({ chunks: 0 })
  const [documents, setDocuments] = useState([])
  const [datasets, setDatasets] = useState([])
  const [chunks, setChunks] = useState({ total: 0, offset: 0, limit: 30, sources: [], items: [] })
  const [chunkFilters, setChunkFilters] = useState({ search: '', system: '', source: '' })
  const [selected, setSelected] = useState(null)
  const [replaceKey, setReplaceKey] = useState(false) // 取不出密钥时，是否已确认放弃库里那一把
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [stamp, setStamp] = useState('') // 这几个数字是什么时候取的
  const [refreshing, setRefreshing] = useState(false)

  const loadSummary = async () => {
    try {
      const [config, stat, docs, structured] = await Promise.all([
        api.getEmbeddings(), api.kbStats(), api.kbDocuments(), api.kbStructured(),
      ])
      setCfg(config)
      setForm({ enabled: config.enabled, base_url: config.base_url, model: config.model, api_key: '' })
      setReplaceKey(false)
      setStats(stat)
      setDocuments(docs.documents)
      setDatasets(structured.datasets)
      setStamp(new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))
    } catch (e) { setErr(e.message) }
  }

  // 顶上那三个数字只在进页面时取过一次。别人刚导入文档、或索引在后台跑完，
  // 这里看到的还是旧数，界面上却看不出来 —— 所以标明取数时刻，并给一个重取的口子。
  // 只重取概览，不动已经打开的预览和切块筛选结果：那是管理员自己翻到的位置。
  const refresh = async () => {
    setRefreshing(true)
    await loadSummary()
    setRefreshing(false)
  }

  const loadChunks = async (filters = chunkFilters, offset = 0) => {
    try { setChunks(await api.kbChunks({ ...filters, offset, limit: 30 })) }
    catch (e) { setErr(e.message) }
  }

  useEffect(() => {
    loadSummary()
    loadChunks({ search: '', system: '', source: '' }, 0)
  }, [])

  useEffect(() => {
    setTab(settingsRoute ? 'settings' : 'documents')
    setSelected(null)
    setErr('')
    setMsg('')
    setReplaceKey(false)
  }, [settingsRoute])

  const set = (key) => (e) => setForm({
    ...form,
    [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
  })

  const broken = !!cfg?.api_key_broken
  const locked = broken && !replaceKey // 未显式确认前不提交新密钥，其余索引配置照常可改

  const save = async (e) => {
    e.preventDefault(); setBusy(true); setMsg(''); setErr('')
    try {
      const patch = { enabled: form.enabled, base_url: form.base_url, model: form.model }
      if (form.api_key && !locked) patch.api_key = form.api_key
      const overwrite = broken && !!patch.api_key
      // 覆盖出路是后端的 force 开关，走 query 而不在请求体里，因此这一路不经 api.setEmbeddings
      if (overwrite) await requestJson('/api/admin/embeddings?force=true', { method: 'PUT', body: patch })
      else await api.setEmbeddings(patch)
      await loadSummary()
      setMsg(overwrite ? '新密钥已保存，库里原来那把已被替换。' : '索引配置已保存。')
    } catch (e2) {
      setErr(saveError(e2))
      // 被 409 拦下往往是界面状态已过时（保存前服务换过环境变量）：只重取状态、不动已填内容，
      // 好让替换确认露出来
      if (e2?.status === 409) await api.getEmbeddings().then(setCfg).catch(() => {})
    } finally { setBusy(false) }
  }

  const reindex = async () => {
    setBusy(true); setMsg(''); setErr('')
    try {
      const result = await api.kbReindex()
      setMsg(`已重建索引：${result.files} 篇，${result.chunks} 块。`)
      await Promise.all([loadSummary(), loadChunks(chunkFilters, 0)])
    } catch (e2) { setErr(e2.message) } finally { setBusy(false) }
  }

  const openDocument = async (source) => {
    setBusy(true); setErr('')
    try { setSelected({ type: 'document', value: await api.kbDocument(source) }) }
    catch (e) { setErr(e.message) } finally { setBusy(false) }
  }

  const openDataset = async (name) => {
    setBusy(true); setErr('')
    try { setSelected({ type: 'structured', value: await api.kbStructuredDetail(name) }) }
    catch (e) { setErr(e.message) } finally { setBusy(false) }
  }

  // 切换标签页时撤销替换确认：这个勾选是一次性的破坏性授权，不该在离开页面后仍然生效
  const changeTab = (next) => { setTab(next); setSelected(null); setErr(''); setMsg(''); setReplaceKey(false) }
  const searchChunks = (e) => { e.preventDefault(); setSelected(null); loadChunks(chunkFilters, 0) }

  return (
    <div className="xj-admin-page">
      <div className="xj-admin-title-row">
        <div>
          <div className="serif xj-admin-title">{settingsRoute ? '知识索引配置' : '知识库'}</div>
          <p className="xj-muted">{settingsRoute
            ? '维护向量模型连接与索引重建；内容查看和质检请前往运营区的知识库。'
            : '查看原始策展内容、确定性事实数据与模型实际检索的向量切块。'}</p>
        </div>
        <div className="xj-admin-title-actions">
          {stamp && <span className="xj-admin-stamp">数据截至 {stamp}</span>}
          <button className="xj-btn-ghost" onClick={refresh} disabled={refreshing}>{refreshing ? '取数中…' : '刷新'}</button>
        </div>
      </div>

      {!settingsRoute && <div className="xj-kb-summary-grid">
        <div><b>{documents.length}</b><span>策展文档</span><small>{documents.reduce((n, d) => n + d.characters, 0).toLocaleString()} 字符</small></div>
        <div><b>{datasets.length}</b><span>结构化数据集</span><small>术数引擎事实源</small></div>
        <div><b>{stats.chunks || 0}</b><span>向量切块</span><small>{cfg?.enabled ? `模型 ${cfg.model || '—'}` : '向量检索未启用'}</small></div>
      </div>}

      {/* 密钥取不出时索引与检索都会失败，提示放在标签页之外，任何标签页都能看到 */}
      {broken && (
        <section className="xj-admin-callout">
          <div>
            <b>索引服务的密钥还在库里，只是这台服务现在取不出来</b>
            <span>
              服务启动时拿到的 <code>PROFILE_ENCRYPTION_KEY</code> 与当初保存密钥时的那一份不一致（被换过，或这次没注入）。
              把它恢复成原值后重启服务，密钥即自动恢复可用，无需重填；在此之前重建索引会失败。
            </span>
            <span>
              此刻直接在「索引配置」里填一把新密钥保存，会把库里原来那把顶掉；之后即使把 <code>PROFILE_ENCRYPTION_KEY</code> 换回原值，也再取不回来。
              请先恢复环境变量；只有确认原密钥不再需要时，才勾选替换确认。
            </span>
          </div>
        </section>
      )}

      {!settingsRoute && <nav className="xj-kb-tabs" aria-label="知识库分类">
        {TABS.map(([key, label]) => (
          <button className={tab === key ? 'active' : ''} key={key} onClick={() => changeTab(key)}>{label}</button>
        ))}
      </nav>}

      {err && <div className="xj-err">{err}</div>}
      {msg && <div className="xj-ok-msg">{msg}</div>}

      {tab === 'documents' && (
        <div className="xj-kb-browser">
          <section className="xj-kb-list">
            {documents.map((doc) => (
              <button key={doc.source} className={selected?.value?.source === doc.source ? 'active' : ''}
                onClick={() => openDocument(doc.source)}>
                <div><b>{doc.title}</b><span>{SYSTEM_LABELS[doc.system] || doc.system}</span></div>
                <p>{doc.source}</p>
                <small>{doc.characters.toLocaleString()} 字符 · {doc.indexed_chunks} 个切块</small>
              </button>
            ))}
          </section>
          <KnowledgePreview selected={selected} busy={busy} empty="选择左侧文档查看完整原文" />
        </div>
      )}

      {tab === 'structured' && (
        <>
          <div className="xj-admin-filters is-wide">
            <p>
              六十四卦纳甲、八字规则、紫微星表这些排盘要用的表，全部存在数据库里，
              排盘就按这里的内容算。要改内容随新版本发布。
            </p>
          </div>
          <div className="xj-kb-browser">
            <section className="xj-kb-list">
              {datasets.map((dataset) => (
                <button key={dataset.name} className={selected?.value?.name === dataset.name ? 'active' : ''}
                  onClick={() => openDataset(dataset.name)}>
                  <div><b>{dataset.title}</b><span>{bytes(dataset.bytes)}</span></div>
                  <p>{dataset.name}{dataset.origin === 'file' ? ' · 尚未存入' : ''}</p>
                  <CollectionTags collections={dataset.collections} />
                </button>
              ))}
            </section>
            <KnowledgePreview selected={selected} busy={busy} empty="选择左侧数据集查看完整数据" />
          </div>
        </>
      )}

      {tab === 'chunks' && (
        <>
          <form className="xj-admin-filters is-wide" onSubmit={searchChunks}>
            <input className="xj-input" placeholder="搜索标题、正文或来源" value={chunkFilters.search}
              onChange={(e) => setChunkFilters({ ...chunkFilters, search: e.target.value })} />
            <select className="xj-input" value={chunkFilters.system}
              onChange={(e) => setChunkFilters({ ...chunkFilters, system: e.target.value })}>
              <option value="">全部体系</option>
              {Object.entries(SYSTEM_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <select className="xj-input" value={chunkFilters.source}
              onChange={(e) => setChunkFilters({ ...chunkFilters, source: e.target.value })}>
              <option value="">全部来源</option>
              {chunks.sources.map((source) => <option key={source} value={source}>{source}</option>)}
            </select>
            <button className="xj-btn">筛选</button>
          </form>
          <div className="xj-kb-browser">
            <section className="xj-kb-list">
              {chunks.items.map((chunk) => (
                <button key={chunk.id} className={selected?.value?.id === chunk.id ? 'active' : ''}
                  onClick={() => setSelected({ type: 'chunk', value: chunk })}>
                  <div><b>{chunk.title || '未命名段落'}</b><span>{SYSTEM_LABELS[chunk.system] || chunk.system}</span></div>
                  <p>{chunk.text.slice(0, 100)}{chunk.text.length > 100 ? '…' : ''}</p>
                  <small>{chunk.source} · {chunk.characters} 字 · {chunk.embedding_dimensions} 维</small>
                </button>
              ))}
              {chunks.total === 0 && <div className="xj-empty">暂无向量切块。配置向量模型后点击“重建索引”。</div>}
              {chunks.total > chunks.limit && (
                <div className="xj-kb-pagination">
                  <button disabled={chunks.offset === 0} onClick={() => loadChunks(chunkFilters, Math.max(0, chunks.offset - chunks.limit))}>上一页</button>
                  <span>{chunks.offset + 1}–{Math.min(chunks.total, chunks.offset + chunks.limit)} / {chunks.total}</span>
                  <button disabled={chunks.offset + chunks.limit >= chunks.total}
                    onClick={() => loadChunks(chunkFilters, chunks.offset + chunks.limit)}>下一页</button>
                </div>
              )}
            </section>
            <KnowledgePreview selected={selected} busy={false} empty="选择左侧切块查看检索内容" />
          </div>
        </>
      )}

      {tab === 'settings' && (
        <section className="xj-admin-panel xj-kb-settings">
          <div className="xj-admin-panel-head">
            <div><h2>向量索引配置</h2><p>使用 OpenAI 兼容的向量模型服务生成知识检索向量。</p></div>
            <span className={cfg?.enabled && !broken ? 'xj-status-ready' : 'xj-status-warn'}>
              {broken ? '密钥取不出' : (cfg?.enabled ? '已启用' : '未启用')}
            </span>
          </div>
          <form className="xj-form" onSubmit={save}>
            <label className="xj-check"><input type="checkbox" checked={form.enabled} onChange={set('enabled')} /> 启用向量检索</label>
            <label className="xj-label">服务地址（Base URL）</label>
            <input className="xj-input" placeholder="https://api.openai.com/v1" value={form.base_url} onChange={set('base_url')} />
            <label className="xj-label">模型</label>
            <input className="xj-input" placeholder="text-embedding-3-small / bge-m3" value={form.model} onChange={set('model')} />
            <label className="xj-label">API 密钥 {broken
              ? <span className="xj-status-warn">（库里有一把，当前取不出）</span>
              : cfg?.api_key_set && <span className="xj-muted">（已设置，留空则不改）</span>}</label>
            {broken && (
              <label className="xj-check">
                <input type="checkbox" checked={replaceKey} onChange={(e) => setReplaceKey(e.target.checked)} />
                我确认原密钥不再需要，允许用下面新填的密钥替换掉它
              </label>
            )}
            {/* 取不出密钥时先不给填写框：在这里填一把新的就等于放弃库里那把，必须先勾上面那行 */}
            {locked
              ? <div className="xj-muted">暂不开放填写。先按上面的提示恢复环境变量；确实要换一把新密钥，请勾选上面一行。</div>
              : <input className="xj-input" type="password" value={form.api_key} onChange={set('api_key')}
                  placeholder={cfg?.api_key_set ? cfg.api_key_masked : 'sk-...'} />}
            <div className="xj-kb-actions">
              <button className="xj-btn" disabled={busy}>
                {busy ? '处理中…' : (locked ? '保存配置（不动密钥）' : (broken && form.api_key ? '替换密钥并保存' : '保存配置'))}
              </button>
              <button type="button" className="xj-btn-ghost" onClick={reindex} disabled={busy}>重建全部索引</button>
            </div>
          </form>
        </section>
      )}
    </div>
  )
}

function KnowledgePreview({ selected, busy, empty }) {
  if (busy) return <section className="xj-kb-preview"><div className="xj-muted">正在读取内容…</div></section>
  if (!selected) return <section className="xj-kb-preview is-empty"><div>{empty}</div></section>

  const { type, value } = selected
  if (type === 'document') {
    return (
      <section className="xj-kb-preview">
        <header><div><b>{value.title}</b><span>{value.source}</span></div><em>{value.characters.toLocaleString()} 字符</em></header>
        <pre className="is-markdown">{value.content}</pre>
      </section>
    )
  }
  if (type === 'structured') {
    return (
      <section className="xj-kb-preview">
        <header><div><b>{value.name}</b><span>确定性引擎事实源</span></div><em>{bytes(value.bytes)}</em></header>
        <CollectionTags collections={value.collections} />
        <pre>{JSON.stringify(value.data, null, 2)}</pre>
      </section>
    )
  }
  return (
    <section className="xj-kb-preview">
      <header><div><b>{value.title || '未命名段落'}</b><span>{value.source}</span></div><em>{value.embedding_dimensions} 维</em></header>
      <div className="xj-kb-chunk-meta">
        <span>{SYSTEM_LABELS[value.system] || value.system}</span><span>{value.characters} 字符</span><span>切块 #{value.id}</span>
      </div>
      <pre className="is-markdown">{value.text}</pre>
    </section>
  )
}
