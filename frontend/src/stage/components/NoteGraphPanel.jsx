// 缘主图谱面板：一张图两种投影。
//   记忆视图 = 全图铺开；侧栏精简为「查看」按钮，跳回记忆库对应卡片。
//   关系视图 = 只留人物层，侧栏仍可读笔记详情。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Link2, Trash2, X } from 'lucide-react'
import { sessionFetch } from '../../core/session.js'
import { userMessage } from '../../core/userMessage.js'
import { toast } from './overlays.jsx'
import { renderMarkdown } from '../lib/miniMarkdown.jsx'
import GraphCanvas from './GraphCanvas.jsx'
import './note-graph.css'

const BASE = import.meta.env.VITE_API_BASE || ''

const KIND_LABEL = {
  person: '人物',
  event: '事件',
  topic: '主題',
  insight: '發現',
  place: '地點',
}

const TYPE_LABEL = {
  self: '我',
  person: '人物',
  note: '筆記',
  fact: '資料',
  case: '問卦記錄',
}

async function req(path, options = {}) {
  const res = await sessionFetch(`${BASE}${path}`, {
    ...options,
    headers: options.body
      ? { 'Content-Type': 'application/json', ...options.headers }
      : options.headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  if (res.status === 204) return null
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(userMessage(data, '檔案線索暫時無法載入，請稍後再試。'))
    error.status = res.status
    error.data = data
    throw error
  }
  return data
}

/** 关系视图：只留「我」、人物，以及与人物直接相连的节点 */
function projectRelations(graph) {
  const personIds = new Set(
    graph.nodes
      .filter((node) => node.type === 'person' || (node.type === 'note' && node.data?.kind === 'person'))
      .map((node) => node.id),
  )
  const keep = new Set(['self', ...personIds])
  for (const edge of graph.edges) {
    if (personIds.has(edge.source)) keep.add(edge.target)
    if (personIds.has(edge.target)) keep.add(edge.source)
  }
  return {
    nodes: graph.nodes.filter((node) => keep.has(node.id)),
    edges: graph.edges.filter((edge) => keep.has(edge.source) && keep.has(edge.target)),
  }
}

/** 命盘视图：我 + 生辰/命盘类笔记 */
function projectBirth(graph) {
  const birthNoteIds = new Set(
    graph.nodes
      .filter((node) => {
        if (node.type !== 'note') return false
        if (node.data?.source_ref === 'birth') return true
        if (String(node.data?.slug || '').startsWith('birth-')) return true
        return /命盘|生辰|流年|用神|八字|日柱|大运/.test(String(node.label || ''))
      })
      .map((node) => node.id),
  )
  const keep = new Set(['self', ...birthNoteIds])
  for (const edge of graph.edges) {
    if (keep.has(edge.source) && birthNoteIds.has(edge.target)) keep.add(edge.target)
    if (keep.has(edge.target) && birthNoteIds.has(edge.source)) keep.add(edge.source)
  }
  return {
    nodes: graph.nodes.filter((node) => keep.has(node.id)),
    edges: graph.edges.filter((edge) => keep.has(edge.source) && keep.has(edge.target)),
  }
}

export default function NoteGraphPanel({ view = 'memory', revision = 0, onOpenMemory }) {
  const [graph, setGraph] = useState({ nodes: [], edges: [], stats: {} })
  const [notes, setNotes] = useState([])
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [editing, setEditing] = useState(null)
  const [composing, setComposing] = useState(false)
  const [draft, setDraft] = useState({ title: '', kind: 'topic', body_md: '' })
  const [busy, setBusy] = useState(false)
  const bodyRef = useRef(null)

  const load = useCallback(async () => {
    setStatus('loading')
    setError('')
    try {
      const [nextGraph, nextNotes] = await Promise.all([
        // 档案页是用户主动打开的管理视图；这里必须显式请求待认领节点，
        // 否则下面虽列出 pending 标题，图里却没有对应节点，永远点不开确认。
        req('/api/me/graph?include_pending=true'),
        req('/api/me/notes'),
      ])
      setGraph(nextGraph)
      setNotes(nextNotes || [])
      setStatus('ready')
    } catch (err) {
      setError(err.message || '檔案圖譜暫時無法載入，請稍後再試。')
      setStatus('error')
    }
  }, [])

  useEffect(() => { load() }, [load, revision])

  const notesById = useMemo(
    () => new Map((notes || []).map((note) => [note.id, note])),
    [notes],
  )
  const notesByTitle = useMemo(
    () => new Map((notes || []).map((note) => [note.title, note])),
    [notes],
  )

  const projected = useMemo(() => {
    if (view === 'relations') return projectRelations(graph)
    if (view === 'birth') return projectBirth(graph)
    return graph
  }, [graph, view])

  const selected = useMemo(
    () => projected.nodes.find((node) => node.id === selectedId) || null,
    [projected.nodes, selectedId],
  )
  const selectedNote = selected?.data?.note_id ? notesById.get(selected.data.note_id) : null
  const vaultTarget = useMemo(() => resolveVaultTarget(selected), [selected])

  const openSelectedInVault = useCallback(() => {
    if (!onOpenMemory || !vaultTarget) return
    onOpenMemory(vaultTarget)
  }, [onOpenMemory, vaultTarget])

  const pending = useMemo(
    () => (notes || []).filter((note) => note.status === 'pending'),
    [notes],
  )

  const nodeIdForNote = useCallback((noteId) => (
    projected.nodes.find((node) => node.data?.note_id === noteId)?.id || `note:${noteId}`
  ), [projected.nodes])

  // kind=person 的笔记在图上会投影成 person:* 节点。创建、Wiki 双链或
  // pending 列表可能先按 note:* 选中；图重载后统一解析到真实节点。
  useEffect(() => {
    if (!selectedId?.startsWith('note:')) return
    const noteId = Number(selectedId.slice('note:'.length))
    if (!Number.isInteger(noteId)) return
    const resolved = projected.nodes.find((node) => node.data?.note_id === noteId)?.id
    if (resolved && resolved !== selectedId) setSelectedId(resolved)
  }, [projected.nodes, selectedId])

  // 与选中节点相连的邻居，供右侧「连着什么」列出
  const links = useMemo(() => {
    if (!selected) return []
    const byId = new Map(projected.nodes.map((node) => [node.id, node]))
    // 互相引用会产生两条方向相反的边，这里按邻居去重，只列一次
    const seen = new Map()
    for (const edge of projected.edges) {
      const otherId = edge.source === selected.id
        ? edge.target
        : (edge.target === selected.id ? edge.source : null)
      if (!otherId || seen.has(otherId) || !byId.has(otherId)) continue
      seen.set(otherId, { node: byId.get(otherId), label: edge.data?.label || edge.type })
    }
    return [...seen.values()]
  }, [projected, selected])

  const act = useCallback(async (work, done) => {
    if (busy) return
    setBusy(true)
    try {
      await work()
      await load()
      if (done) toast(done)
    } catch (err) {
      toast(err.message || '這項操作暫未完成，請稍後再試。')
    } finally {
      setBusy(false)
    }
  }, [busy, load])

  const confirmNote = (noteId) => act(
    () => req(`/api/me/notes/${noteId}/confirm`, { method: 'POST' }),
    '已加入檔案',
  )
  const removeNote = (noteId) => act(
    () => req(`/api/me/notes/${noteId}`, { method: 'DELETE' }),
    '已從圖譜移除',
  )
  const saveBody = (noteId) => act(async () => {
    await req(`/api/me/notes/${noteId}`, {
      method: 'PATCH',
      body: { body_md: bodyRef.current?.value ?? '' },
    })
    setEditing(null)
  }, '筆記已更新')

  const createNote = (event) => {
    event.preventDefault()
    if (!draft.title.trim()) return
    act(async () => {
      const created = await req('/api/me/notes', {
        method: 'POST',
        body: { ...draft, title: draft.title.trim() },
      })
      setDraft({ title: '', kind: 'topic', body_md: '' })
      setComposing(false)
      setSelectedId(`note:${created.id}`)
    }, '已新增一條線索')
  }

  const openWikiLink = (title) => {
    const target = notesByTitle.get(title)
    if (target) {
      setSelectedId(nodeIdForNote(target.id))
      setEditing(null)
      return
    }
    toast(`圖譜裡還沒有「${title}」這條線索`)
  }

  if (status === 'loading') {
    return <p className="st-arc-hint" role="status">正在載入檔案圖譜…</p>
  }
  if (status === 'error') {
    return (
      <div className="st-arc-hint">
        <p>{error}</p>
        <button type="button" className="st-arc-btn" onClick={load}>再試一次</button>
      </div>
    )
  }

  return (
    <div className={`st-graph${onOpenMemory ? ' is-vault' : ''}`}>
      {pending.length > 0 && !onOpenMemory && (
        <div className="st-graph-pending" role="status">
          <strong>{pending.length} 條新線索等你確認</strong>
          <p>這些內容由道長根據近期對話整理，確認後會加入你的檔案圖譜。</p>
          <div className="st-graph-pending-list">
            {pending.slice(0, 6).map((note) => (
              <button
                key={note.id}
                type="button"
                onClick={() => { setSelectedId(nodeIdForNote(note.id)); setEditing(null) }}
              >
                <em>{KIND_LABEL[note.kind] || '筆記'}</em>
                {note.title}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className={`st-graph-body${onOpenMemory ? ' is-vault-jump' : ''}`}>
        <div className="st-graph-stage">
          <GraphCanvas
            nodes={projected.nodes}
            edges={projected.edges}
            selectedId={selectedId}
            layout={view === 'relations' || view === 'birth' ? 'radial' : 'force'}
            onSelect={(node) => { setSelectedId(node?.id || null); setEditing(null) }}
            onOpen={(node) => {
              if (onOpenMemory) {
                const target = resolveVaultTarget(node)
                if (target) onOpenMemory(target)
                return
              }
              if (node?.data?.note_id) setEditing(node.data.note_id)
            }}
            emptyHint={
              view === 'relations'
                ? '目前還沒有人物線索。你可以新增一條，或在對話中提到後再確認。'
                : view === 'birth'
                  ? '命盤筆記還空著。在生辰檔裡寫一篇解讀，相關內容會顯示在圖譜中。'
                  : '圖譜還空著。與道長聊過幾輪後，相關內容會顯示在這裡。'
            }
          />

          {onOpenMemory && selected && vaultTarget && (
            <div className="st-graph-jump-bar">
              <div className="st-graph-jump-bar-text">
                <small>
                  {selected.type === 'note'
                    ? KIND_LABEL[selected.data?.kind] || '筆記'
                    : TYPE_LABEL[selected.type] || '線索'}
                </small>
                <strong>{selected.label}</strong>
              </div>
              <button
                type="button"
                className="st-arc-btn st-arc-btn-primary st-graph-jump-btn"
                onClick={openSelectedInVault}
              >
                查看
              </button>
            </div>
          )}
        </div>

        {!onOpenMemory && (
        <aside className="st-graph-side" aria-label="線索詳情">
          {composing && (
            <form className="st-graph-compose" onSubmit={createNote}>
              <header>
                <strong>新增線索</strong>
                <button type="button" onClick={() => setComposing(false)} aria-label="取消新增">
                  <X size={14} />
                </button>
              </header>
              <input
                value={draft.title}
                maxLength={40}
                placeholder="線索名稱，如「換工作這件事」"
                onChange={(event) => setDraft((cur) => ({ ...cur, title: event.target.value }))}
              />
              <div className="st-graph-kinds">
                {Object.entries(KIND_LABEL).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    className={draft.kind === kind ? 'is-on' : ''}
                    onClick={() => setDraft((cur) => ({ ...cur, kind }))}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <textarea
                rows={5}
                value={draft.body_md}
                maxLength={4000}
                placeholder={'可使用標題和清單；輸入 [[名稱]] 可關聯其他內容。'}
                onChange={(event) => setDraft((cur) => ({ ...cur, body_md: event.target.value }))}
              />
              <button type="submit" className="st-arc-btn st-arc-btn-primary" disabled={busy}>
                加入圖譜
              </button>
            </form>
          )}

          {!composing && !selected && (
            <div className="st-graph-hollow">
              <p>點選一條線索查看內容；雙擊可直接編輯。</p>
              <p>拖曳可調整位置；滾輪縮放，拖曳空白處可平移。</p>
            </div>
          )}

          {!composing && selected && (
            <article className="st-graph-note">
              <header>
                <small>
                  {selected.type === 'note'
                    ? KIND_LABEL[selected.data?.kind] || '筆記'
                    : TYPE_LABEL[selected.type] || '線索'}
                  {selected.type === 'fact' && selected.data?.fact_status === 'auto'
                    && ' · 依你的原話整理'}
                  {selectedNote?.status === 'pending' && ' · 待確認'}
                  {selectedNote?.mention_count > 1 && ` · 曾提到 ${selectedNote.mention_count} 次`}
                </small>
                <h3>{selected.label}</h3>
              </header>

              {selectedNote?.quote && (
                <blockquote className="st-graph-note-quote">
                  你當時說：「{selectedNote.quote}」
                </blockquote>
              )}

              {selectedNote && editing === selectedNote.id ? (
                <div className="st-graph-edit">
                  <textarea
                    ref={bodyRef}
                    rows={10}
                    defaultValue={selectedNote.body_md}
                    maxLength={8000}
                  />
                  <div className="st-graph-edit-actions">
                    <button
                      type="button"
                      className="st-arc-btn st-arc-btn-primary"
                      disabled={busy}
                      onClick={() => saveBody(selectedNote.id)}
                    >
                      保存修改
                    </button>
                    <button type="button" className="st-arc-btn" onClick={() => setEditing(null)}>
                      取消
                    </button>
                  </div>
                </div>
              ) : (
                <div className="st-graph-md">
                  {selectedNote?.body_md
                    ? renderMarkdown(selectedNote.body_md, { onWikiLink: openWikiLink })
                    : <p className="st-graph-md-empty">{nodeFallbackText(selected)}</p>}
                </div>
              )}

              {links.length > 0 && (
                <div className="st-graph-links">
                  <small><Link2 size={12} aria-hidden="true" />關聯 {links.length} 條線索</small>
                  <ul>
                    {links.slice(0, 12).map((item, index) => (
                      <li key={`${item.node.id}-${index}`}>
                        <button type="button" onClick={() => setSelectedId(item.node.id)}>
                          {item.node.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {selectedNote && (
                <footer className="st-graph-note-actions">
                  {selectedNote.status === 'pending' && (
                    <button
                      type="button"
                      className="st-arc-btn st-arc-btn-primary"
                      disabled={busy}
                      onClick={() => confirmNote(selectedNote.id)}
                    >
                      <Check size={14} aria-hidden="true" />
                      確認並加入檔案
                    </button>
                  )}
                  <button
                    type="button"
                    className="st-arc-btn"
                    onClick={() => setEditing(selectedNote.id)}
                  >
                    編輯
                  </button>
                  <button
                    type="button"
                    className="st-arc-btn st-arc-btn-danger"
                    disabled={busy}
                    onClick={() => removeNote(selectedNote.id)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    移除
                  </button>
                </footer>
              )}
            </article>
          )}
        </aside>
        )}
      </div>
    </div>
  )
}

function resolveVaultTarget(node) {
  if (!node) return null
  const noteId = node.data?.note_id
  if (noteId != null && Number.isFinite(Number(noteId))) {
    return { type: 'note', id: Number(noteId) }
  }
  const factId = node.data?.fact_id
  if (node.type === 'fact' && factId != null && Number.isFinite(Number(factId))) {
    return { type: 'fact', id: Number(factId) }
  }
  if (node.type === 'note' && node.id?.startsWith?.('note:')) {
    const id = Number(node.id.slice('note:'.length))
    if (Number.isFinite(id)) return { type: 'note', id }
  }
  if (node.type === 'fact' && node.id?.startsWith?.('fact:')) {
    const id = Number(node.id.slice('fact:'.length))
    if (Number.isFinite(id)) return { type: 'fact', id }
  }
  return null
}

function nodeFallbackText(node) {
  if (node.type === 'self') return '這是你的檔案中心，相關線索會在這裡相連。'
  if (node.type === 'case') {
    const summary = node.data?.reader_summary || {}
    return summary.context || '這份問卦記錄還沒有摘要。'
  }
  if (node.type === 'fact') {
    return node.data?.fact_status === 'auto'
      ? '這是道長根據你在對話中說過的話整理的長期記憶，尚待你確認。'
      : '這是一條由你寫下或確認的記憶，目前沒有補充內容。'
  }
  if (node.type === 'person') return node.data?.notes || '這個人物目前沒有筆記。'
  return '這條線索目前沒有補充內容。'
}
