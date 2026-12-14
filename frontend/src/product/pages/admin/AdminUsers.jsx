import { useEffect, useRef, useState } from 'react'
import { api } from '../../../core/api.js'

const LOGIN_METHOD_LABELS = {
  phone: '手机号',
  wechat: '微信',
  passkey: '通行密钥',
  password: '密码',
}

const loginMethods = (user) => {
  const labels = (user.login_methods || []).map((method) => LOGIN_METHOD_LABELS[method] || method)
  return labels.length ? labels.join('、') : '未记录登录方式'
}

export default function AdminUsers() {
  const [currentAdmin, setCurrentAdmin] = useState(null)
  const [adminIdentityError, setAdminIdentityError] = useState('')
  const [users, setUsers] = useState(null)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(null)
  const [role, setRole] = useState('user')
  const [password, setPassword] = useState('')
  const [stamp, setStamp] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [saveErr, setSaveErr] = useState('')
  const permissionsRef = useRef(null)

  const load = async (term = search) => {
    setBusy(true); setErr('')
    try {
      setUsers(await api.adminUsers({ search: term }))
      // 列表只在查询时拉一次，页面开着不会自己更新。记下取数时刻，
      // 让界面明说这份数据是几点的，免得管理员盯着陈数据当实时看。
      setStamp(new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))
    }
    catch (e) { setErr(e.message) }
    finally { setBusy(false) }
  }
  useEffect(() => {
    let alive = true
    api.adminMe()
      .then((admin) => {
        if (!alive) return
        setCurrentAdmin(admin)
        setAdminIdentityError('')
      })
      .catch(() => {
        if (!alive) return
        setAdminIdentityError('未能确认当前后台账号，角色调整已暂时锁定。刷新页面后再试。')
      })
    load('')
    return () => { alive = false }
  }, [])

  const edit = (u) => { setSelected(u); setRole(u.role); setPassword(''); setMsg(''); setSaveErr('') }
  useEffect(() => {
    if (!selected) return
    permissionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [selected])

  const selectedIsCurrentAdmin = Boolean(
    selected && currentAdmin && Number(selected.id) === Number(currentAdmin.id),
  )

  const save = async (e) => {
    e.preventDefault(); setMsg(''); setSaveErr('')
    if (!currentAdmin) {
      setSaveErr('当前后台身份尚未确认，暂不能修改账号权限。请刷新页面后再试。')
      return
    }
    if (selectedIsCurrentAdmin && role !== 'admin') {
      setSaveErr('为防止失去后台权限，不能取消当前账号的管理员角色。')
      return
    }
    setBusy(true)
    try {
      const patch = { role }
      if (password) patch.password = password
      await api.updateAdminUser(selected.id, patch)
      setMsg('用户权限已更新。')
      setPassword('')
      await load()
      setSelected((u) => ({ ...u, role }))
    } catch (e2) { setSaveErr(e2.message) } finally { setBusy(false) }
  }

  return (
    <div className="xj-admin-page">
      <div className="xj-admin-title-row">
        <div><div className="serif xj-admin-title">用户与权限</div><p className="xj-muted">查看用户累计使用情况，再按需处理账号角色与登录安全。</p></div>
        <div className="xj-admin-title-actions">
          {stamp && <span className="xj-admin-stamp">数据截至 {stamp}</span>}
          <button className="xj-btn-ghost" onClick={() => load()} disabled={busy}>{busy ? '取数中…' : '刷新'}</button>
        </div>
      </div>
      <section className="xj-admin-detail">
        <div className="xj-admin-panel-head">
          <div><h2>用户运营</h2><p>按用户查看登录方式、修行进度与累计业务记录。</p></div>
          {users && <span className="xj-admin-stamp">当前 {users.length} 人</span>}
        </div>
        <form className="xj-admin-filters" onSubmit={(e) => { e.preventDefault(); load() }}>
          <input className="xj-input" placeholder="按账号、手机号可见段或微信昵称搜索" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="xj-btn" disabled={busy}>{busy ? '查询中…' : '查询'}</button>
        </form>
        {err && <div className="xj-err">{err}</div>}
        <div className="xj-admin-table-wrap">
          {/* is-users 是列宽契约的钩子：product.css 按 nth-child 给这 6 列分配百分比。
              往 thead 里插列、调顺序，必须同时改行渲染与下面的 colSpan，
              否则列宽会静默错位——CSS 不会报错，只会变丑。 */}
          <table className="xj-table xj-admin-table is-users">
            <thead><tr><th>用户</th><th>角色</th><th>修行</th><th>业务记录</th><th>创建时间</th><th /></tr></thead>
            <tbody>
              {users?.map((u) => {
                const isCurrentAdmin = currentAdmin && Number(currentAdmin.id) === Number(u.id)
                return (
                  <tr key={u.id} className={selected?.id === u.id ? 'is-selected' : ''}>
                    <td>
                      <b>{u.display || u.email}</b>
                      <small>ID {u.id} · {loginMethods(u)}{isCurrentAdmin ? ' · 当前后台账号' : ''}</small>
                    </td>
                    <td><span className={`xj-role is-${u.role}`}>{u.role === 'admin' ? '管理员' : '用户'}</span></td>
                    <td>{u.dao_merit} 道行<small>{u.realm_name || u.realm}</small></td>
                    <td>{u.castings} 卦例<small>{u.agent_sessions} Agent 会话</small></td>
                    <td className="is-time">{u.created_at ? new Date(u.created_at).toLocaleDateString('zh-CN') : '—'}</td>
                    <td><button className="xj-btn-ghost" onClick={() => edit(u)}>管理</button></td>
                  </tr>
                )
              })}
              {/* 这张表原来既没有加载态也没有空态：首屏与「搜不到人」看起来是同一片空白，
                  管理员分不清是在等接口、还是这个关键词真的没有匹配。
                  出错时不显示加载行，否则报错横幅上面永远吊着一句「正在读取」。 */}
              {users === null && !err && <tr><td colSpan="6" className="xj-empty">正在读取用户…</td></tr>}
              {users?.length === 0 && <tr><td colSpan="6" className="xj-empty">没有匹配的用户。清空搜索框可以看全部。</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {adminIdentityError && <div className="xj-err">{adminIdentityError}</div>}

      {selected && (
        <form ref={permissionsRef} className="xj-admin-detail xj-user-editor" onSubmit={save}>
          <div className="xj-admin-panel-head">
            <div>
              <h2>账号权限管理</h2>
              <p>{selected.display || selected.email} · ID {selected.id} · {loginMethods(selected)}</p>
            </div>
            <button type="button" className="xj-btn-ghost" onClick={() => setSelected(null)}>关闭</button>
          </div>
          <div className="xj-section-title">角色权限</div>
          <label className="xj-label">角色</label>
          <select className="xj-input" value={role} onChange={(e) => setRole(e.target.value)}
            disabled={!currentAdmin || selectedIsCurrentAdmin}>
            <option value="user">普通用户</option>
            <option value="admin">管理员</option>
          </select>
          {selectedIsCurrentAdmin && <div className="xj-admin-note">为防止失去后台权限，不能取消当前账号的管理员角色。</div>}
          {!currentAdmin && <div className="xj-admin-note">当前后台身份尚未确认，角色调整已暂时锁定。</div>}
          <div className="xj-section-title">登录安全</div>
          <label className="xj-label">重置密码 <span className="xj-muted">（留空则不修改）</span></label>
          <input className="xj-input" type="password" minLength={6} autoComplete="new-password"
            placeholder="输入至少 6 位新密码" value={password} onChange={(e) => setPassword(e.target.value)} />
          <div className="xj-admin-note">重置后旧密码立即失效，请确认已通过安全渠道通知对方。</div>
          {msg && <div className="xj-ok-msg">{msg}</div>}
          {saveErr && <div className="xj-err">{saveErr}</div>}
          <button className="xj-btn" disabled={busy || !currentAdmin}>{busy ? '保存中…' : '保存账号设置'}</button>
        </form>
      )}

      {!selected && (
        <section ref={permissionsRef} className="xj-admin-callout is-note">
          <div>
            <b>账号权限管理</b>
            <span>从上方用户运营列表选择“管理”，再调整角色或重置登录密码。</span>
          </div>
        </section>
      )}
    </div>
  )
}
