// 网站版的账号页：邮箱加密码登录本站（见 src/site/account.js）。
//
// 另两个构建用的是 Account.jsx，那一页管的是手机号、微信、指纹和已登录设备，
// 都是原后端的东西；网站版没有那个后端，所以这里是单独的一页，只做本站真有的事。
import { useEffect, useState } from 'react'
import { PLATFORMS, accountName, platformStart, siteAccount, takeSignInError, useSiteAccount } from '../../site/account.js'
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

// 「寄驗證碼」按鈕：寄出後一分鐘內不能再寄（服務端也這樣限）。
function SendCode({ email, purpose, onSent, onError }) {
  const [wait, setWait] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!wait) return undefined
    const timer = setTimeout(() => setWait((left) => left - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])
  const send = async () => {
    if (busy || wait) return
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { onError('請先填寫正確的信箱'); return }
    setBusy(true); onError('')
    try {
      await siteAccount.sendCode(email.trim(), purpose)
      setWait(60)
      onSent()
    } catch (failure) {
      onError(failure.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <button type="button" className="st-acct-btn st-acct-btn-slim st-acct-code-send" onClick={send} disabled={busy || wait > 0}>
      {busy ? '寄送中…' : wait ? `${wait} 秒後可重寄` : '寄驗證碼'}
    </button>
  )
}

// 登录、注册、找回密码：几张表单共用一个壳，各自提交到一处。
// 站点开了邮箱验证码（emailCodes）时，注册和找回密码都要先收信里的六位数；
// 站长给的重置码始终可用（owner 这一种）。
// 去第三方平台登录（或绑定）的入口：一个普通链接，指向本站自己的地址，页面不加载那个平台的任何东西。
function PlatformLinks({ providers, verb }) {
  return providers.map((id) => (
    <a key={id} className="st-acct-btn st-acct-btn-block st-acct-btn-link" href={platformStart(id, window.location)}>{verb} {PLATFORMS[id]}{verb === '用' ? ' 登入' : ''}</a>
  ))
}

function SignedOut({ registration, emailCodes, providers = [], failed = '', farewell = '' }) {
  const [mode, setMode] = useState('signIn') // signIn | register | reset | owner
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(failed)
  const [notice, setNotice] = useState(farewell)
  // 注销时账号状态先变成未登录，这句交代随后才到
  useEffect(() => { if (farewell) setNotice(farewell) }, [farewell])
  // 没开邮箱验证码时，「忘記密碼」就是用站长的重置码
  const resetMode = emailCodes ? 'reset' : 'owner'
  const mailed = emailCodes && (mode === 'register' || mode === 'reset')

  const go = (next) => { setMode(next); setError(''); setNotice(''); setPassword(''); setCode('') }
  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      if (mode === 'register') await siteAccount.register(email.trim(), password, emailCodes ? code.trim() : undefined)
      else if (mode === 'signIn') await siteAccount.signIn(email, password)
      else {
        if (mode === 'reset') await siteAccount.resetPasswordByMail(email.trim(), code.trim(), password)
        else await siteAccount.resetPassword(code.trim(), password)
        setCode(''); setPassword(''); setMode('signIn')
        setNotice('新密碼已設定，請用它登入。')
      }
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  const title = { signIn: '登入', register: '註冊', reset: '找回密碼', owner: '用重置碼設定新密碼' }[mode]
  const action = { signIn: '登入', register: '註冊並登入', reset: '設定新密碼', owner: '設定新密碼' }[mode]
  return (
    <section className="st-acct-card">
      <h3 className="st-acct-card-title">{title}</h3>
      {mode === 'register' && !emailCodes && (
        <p className="st-acct-card-note">信箱只用來登入，本站不會寄信給你，也不會驗證它。請記好密碼。</p>
      )}
      {mode === 'register' && emailCodes && (
        <p className="st-acct-card-note">我們會寄一封帶六位驗證碼的信到你的信箱，收到後填在下面。信箱也用來找回密碼。</p>
      )}
      {mode === 'reset' && (
        <p className="st-acct-card-note">填寫註冊時用的信箱，我們會寄一封帶六位驗證碼的信過去。驗證碼 15 分鐘內有效。</p>
      )}
      {mode === 'owner' && (
        <p className="st-acct-card-note">忘記密碼時，請到<a className="st-acct-link" href="/guestbook/">留言板</a>聯絡站長取得重置碼。重置碼 24 小時內有效，只能用一次。</p>
      )}
      <form className="st-acct-form" onSubmit={submit}>
        {mode !== 'owner' && (
          <Field label="信箱" type="email" name="email" autoComplete="email" required maxLength={254}
            value={email} onChange={(event) => setEmail(event.target.value)} />
        )}
        {mailed && (
          <div className="st-acct-code">
            <Field label="驗證碼" type="text" name="code" inputMode="numeric" autoComplete="one-time-code" required
              pattern="\d{6}" maxLength={6} spellCheck={false} placeholder="六位數字"
              value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
            <SendCode email={email} purpose={mode} onError={setError}
              onSent={() => setNotice(mode === 'reset' ? '如果這個信箱已註冊，驗證碼已寄出。沒收到請看看垃圾郵件。' : '驗證碼已寄出，請查收信箱。沒收到請看看垃圾郵件。')} />
          </div>
        )}
        {mode === 'owner' && (
          <Field label="重置碼" type="text" name="code" autoComplete="off" required spellCheck={false}
            value={code} onChange={(event) => setCode(event.target.value)} />
        )}
        <Field label={mode === 'signIn' ? '密碼' : (mode === 'register' ? '密碼（至少 8 個字元）' : '新密碼（至少 8 個字元）')} type="password" name="password" required
          minLength={mode === 'signIn' ? undefined : 8} maxLength={200}
          autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
          value={password} onChange={(event) => setPassword(event.target.value)} />
        {notice && <p className="st-acct-hint" role="status">{notice}</p>}
        {error && <p className="st-acct-error" role="alert">{error}</p>}
        <button type="submit" className="st-acct-btn st-acct-btn-primary st-acct-btn-block" disabled={busy}>
          {busy ? '請稍候…' : action}
        </button>
      </form>
      {providers.length > 0 && (mode === 'signIn' || mode === 'register') && (
        <div className="st-acct-others">
          <PlatformLinks providers={providers} verb="用" />
          <p className="st-acct-card-note">{registration ? '第一次這樣登入會為你建立一個本站帳號，不用另設密碼。' : '本站暫未開放註冊，只有已經綁定過的帳號能這樣登入。'}</p>
        </div>
      )}
      <p className="st-acct-card-note">
        {mode !== 'signIn' && <button type="button" className="st-acct-link" onClick={() => go('signIn')}>已有帳號，去登入</button>}
        {mode === 'signIn' && registration && <button type="button" className="st-acct-link" onClick={() => go('register')}>還沒有帳號，去註冊</button>}
        {mode === 'signIn' && <>　<button type="button" className="st-acct-link" onClick={() => go(resetMode)}>忘記密碼</button></>}
        {mode === 'reset' && <>　<button type="button" className="st-acct-link" onClick={() => go('owner')}>我有站長給的重置碼</button></>}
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

// 第三方登录建的账号没有邮箱和密码：那边的账号用不了时，这个账号也进不来。补上之后两种方式都能登录。
function SetCredentials({ emailCodes, platforms }) {
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      // 成功后账号有了邮箱，这张卡片随之换成「密碼」
      await siteAccount.setCredentials(email.trim(), password, emailCodes ? code.trim() : undefined)
    } catch (failure) {
      setError(failure.message); setBusy(false)
    }
  }

  return (
    <section className="st-acct-card">
      <h3 className="st-acct-card-title">信箱和密碼</h3>
      <p className="st-acct-card-note">這個帳號現在只能用 {platforms} 登入。那邊的帳號用不了的時候，這個帳號也進不來，站長也沒有辦法幫你找回。設定信箱和密碼後，兩種方式都能登入。</p>
      {!open && <button type="button" className="st-acct-btn st-acct-btn-block" onClick={() => setOpen(true)}>設定信箱和密碼</button>}
      {open && (
        <form className="st-acct-form" onSubmit={submit}>
          <Field label="信箱" type="email" name="email" autoComplete="email" required maxLength={254}
            value={email} onChange={(event) => setEmail(event.target.value)} />
          {emailCodes && (
            <div className="st-acct-code">
              <Field label="驗證碼" type="text" name="code" inputMode="numeric" autoComplete="one-time-code" required
                pattern="\d{6}" maxLength={6} spellCheck={false} placeholder="六位數字"
                value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
              <SendCode email={email} purpose="register" onError={setError} onSent={() => setNotice('驗證碼已寄出，請查收信箱。沒收到請看看垃圾郵件。')} />
            </div>
          )}
          <Field label="密碼（至少 8 個字元）" type="password" name="password" autoComplete="new-password" required minLength={8} maxLength={200}
            value={password} onChange={(event) => setPassword(event.target.value)} />
          {notice && <p className="st-acct-hint" role="status">{notice}</p>}
          {error && <p className="st-acct-error" role="alert">{error}</p>}
          <button type="submit" className="st-acct-btn st-acct-btn-primary st-acct-btn-block" disabled={busy}>{busy ? '請稍候…' : '設定'}</button>
          <button type="button" className="st-acct-btn st-acct-btn-block" onClick={() => { setOpen(false); setPassword(''); setCode(''); setError(''); setNotice('') }} disabled={busy}>取消</button>
        </form>
      )}
    </section>
  )
}

// 已绑定的第三方账号，以及还能绑的。解绑这一版没有。
function Identities({ identities, providers }) {
  const open = providers.filter((id) => !identities.some((item) => item.platform === id))
  if (!identities.length && !open.length) return null
  return (
    <section className="st-acct-card">
      <h3 className="st-acct-card-title">第三方登入</h3>
      {identities.map((item) => <p key={item.platform} className="st-acct-lead">已綁定 {PLATFORMS[item.platform]}：{item.label}</p>)}
      {open.length > 0 && <p className="st-acct-card-note">綁定後，用它也能登入這個帳號。綁定後暫時不能解除。</p>}
      <PlatformLinks providers={open} verb="綁定" />
    </section>
  )
}

// 注销账号：先说清后果（立即永久删除、共用这个账号的站点和应用都不能再用），再输密码确认。
// 问卦记录和档案本来就只在这个浏览器里，不受影响。
// 没有密码的账号（passwordless）不问密码：服务端只在它刚用第三方登录过的 10 分钟内放行，过了就请它再登录一次。
function DeleteAccount({ onDeleted, passwordless = false, identities = [] }) {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [again, setAgain] = useState(false)

  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      await siteAccount.deleteAccount(passwordless ? undefined : password)
      onDeleted('帳號已註銷。')
    } catch (failure) {
      if (failure.code === 'account_reauth_required') { setAgain(true); setError('為了確認是你本人，請先重新登入一次，10 分鐘內回到這裡再註銷。') }
      else setError(failure.message)
      setBusy(false)
    }
  }

  return (
    <section className="st-acct-card st-acct-danger">
      <h3 className="st-acct-card-title">註銷帳號</h3>
      {!open && <button type="button" className="st-acct-btn st-acct-btn-danger st-acct-btn-block" onClick={() => setOpen(true)}>註銷帳號</button>}
      {open && (
        <form className="st-acct-form" onSubmit={submit}>
          <p className="st-acct-card-note">註銷後，這個帳號會立即永久刪除，無法恢復：所有共用這個帳號的網站和應用都不能再用它登入，已登入的裝置和應用也會全部退出。同一個信箱之後可以重新註冊，但那是一個新帳號。這個瀏覽器裡的問卦記錄不受影響。</p>
          {passwordless && <p className="st-acct-card-note">之後再用同一個第三方帳號登入，得到的是一個新帳號。</p>}
          {!passwordless && (
            <Field label="輸入密碼確認" type="password" name="password" autoComplete="current-password" required maxLength={200}
              value={password} onChange={(event) => setPassword(event.target.value)} />
          )}
          {error && <p className="st-acct-error" role="alert">{error}</p>}
          {again && identities.map((item) => (
            <a key={item.platform} className="st-acct-btn st-acct-btn-block st-acct-btn-link" href={platformStart(item.platform, window.location)}>重新用 {PLATFORMS[item.platform]} 登入</a>
          ))}
          <button type="submit" className="st-acct-btn st-acct-btn-danger st-acct-btn-block" disabled={busy}>
            {busy ? '請稍候…' : '永久註銷帳號'}
          </button>
          <button type="button" className="st-acct-btn st-acct-btn-block" onClick={() => { setOpen(false); setPassword(''); setError(''); setAgain(false) }} disabled={busy}>取消</button>
        </form>
      )}
    </section>
  )
}

function SignedIn({ account, failed = '', onDeleted }) {
  const { email, identities, providers, emailCodes } = account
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
          <b>{accountName(account)}</b>
          <small>{allowance ? `今日可問 ${allowance.limit} 次，還剩 ${allowance.remaining} 次` : '已登入'}</small>
        </span>
        <button type="button" className="st-acct-btn st-acct-btn-slim" onClick={signOut} disabled={busy}>
          {busy ? '請稍候…' : '退出'}
        </button>
      </section>
      {(error || failed) && <p className="st-acct-error" role="alert">{error || failed}</p>}
      {email ? <ChangePassword /> : <SetCredentials emailCodes={emailCodes} platforms={identities.map((item) => PLATFORMS[item.platform]).join('、') || '第三方帳號'} />}
      <Identities identities={identities} providers={providers} />
      <DeleteAccount onDeleted={onDeleted} passwordless={!email} identities={identities} />
    </>
  )
}

// 客户端应用带来的登录请求，取自地址里的参数。五项齐全才算一个请求。
export function clientRequest(search) {
  const query = new URLSearchParams(search)
  const request = {
    clientId: query.get('client_id'),
    redirectUri: query.get('redirect_uri'),
    codeChallenge: query.get('code_challenge'),
    codeChallengeMethod: query.get('code_challenge_method'),
    state: query.get('state'),
  }
  return Object.values(request).every((value) => typeof value === 'string' && value) ? request : null
}

// 一个客户端应用请求用本站账号登录。先向服务端问清是哪个应用（没登记的应用到此为止，不会跳走），
// 用户同意后才拿授权码，再跳回应用自己的地址。
function Authorize({ request, account, failed = '' }) {
  const [client, setClient] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')

  useEffect(() => {
    let alive = true
    siteAccount.authorizeCheck(request)
      .then((data) => { if (alive) setClient(data.client) })
      .catch((failure) => { if (alive) setError(failure.code === 'account_client_unknown' || failure.code === 'account_invalid_request' ? '這個登入請求無效，請回到應用重新開始。' : failure.message) })
    return () => { alive = false }
  }, [request])

  const leave = (address, note) => { setDone(note); window.location.assign(address) }
  const agree = async () => {
    if (busy) return
    setBusy(true); setError('')
    try {
      const { callback } = await siteAccount.authorize(request)
      leave(callback, '已同意，正在回到應用。之後可以關閉這個頁面。')
    } catch (failure) {
      setError(failure.message); setBusy(false)
    }
  }
  // 拒绝也告诉应用一声。只有服务端确认过这个应用和它的回跳地址之后才会走到这里。
  const refuse = () => {
    const back = new URL(request.redirectUri)
    back.searchParams.set('error', 'access_denied'); back.searchParams.set('state', request.state)
    leave(back.toString(), '已取消，正在回到應用。之後可以關閉這個頁面。')
  }

  if (done) return <section className="st-acct-card"><p className="st-acct-lead" role="status">{done}</p></section>
  if (error && !client) return <section className="st-acct-card"><p className="st-acct-error" role="alert">{error}</p></section>
  if (!client) return <p className="st-acct-hint" role="status">正在確認登入請求…</p>
  if (!account.signedIn) {
    return (
      <>
        <section className="st-acct-card"><p className="st-acct-lead">「{client.name}」想用你在本站的帳號登入。請先登入，再決定是否同意。</p></section>
        <SignedOut registration={account.registration} emailCodes={account.emailCodes} providers={account.providers} failed={failed} />
      </>
    )
  }
  return (
    <section className="st-acct-card">
      <h3 className="st-acct-card-title">「{client.name}」請求登入</h3>
      <p className="st-acct-lead">同意後，「{client.name}」可以用 <b>{accountName(account)}</b> 這個帳號使用本站的服務（例如問卦的每日次數）。它看不到你的密碼。</p>
      <p className="st-acct-card-note">如果你沒有在那個應用裡點過登入，請選取消。</p>
      {error && <p className="st-acct-error" role="alert">{error}</p>}
      <button type="button" className="st-acct-btn st-acct-btn-primary st-acct-btn-block" onClick={agree} disabled={busy}>{busy ? '請稍候…' : '同意並回到應用'}</button>
      <button type="button" className="st-acct-btn st-acct-btn-block" onClick={refuse} disabled={busy}>取消</button>
    </section>
  )
}

export default function SiteAccount() {
  const account = useSiteAccount()
  // 注销之后回到登录表单时，给一句交代
  const [farewell, setFarewell] = useState('')
  // 第三方登录没成时被送回这一页：说一次原因，并把错误码从地址里去掉
  const [failed] = useState(() => takeSignInError(window.location, window.history))
  // 只在 /account/authorize 这个地址上才把参数当成登录请求
  const [request] = useState(() => (/\/account\/authorize\/?$/.test(window.location.pathname) ? clientRequest(window.location.search) : null))
  const asked = /\/account\/authorize\/?$/.test(window.location.pathname)
  if (asked) {
    return (
      <section className="st-scene st-account" aria-label="應用登入">
        <div className="st-account-bg" aria-hidden="true" />
        <header className="st-acct-head"><h2>應用登入</h2></header>
        <main className="st-acct-body">
          {account.status === 'loading' && <p className="st-acct-hint" role="status">正在確認登入狀態…</p>}
          {(account.status === 'off' || account.status === 'error') && <section className="st-acct-card"><p className="st-acct-lead">本站暫時無法登入，請稍後再試。</p></section>}
          {account.status === 'ready' && !request && <section className="st-acct-card"><p className="st-acct-error" role="alert">這個登入請求不完整，請回到應用重新開始。</p></section>}
          {account.status === 'ready' && request && <Authorize request={request} account={account} failed={failed} />}
        </main>
      </section>
    )
  }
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
        {account.status === 'ready' && !account.signedIn && <SignedOut registration={account.registration} emailCodes={account.emailCodes} providers={account.providers} failed={failed} farewell={farewell} />}
        {account.status === 'ready' && account.signedIn && <SignedIn account={account} failed={failed} onDeleted={setFarewell} />}
      </main>
    </section>
  )
}
