import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api } from './api.js'
import { useAuth } from './auth.jsx'
import PasskeyInvite from './PasskeyInvite.jsx'
import {
  abortPasskeyRequest,
  passkeyCapable,
  platformAuthenticatorReady,
} from './passkey.js'
import {
  MAX_PASSKEY_INVITES,
  passkeyInviteSkips,
  takeLoginIntent,
} from './prefs.js'

function safeReturnTo(value, fallback = '/') {
  if (!value || typeof value !== 'string') return fallback
  if (!value.startsWith('/') || value.startsWith('//')) return fallback
  if (value.startsWith('/login')) return fallback
  return value
}

export default function AccountDialog() {
  const {
    user,
    ready,
    isGuest,
    smsLogin,
    refreshProfile,
    logout,
    authPrompt,
    openAuth,
    closeAuth,
  } = useAuth()
  const dialogRef = useRef(null)
  const dismissingAuthQueryRef = useRef(false)
  const location = useLocation()
  const navigate = useNavigate()
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [platformReady, setPlatformReady] = useState(false)
  // 「刚在这个弹窗里登进来」与「本来就登着」要分开：前者才走绑定引导与收尾。
  const [justAuthed, setJustAuthed] = useState(false)
  const [invite, setInvite] = useState(false)

  // /login 深链会被 Root 转成当前正式页面上的 ?auth=1，不新增第五个页面。
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    // 微信授权失败由后端回跳 ?login=retry。它不是普通页面提示：直接把登录窗
    // 重新打开，让缘主能换条路，同时保留地址里其余业务参数。
    if (params.get('login') === 'retry') {
      if (dismissingAuthQueryRef.current || authPrompt.open) return
      const clean = new URLSearchParams(params)
      clean.delete('login')
      const query = clean.toString()
      openAuth({
        returnTo: safeReturnTo(
          `${location.pathname}${query ? `?${query}` : ''}${location.hash}`,
          '/',
        ),
      })
      return
    }
    if (params.get('auth') !== '1') {
      dismissingAuthQueryRef.current = false
      return
    }
    if (dismissingAuthQueryRef.current || authPrompt.open) return
    const requested = params.get('next') || params.get('returnTo') || '/'
    openAuth({ returnTo: safeReturnTo(requested) })
  }, [location.search, authPrompt.open, openAuth])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return undefined
    if (authPrompt.open && !dialog.open) dialog.showModal()
    if (!authPrompt.open && dialog.open) dialog.close()
    if (!authPrompt.open) {
      // 关窗时把可能还挂着的系统验证提示撤掉，免得下次开窗撞上「已有请求在进行」。
      abortPasskeyRequest()
      return undefined
    }
    let alive = true
    const params = new URLSearchParams(location.search)
    const wechatRetry = params.get('login') === 'retry'
    setError(wechatRetry ? '微信登录未完成，请重新试一次或换个方式登录。' : '')
    setSuccess('')
    setJustAuthed(false)
    setInvite(false)
    platformAuthenticatorReady().then((value) => { if (alive) setPlatformReady(value) })
    if (wechatRetry) {
      // 失败的整页登录意图已经作废；查询参数也只消费一次，刷新不能反复报错。
      takeLoginIntent()
      params.delete('login')
      const query = params.toString()
      navigate(`${location.pathname}${query ? `?${query}` : ''}${location.hash}`, { replace: true })
    }
    return () => { alive = false }
  }, [authPrompt.open])

  useEffect(() => {
    if (cooldown <= 0) return undefined
    const timer = setTimeout(() => setCooldown((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  const removeAuthQuery = () => {
    const params = new URLSearchParams(location.search)
    const hadAuthQuery = params.has('auth')
      || params.has('next')
      || params.has('returnTo')
      || params.has('login')
    params.delete('auth')
    params.delete('next')
    params.delete('returnTo')
    params.delete('mode')
    params.delete('login')
    if (!hadAuthQuery) return
    // navigate 生效前 authPrompt 会先变 false；压住这一个渲染间隙，避免 query
    // 监听器把用户刚关掉的弹窗立刻重新打开。
    dismissingAuthQueryRef.current = true
    const query = params.toString()
    navigate(`${location.pathname}${query ? `?${query}` : ''}${location.hash}`, { replace: true })
  }

  const close = () => {
    closeAuth()
    removeAuthQuery()
  }

  const finish = () => {
    const target = safeReturnTo(authPrompt.returnTo, location.pathname || '/')
    closeAuth()
    const here = `${location.pathname}${location.search}${location.hash}`
    if (target !== here) {
      // 跳转分支同样要压住 removeAuthQuery 里说的那个渲染间隙：authPrompt 先变
      // false、navigate 后生效，中间那一帧 ?auth=1 仍在，query 监听器会把弹窗重开。
      dismissingAuthQueryRef.current = true
      navigate(target, { replace: true })
    } else removeAuthQuery()
  }

  // 登录成功的共同善后：报喜 + 判断要不要顺带问一句「存个指纹吧」。
  const settleLogin = (profile, claimedDevice) => {
    const serverMessage = profile?.migration?.message
    const migrated = profile?.migration?.migrated
    setSuccess(
      serverMessage
      || (migrated || claimedDevice
        ? '已認領這台裝置上的問卦記錄，換手機也找得回。'
        : '身分已確認，問卦記錄會繼續保存在帳號中。'),
    )
    setJustAuthed(true)
    const bound = (profile?.login_methods || []).includes('passkey')
    setInvite(
      !bound
      && passkeyCapable()
      && platformReady
      && passkeyInviteSkips() < MAX_PASSKEY_INVITES,
    )
  }

  const sendCode = async () => {
    if (busy || cooldown > 0) return
    setBusy(true)
    setError('')
    try {
      await api.smsSend(phone.trim())
      setCodeSent(true)
      setCooldown(60)
    } catch (err) {
      setError(err.message || '验证码没能送出，请稍后再试。')
    } finally {
      setBusy(false)
    }
  }

  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setSuccess('')
    const claimingDeviceData = isGuest
    try {
      const profile = await smsLogin(phone.trim(), code.trim())
      setCode('')
      settleLogin(profile, claimingDeviceData)
    } catch (err) {
      if (err.sessionAccepted) {
        setError('登入可能已經成功，但頁面暫時未能確認。請重新整理頁面並查看帳號狀態；為免重複操作，請先不要再次提交。')
      } else {
        setError('登入未完成，這台裝置上的問卦記錄仍在。請稍後再試。')
      }
    } finally {
      setBusy(false)
    }
  }

  const handleLogout = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const guest = await logout()
      setSuccess(guest
        ? '已退出帳號；這台裝置已切換為訪客模式。'
        : '已退出帳號；暫時無法建立訪客模式，請稍後重新整理頁面。')
    } catch {
      setError('退出未完成，請稍後再試。帳號仍保持登入。')
    } finally {
      setBusy(false)
    }
  }

  const signedIn = ready && user && !isGuest

  return (
    <dialog
      ref={dialogRef}
      className="st-dialog st-jade st-auth-dialog"
      aria-label={signedIn ? '账号' : '登录'}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <header className={signedIn ? 'st-overlay-head' : 'st-overlay-head st-overlay-head--bare'}>
        {signedIn && (
          <h2 id="st-auth-title" className="st-overlay-title">账号</h2>
        )}
        <button type="button" className="st-close" onClick={close} aria-label="收起">✕</button>
      </header>

      <div className="st-jade-body st-auth-body">
        {ready && signedIn && justAuthed && (
          <>
            {success && <p className="st-auth-message is-success" role="status">{success}</p>}
            {invite ? (
              <PasskeyInvite
                onBound={() => {
                  setInvite(false)
                  setSuccess('已新增。下次可用這台裝置的指紋或面容快速登入。')
                  refreshProfile().catch(() => {})
                }}
                onSkip={() => setInvite(false)}
              />
            ) : (
              <button type="button" className="st-auth-primary is-block" onClick={finish}>继续</button>
            )}
          </>
        )}

        {ready && signedIn && !justAuthed && (
          <>
            <div className="st-auth-identity">
              <span>当前账号</span>
              <strong>{user.phone_masked || user.display_name || (user.email?.endsWith('@anon.local') ? '已登录' : user.email) || '已登录'}</strong>
            </div>
            {error && <p className="st-auth-message is-error" role="alert">{error}</p>}
            {success && <p className="st-auth-message is-success" role="status">{success}</p>}
            <div className="st-auth-actions">
              <button type="button" className="st-auth-secondary" onClick={handleLogout} disabled={busy}>
                {busy ? '正在退出…' : '退出账号'}
              </button>
              <button type="button" className="st-auth-primary" onClick={finish}>完成</button>
            </div>
          </>
        )}

        {ready && !signedIn && success && (
          <>
            <p className="st-auth-message is-success" role="status">{success}</p>
            <button type="button" className="st-auth-primary is-block" onClick={finish}>继续</button>
          </>
        )}

        {ready && !signedIn && !success && (
          <>
            {error && <p className="st-auth-message is-error" role="alert">{error}</p>}
            <form className="st-auth-form" onSubmit={submit}>
              <div className="st-auth-row">
                <label htmlFor="st-auth-phone">手机号</label>
                <input
                  id="st-auth-phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="11 位手机号"
                  maxLength={11}
                  required
                />
              </div>
              <div className="st-auth-row st-auth-row--code">
                <label htmlFor="st-auth-code">验证码</label>
                <input
                  id="st-auth-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="6 位数字"
                  maxLength={6}
                  required
                />
                <button
                  type="button"
                  className="st-auth-secondary"
                  onClick={sendCode}
                  disabled={busy || cooldown > 0 || phone.trim().length < 11}
                >
                  {cooldown > 0 ? `${cooldown} 秒后重取` : codeSent ? '重新获取' : '获取验证码'}
                </button>
              </div>
              <button type="submit" className="st-auth-primary is-block" disabled={busy || !code.trim()}>
                {busy ? '验证中…' : '验证'}
              </button>
            </form>
          </>
        )}

      </div>
    </dialog>
  )
}
