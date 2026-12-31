// 手机应用设置面板里的「账号」一栏：登录本站的账号、看今天的次数、退出、注销。
//
// 登录和注册都在系统浏览器里的本站页面上做（见 client.js），这里只有一个按钮；
// 注销账号按应用商店的要求放在应用里，不用跳到网页。
import { useEffect, useState, useSyncExternalStore } from 'react'
import site from '../site/site.json'
import { appClient, subscription, takeSignInError, useAppAccount } from './session.js'
import { introText, periodText } from './subscription.js'

const PLATFORMS = { linuxdo: 'LINUX DO' }

function nameOf(account) {
  if (account?.email) return account.email
  const first = account?.identities?.[0]
  return first ? `${PLATFORMS[first.platform] || first.platform}：${first.label}` : '已登录'
}

const dateText = (iso) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`
}

// 会员一栏。本站不卖、这台设备上买不了时，只在已经是会员的时候显示期限，别的什么都不出现。
// 订阅页上的这几样是应用商店要求的：商品名、周期、价格、自动续期的说明、用户协议和隐私说明、恢复购买。
function Membership({ membership, legal }) {
  const { status, products } = useSyncExternalStore(subscription.subscribe, subscription.getState)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState(null)

  useEffect(() => { if (status === 'idle') subscription.load() }, [status])

  const run = async (name, task) => {
    if (busy) return
    setBusy(name); setMessage(null)
    try {
      setMessage(await task())
    } catch (error) {
      setMessage({ kind: 'err', text: error?.message || '没有完成，请稍后再试' })
    }
    setBusy('')
  }
  const buy = (id) => run(id, async () => {
    const outcome = await subscription.buy(id)
    if (outcome === 'purchased') return { kind: 'ok', text: '订阅成功，会员已经生效。' }
    if (outcome === 'pending') return { kind: 'ok', text: '这笔购买还在等待批准，批准后会员自动生效。' }
    return null
  })
  const restore = () => run('restore', async () => ((await subscription.restore())
    ? { kind: 'ok', text: '已恢复你的订阅。' }
    : { kind: 'err', text: '这个 Apple ID 下没有可恢复的订阅。' }))
  const manage = () => run('manage', async () => { await subscription.manage(); return null })

  const selling = status === 'ready'
  if (!membership && !selling) return null

  return (
    <div className="xj-local__member">
      {membership ? (
        <dl className="xj-local__facts">
          <div><dt>会员</dt><dd>{membership.until ? `有效期至 ${dateText(membership.until)}` : '长期有效'}</dd></div>
        </dl>
      ) : (
        <>
          <p className="xj-local__lead">开通会员，每天可以与道长对话更多次。</p>
          {products.map((item) => (
            <button key={item.id} type="button" className="xj-local__plan" disabled={Boolean(busy)} onClick={() => buy(item.id)}>
              <span className="xj-local__plan-name">{item.name}</span>
              <span className="xj-local__plan-price">
                {busy === item.id ? '请稍候…' : `${item.price} ${periodText(item.period)}`}
                {item.intro && <small>{introText(item.intro)}</small>}
              </span>
            </button>
          ))}
          <p className="xj-local__fine">
            订阅会自动续期：每期结束前 24 小时内，按上面的价格从你的 Apple ID 账户扣款，直到你取消。
            可以随时在系统「设置 › Apple ID › 订阅」里取消，取消后会员用到当期结束。
          </p>
          {legal}
        </>
      )}
      {message && <p className={`xj-local__status xj-local__status--${message.kind}`} role="alert">{message.text}</p>}
      {selling && (
        <div className="xj-local__foot">
          <button type="button" className="xj-local__link" disabled={Boolean(busy)} onClick={restore}>
            {busy === 'restore' ? '正在恢复…' : '恢复购买'}
          </button>
          <button type="button" className="xj-local__link" disabled={Boolean(busy)} onClick={manage}>管理订阅</button>
        </div>
      )}
    </div>
  )
}

function DeleteAccount({ passwordless, onDone }) {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      await appClient.deleteAccount(passwordless ? undefined : password)
      onDone('账号已注销。')
    } catch (failure) {
      setError(failure.code === 'account_reauth_required'
        ? '为了确认是你本人，请先退出、重新登录一次，10 分钟内回到这里再注销。'
        : failure.message)
      setBusy(false)
    }
  }

  if (!open) {
    return <button type="button" className="xj-local__link xj-local__link--danger" onClick={() => setOpen(true)}>注销账号</button>
  }
  return (
    <form className="xj-local__danger" onSubmit={submit}>
      <p className="xj-local__lead">
        注销后，这个账号会立即永久删除，无法恢复：所有共用这个账号的网站和应用都不能再用它登录，已登录的设备也会全部退出。
        同一个邮箱之后可以重新注册，但那是一个新账号。这台手机上的问卦记录不受影响。
      </p>
      <p className="xj-local__lead">
        注销账号不会取消 App Store 里的订阅。订阅了会员的，请先到系统「设置 › Apple ID › 订阅」里取消，否则还会继续扣款。
      </p>
      {!passwordless && (
        <label className="xj-local__field">
          <span>输入密码确认</span>
          <input type="password" autoComplete="current-password" required maxLength={200}
            value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
      )}
      {error && <p className="xj-local__status xj-local__status--err" role="alert">{error}</p>}
      <div className="xj-local__actions">
        <button type="button" className="xj-local__btn" disabled={busy}
          onClick={() => { setOpen(false); setPassword(''); setError('') }}>取消</button>
        <button type="submit" className="xj-local__btn xj-local__btn--danger" disabled={busy}>
          {busy ? '请稍候…' : '永久注销'}
        </button>
      </div>
    </form>
  )
}

export default function AccountPanel() {
  const { signedIn, account } = useAppAccount()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null) // { kind: 'ok'|'err', text }
  const [allowance, setAllowance] = useState(null)

  // 从登录页回来：成功时账号状态已经变了，失败时这里取那句话
  useEffect(() => {
    const onReturn = () => {
      setBusy(false)
      const failed = takeSignInError()
      if (failed) setMessage({ kind: 'err', text: failed })
    }
    window.addEventListener('xj:app-sign-in', onReturn)
    return () => window.removeEventListener('xj:app-sign-in', onReturn)
  }, [])

  // 登录着就问一下账号现在的样子和今天的次数；问不到不显示，不算出错
  useEffect(() => {
    if (!signedIn) { setAllowance(null); return undefined }
    let alive = true
    appClient.me().catch(() => {})
    appClient.allowance().then((value) => { if (alive) setAllowance(value) })
    return () => { alive = false }
  }, [signedIn])

  const signIn = async () => {
    setMessage(null); setBusy(true)
    try {
      await appClient.signIn()
    } catch (error) {
      setMessage({ kind: 'err', text: error?.message || '打不开登录页，请再试一次' })
    }
    // 浏览器打开后人就离开这一页了；回来时由上面的 onReturn 收尾。这里只管别让按钮一直灰着
    setTimeout(() => setBusy(false), 1500)
  }

  const signOut = async () => {
    if (busy) return
    setBusy(true); setMessage(null)
    await appClient.signOut().catch(() => {})
    subscription.reset()
    setBusy(false)
  }

  const toggleImprove = async (event) => {
    const agree = event.target.checked
    try {
      await appClient.setImprove(agree)
    } catch (error) {
      setMessage({ kind: 'err', text: error.message })
    }
  }

  const legal = (
    <p className="xj-local__legal">
      {site.terms && <a href={site.terms} target="_blank" rel="noreferrer">用户协议</a>}
      {site.privacy && <a href={site.privacy} target="_blank" rel="noreferrer">隐私说明</a>}
    </p>
  )

  if (!signedIn) {
    return (
      <section className="xj-local__section">
        <p className="xj-local__lead">
          登录后每天有免费的对话次数。道长与排盘引擎都在你手机里运行，问卦记录只存在这台手机上；
          只有对话内容会经本站转给第三方的模型服务，用来生成回答。
          排盘、图鉴和黄历不登录也能用。
        </p>
        {message && <p className={`xj-local__status xj-local__status--${message.kind}`} role="alert">{message.text}</p>}
        <button type="button" className="xj-local__btn xj-local__btn--primary xj-local__btn--block" disabled={busy} onClick={signIn}>
          {busy ? '正在打开…' : '登录或注册'}
        </button>
        {legal}
      </section>
    )
  }

  return (
    <section className="xj-local__section">
      <dl className="xj-local__facts">
        <div><dt>账号</dt><dd>{nameOf(account)}</dd></div>
        {allowance && <div><dt>今天的次数</dt><dd>还剩 {allowance.remaining} / {allowance.limit}</dd></div>}
      </dl>
      {typeof account?.improve === 'boolean' && (
        <label className="xj-local__check">
          <input type="checkbox" checked={account.improve} onChange={toggleImprove} />
          <span>允许用我的对话改进道长。关掉后，对话只为安全审核保留 30 天。</span>
        </label>
      )}
      <Membership membership={account?.membership || null} legal={legal} />
      {message && <p className={`xj-local__status xj-local__status--${message.kind}`} role="alert">{message.text}</p>}
      <div className="xj-local__foot">
        <button type="button" className="xj-local__link" disabled={busy} onClick={signOut}>退出登录</button>
        <DeleteAccount passwordless={!account?.email} onDone={(text) => { subscription.reset(); setMessage({ kind: 'ok', text }) }} />
      </div>
      {legal}
    </section>
  )
}
