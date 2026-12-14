// 网站版的账号页：邮箱加密码登录本站（见 src/site/account.js）。
//
// 另两个构建用的是 Account.jsx，那一页管的是手机号、微信、指纹和已登录设备，
// 都是原后端的东西；网站版没有那个后端，所以这里是单独的一页，只做本站真有的事。
import { useEffect, useState } from 'react'
import { siteAccount, useSiteAccount } from '../../site/account.js'
import './account.css'

const AI_SESSION = '/api/ai/session'

function Field({ label, ...input }) {
  return (
    <label className="st-acct-field">
      <span>{label}</span>
      <input {...input} />
    </label>
  )
}

// 登录、注册、用重置码设新密码：三张表单共用一个壳，各自提交到一处。
function SignedOut({ registration }) {
  const [mode, setMode] = useState('signIn') // signIn | register | reset
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const go = (next) => { setMode(next); setError(''); setNotice(''); setPassword('') }
  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      if (mode === 'register') await siteAccount.register(email, password)
      else if (mode === 'signIn') await siteAccount.signIn(email, password)
      else {
        await siteAccount.resetPassword(code.trim(), password)
        setCode(''); setPassword(''); setMode('signIn')
        setNotice('新密碼已設定，請用它登入。')
      }
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  const title = { signIn: '登入', register: '註冊', reset: '用重置碼設定新密碼' }[mode]
  const action = { signIn: '登入', register: '註冊並登入', reset: '設定新密碼' }[mode]
  return (
    <section className="st-acct-card">
      <h3 className="st-acct-card-title">{title}</h3>
      {mode === 'register' && (
        <p className="st-acct-card-note">信箱只用來登入，本站不會寄信給你，也不會驗證它。請記好密碼。</p>
      )}
      {mode === 'reset' && (
        <p className="st-acct-card-note">忘記密碼時，請到<a className="st-acct-link" href="/guestbook/">留言板</a>聯絡站長取得重置碼。重置碼 24 小時內有效，只能用一次。</p>
      )}
      <form className="st-acct-form" onSubmit={submit}>
        {mode !== 'reset' && (
          <Field label="信箱" type="email" name="email" autoComplete="email" required maxLength={254}
            value={email} onChange={(event) => setEmail(event.target.value)} />
        )}
        {mode === 'reset' && (
          <Field label="重置碼" type="text" name="code" autoComplete="off" required spellCheck={false}
            value={code} onChange={(event) => setCode(event.target.value)} />
        )}
        <Field label={mode === 'signIn' ? '密碼' : '密碼（至少 8 個字元）'} type="password" name="password" required
          minLength={mode === 'signIn' ? undefined : 8} maxLength={200}
          autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
          value={password} onChange={(event) => setPassword(event.target.value)} />
        {notice && <p className="st-acct-hint" role="status">{notice}</p>}
        {error && <p className="st-acct-error" role="alert">{error}</p>}
        <button type="submit" className="st-acct-btn st-acct-btn-primary st-acct-btn-block" disabled={busy}>
          {busy ? '請稍候…' : action}
        </button>
      </form>
      <p className="st-acct-card-note">
        {mode !== 'signIn' && <button type="button" className="st-acct-link" onClick={() => go('signIn')}>已有帳號，去登入</button>}
        {mode === 'signIn' && registration && <button type="button" className="st-acct-link" onClick={() => go('register')}>還沒有帳號，去註冊</button>}
        {mode === 'signIn' && <>　<button type="button" className="st-acct-link" onClick={() => go('reset')}>忘記密碼</button></>}
      </p>
    </section>
  )
}

function ChangePassword() {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      await siteAccount.changePassword(current, password)
      setCurrent(''); setPassword(''); setOpen(false)
      setNotice('密碼已更改，其他裝置上的登入已全部退出。')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="st-acct-card">
      <h3 className="st-acct-card-title">密碼</h3>
      {notice && <p className="st-acct-hint" role="status">{notice}</p>}
      {!open && <button type="button" className="st-acct-btn st-acct-btn-block" onClick={() => { setOpen(true); setNotice('') }}>更改密碼</button>}
      {open && (
        <form className="st-acct-form" onSubmit={submit}>
          <Field label="目前的密碼" type="password" name="current" autoComplete="current-password" required maxLength={200}
            value={current} onChange={(event) => setCurrent(event.target.value)} />
          <Field label="新密碼（至少 8 個字元）" type="password" name="password" autoComplete="new-password" required minLength={8} maxLength={200}
            value={password} onChange={(event) => setPassword(event.target.value)} />
          {error && <p className="st-acct-error" role="alert">{error}</p>}
          <button type="submit" className="st-acct-btn st-acct-btn-primary st-acct-btn-block" disabled={busy}>
            {busy ? '請稍候…' : '更改密碼'}
          </button>
        </form>
      )}
    </section>
  )
}

function SignedIn({ email }) {
  const [allowance, setAllowance] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // 今日次数取自 AI 服务的会话；取不到就不显示这一行
  useEffect(() => {
    let alive = true
    fetch(AI_SESSION, { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (alive && data?.signedIn && Number.isFinite(data.limit) && Number.isFinite(data.remaining)) {
          setAllowance({ limit: data.limit, remaining: data.remaining })
        }
      })
      .catch(() => {})
    return () => { alive = false }
  }, [email])

  const signOut = async () => {
    if (busy) return
    setBusy(true); setError('')
    try { await siteAccount.signOut() } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }

  return (
    <>
      <section className="st-acct-card st-acct-me">
        <span className="st-acct-face" aria-hidden="true">緣</span>
        <span className="st-acct-me-text">
          <b>{email}</b>
          <small>{allowance ? `今日可問 ${allowance.limit} 次，還剩 ${allowance.remaining} 次` : '已登入'}</small>
        </span>
        <button type="button" className="st-acct-btn st-acct-btn-slim" onClick={signOut} disabled={busy}>
          {busy ? '請稍候…' : '退出'}
        </button>
      </section>
      {error && <p className="st-acct-error" role="alert">{error}</p>}
      <ChangePassword />
    </>
  )
}

export default function SiteAccount() {
  const account = useSiteAccount()
  return (
    <section className="st-scene st-account" aria-label="帳號">
      <div className="st-account-bg" aria-hidden="true" />

      <header className="st-acct-head">
        <h2>帳號</h2>
        <p>登入後，每日問卦的次數按帳號計算，換瀏覽器也一樣。問卦記錄與檔案仍只保存在這個瀏覽器裡。</p>
      </header>

      <main className="st-acct-body">
        {account.status === 'loading' && <p className="st-acct-hint" role="status">正在確認登入狀態…</p>}
        {account.status === 'off' && (
          <section className="st-acct-card">
            <p className="st-acct-lead">本站尚未開放登入。你可以直接問卦，問卦記錄保存在這個瀏覽器裡。</p>
          </section>
        )}
        {account.status === 'error' && (
          <section className="st-acct-card">
            <p className="st-acct-lead">暫時無法確認登入狀態。</p>
            <button type="button" className="st-acct-btn" onClick={() => siteAccount.reload()}>再試一次</button>
          </section>
        )}
        {account.status === 'ready' && !account.signedIn && <SignedOut registration={account.registration} />}
        {account.status === 'ready' && account.signedIn && <SignedIn email={account.email} />}
      </main>
    </section>
  )
}
