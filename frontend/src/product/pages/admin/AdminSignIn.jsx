// 后台登录页。**与大殿那个登录弹窗是两回事。**
//
// 缘主用手机号/微信/Passkey 进大殿，管理员用账号口令进这里，两套凭证互不通用
// （后端在四层上隔开了，见 backend/app/routers/admin_auth.py）。
//
// 从前根本没有这一页：Root.jsx 的门禁把没登录的管理员送去缘主那个弹窗，
// 而那个弹窗只有手机号/微信/Passkey——管理员在产品里其实进不来，
// 只能自己打 API 拿令牌。
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { adminLogin } from '../../../core/adminSession.js'
import { BRAND_NAME } from '../../../core/brand.js'

export default function AdminSignIn() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nav = useNavigate()
  const location = useLocation()

  useEffect(() => { document.title = `${BRAND_NAME} · 运营管理台` }, [])

  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await adminLogin(username.trim(), password)
      // 从哪儿被挡回来就回哪儿去；没有来路就进总览。
      const next = new URLSearchParams(location.search).get('next')
      nav(next && next.startsWith('/admin') ? next : '/admin', { replace: true })
    } catch (err) {
      // 后端刻意不区分「查无此人」和「口令错了」——区分开就等于提供一个
      // 枚举管理员账号的接口。这里照它的话说，不自己加戏。
      setError(err.message || '账号或口令不对')
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="xj-admin-signin">
      <form className="xj-admin-signin-card" onSubmit={submit}>
        <div className="serif xj-admin-signin-brand">{BRAND_NAME}</div>
        <div className="xj-admin-signin-caption">运营管理台</div>

        <label className="xj-admin-signin-label" htmlFor="xj-admin-user">账号</label>
        <input
          id="xj-admin-user"
          className="xj-input"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          autoFocus
          required
        />

        <label className="xj-admin-signin-label" htmlFor="xj-admin-pass">口令</label>
        <input
          id="xj-admin-pass"
          className="xj-input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />

        {error ? <p className="xj-admin-signin-error" role="alert">{error}</p> : null}

        <button type="submit" className="xj-btn-primary" disabled={busy}>
          {busy ? '核验中…' : '进入管理台'}
        </button>

        <p className="xj-admin-signin-note">
          管理台账号与用户账号相互独立，手机号、微信、指纹或面容登录均不能进入这里。
        </p>
      </form>
    </div>
  )
}
