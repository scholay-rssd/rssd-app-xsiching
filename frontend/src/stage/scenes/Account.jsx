// 账号与安全场景：一处看清「我是谁、能从哪几条路进来、哪些机子还留着门」。
//
// 两条不能让步的规矩，界面这一侧也得自己站住：
//   · 最后一条能进门的路不许解——按钮灰着还不够，得把缘由说出来；
//   · 拿不准的能力（微信没开通、这台机子不认指纹、接口还没上线）一律收起入口，
//     绝不留一个按下去必然落空的按钮。
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Fingerprint,
  ImageIcon,
  KeyRound,
  Laptop,
  MessageCircle,
  ShieldAlert,
  Smartphone,
  Trash2,
} from 'lucide-react'
import { api } from '../../core/api.js'
import { useAuth } from '../../core/auth.jsx'
import { forgetDevicePrefs, forgetPasskeyOnDevice } from '../../core/prefs.js'
import { clearPhotos } from '../lib/photostore.js'
import { JadeModal, toast, useModal } from '../components/overlays.jsx'
import {
  abortPasskeyRequest,
  passkeyCapable,
  passkeyRegister,
} from '../../core/passkey.js'
import './account.css'

const PROVIDERS = {
  phone: {
    label: '手機號',
    icon: Smartphone,
    blurb: '換裝置後，仍可找回帳號與問卦記錄。',
  },
  wechat: {
    label: '微信',
    icon: MessageCircle,
    blurb: '在微信中開啟本站，即可快速登入。',
  },
  passkey: {
    label: '指紋 · 面容',
    icon: Fingerprint,
    blurb: '下次可用這台裝置的指紋或面容快速登入，不必等待驗證碼。',
  },
  password: {
    label: '信箱與密碼',
    icon: KeyRound,
    blurb: '請在管理台修改登入資訊。',
  },
}

// 微信绑定回来时地址上挂着结果，得当面给个交代
const BIND_RESULT = {
  ok: '微信已綁定',
  conflict: '這個微信已綁定其他帳號，無法重複綁定。',
  already: '你的帳號已綁定微信。',
  retry: '微信綁定未完成，請稍後再試。',
}

const inWechat = () => /micromessenger/i.test(navigator.userAgent || '')

// Python 那边偶有不带时区的时间串，浏览器会当成本地时间读、平白差出几个时辰。
// 没有时区标记的一律按世界时补一个 Z 再解。
function parseTime(value) {
  if (!value) return null
  const text = typeof value === 'string' && !/(Z|[+-]\d{2}:?\d{2})$/.test(value)
    ? `${value}Z`
    : value
  const time = new Date(text)
  return Number.isNaN(time.getTime()) ? null : time
}

function dayText(value) {
  const time = parseTime(value)
  if (!time) return ''
  return `${time.getFullYear()} 年 ${time.getMonth() + 1} 月 ${time.getDate()} 日`
}

// 到期还剩几天。相片那一栏两个按钮已经把文字列挤窄了，再排两个完整日期
// 会在手机上从日期中间断行（实测「2026 年 9 月 3 日」被拆成两行）。
// 「还剩 N 天」既短又正是缘主真正关心的那个数。
function daysLeftText(value) {
  const time = parseTime(value)
  if (!time) return ''
  const days = Math.ceil((time.getTime() - Date.now()) / 86400000)
  if (days <= 0) return '即將到期'
  if (days === 1) return '明天到期'
  return `還剩 ${days} 天`
}

function agoText(value) {
  const time = parseTime(value)
  if (!time) return ''
  const minutes = Math.floor((Date.now() - time.getTime()) / 60000)
  if (minutes < 1) return '剛剛'
  if (minutes < 60) return `${minutes} 分鐘前`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小時前`
  if (minutes < 43200) return `${Math.floor(minutes / 1440)} 天前`
  return dayText(value)
}

// 录好的那把钥匙得有个认得出的名字，总不能在清单里排一串「这台设备」。

// 服务端已经算好了「还剩几种方式、哪一条能解」；界面只照着显示，
// 两边各数各的迟早对不上——那会变成界面说能解、接口说不能解。
function normalizeIdentity(raw) {
  const provider = raw?.provider || ''
  if (!provider || !PROVIDERS[provider]) return null
  return {
    provider,
    ident: String(raw.ident ?? ''),
    label: raw.label || '',
    boundAt: raw.bound_at || null,
    isLast: Boolean(raw.is_last),
    removable: Boolean(raw.removable),
  }
}

const normalizeIdentities = (payload) => (Array.isArray(payload) ? payload : [])
  .map(normalizeIdentity)
  .filter(Boolean)

// 账号中心那一处还没上线时的退路：/api/users/me 早知道有哪几种方式，
// 先把「我从哪几条路进来的」照实说清；改动的按钮等接口上线再出现。
function identitiesFromProfile(user) {
  return (user?.login_methods || [])
    .filter((provider) => PROVIDERS[provider])
    .map((provider) => ({
      provider,
      ident: '',
      label: provider === 'phone'
        ? (user.phone_masked || '已綁定')
        : (user.nickname || PROVIDERS[provider].label),
      boundAt: null,
      isLast: false,
      removable: false,
    }))
}

function normalizeSession(raw, index) {
  return {
    id: String(raw?.id ?? index),
    current: Boolean(raw?.is_current),
    lastSeenAt: raw?.last_seen_at || null,
    createdAt: raw?.created_at || null,
  }
}

const normalizeSessions = (payload) => (Array.isArray(payload) ? payload : [])
  .map(normalizeSession)

// 绑手机：发码仍走登录那条通道（同一张码表、同一套频控），这里只多一步认领。
function PhoneBindPanel({ onBound }) {
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (cooldown <= 0) return undefined
    const timer = window.setTimeout(() => setCooldown((n) => n - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  const phoneOk = /^1\d{10}$/.test(phone)

  const send = async () => {
    if (busy || cooldown > 0) return
    setBusy('send')
    setError('')
    try {
      await api.smsSend(phone)
      setSent(true)
      setCooldown(60)
    } catch (err) {
      setError(err.message || '驗證碼暫時無法送出，請稍後再試。')
    } finally {
      setBusy('')
    }
  }

  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy('bind')
    setError('')
    try {
      const list = await api.bindPhone(phone, code)
      await onBound(list)
    } catch (err) {
      setError(err.message || '手機號暫未綁定，請稍後再試。')
    } finally {
      setBusy('')
    }
  }

  return (
    <form className="st-acct-form" onSubmit={submit}>
      <p className="st-acct-modal-lead">綁定後，換裝置也能找回帳號與問卦記錄。</p>
      <label className="st-acct-field">
        <span>手機號</span>
        <input
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          placeholder="11 位手机号"
          maxLength={11}
          value={phone}
          onChange={(event) => setPhone(event.target.value.replace(/\D/g, '').slice(0, 11))}
          required
        />
      </label>
      <label className="st-acct-field">
        <span>验证码</span>
        <span className="st-acct-code-row">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="6 位数字"
            maxLength={6}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            required
          />
          <button
            type="button"
            className="st-acct-btn"
            onClick={send}
            disabled={!phoneOk || cooldown > 0 || busy === 'send'}
          >
            {cooldown > 0 ? `${cooldown} 秒後重取` : sent ? '重新取得' : '取得驗證碼'}
          </button>
        </span>
      </label>
      {error && <p className="st-acct-error" role="alert">{error}</p>}
      <button
        type="submit"
        className="st-acct-btn st-acct-btn-primary st-acct-btn-block"
        disabled={!phoneOk || code.length < 4 || busy === 'bind'}
      >
        {busy === 'bind' ? '正在綁定…' : '確認綁定'}
      </button>
    </form>
  )
}

export default function Account() {
  const { user, ready, isGuest, logout, openAuth, refreshProfile } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [identities, setIdentities] = useState([])
  const [manageable, setManageable] = useState(true)     // 账号中心那一处上线了没有
  const [loadState, setLoadState] = useState('loading')  // loading | ready | error
  const [methods, setMethods] = useState({ phone: true, wechat: false })
  const [sessions, setSessions] = useState([])
  const [sessionsState, setSessionsState] = useState('loading') // loading | ready | error | off
  const [photos, setPhotos] = useState([])
  const [photosState, setPhotosState] = useState('loading') // loading | ready | error | off
  const [photoRetention, setPhotoRetention] = useState(0)
  const [passkeyOn, setPasskeyOn] = useState(passkeyCapable)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [pendingAsk, setPendingAsk] = useState(null)

  const confirmModal = useModal('acct-confirm')
  const phoneModal = useModal('acct-phone')
  const signedIn = ready && Boolean(user) && !isGuest
  const ownerKey = signedIn ? `${user.role}:${user.id}` : ''
  const ownerKeyRef = useRef(ownerKey)
  const ownerIsCurrent = (expectedOwner) => (
    Boolean(expectedOwner) && ownerKeyRef.current === expectedOwner
  )

  const loadIdentities = useCallback(async () => {
    const expectedOwner = ownerKey
    if (!expectedOwner) return
    try {
      const next = normalizeIdentities(await api.accountIdentities())
      if (ownerKeyRef.current !== expectedOwner) return
      setIdentities(next)
      setManageable(true)
      setLoadState('ready')
    } catch (err) {
      if (ownerKeyRef.current !== expectedOwner) return
      if (err.status === 404) {
        // 这一处还没上线：照实列出已有的方式，改动的按钮先不出现
        setIdentities(identitiesFromProfile(user))
        setManageable(false)
        setLoadState('ready')
        return
      }
      setLoadState('error')
    }
  }, [ownerKey, user])

  const loadSessions = useCallback(async () => {
    const expectedOwner = ownerKey
    if (!expectedOwner) return
    try {
      const next = normalizeSessions(await api.accountSessions())
      if (ownerKeyRef.current !== expectedOwner) return
      setSessions(next)
      setSessionsState('ready')
    } catch (err) {
      if (ownerKeyRef.current !== expectedOwner) return
      setSessionsState(err.status === 404 ? 'off' : 'error')
    }
  }, [ownerKey])

  // 图观留在平台上的图片。**存了就得让人看得见、删得掉**——
  // 后端存的是按当前视觉像素面积预算处理的 JPEG，保留期由后端说了算。
  const loadPhotos = useCallback(async () => {
    const expectedOwner = ownerKey
    if (!expectedOwner) return
    try {
      const data = await api.visionPhotos()
      if (ownerKeyRef.current !== expectedOwner) return
      setPhotos(Array.isArray(data?.photos) ? data.photos : [])
      setPhotoRetention(Number(data?.retention_days) || 0)
      setPhotosState('ready')
    } catch (err) {
      if (ownerKeyRef.current !== expectedOwner) return
      // 404 = 这一版后端还没有这个能力；不是错，只是没有这一栏
      setPhotosState(err.status === 404 ? 'off' : 'error')
    }
  }, [ownerKey])

  const deletePhoto = useCallback(async (photo) => {
    setBusy(`photo:${photo.id}`)
    try {
      await api.visionDeletePhoto(photo.id)
      setPhotos((prev) => prev.filter((p) => p.id !== photo.id))
      toast('照片已刪除')
    } catch {
      toast('照片暫未刪除，請稍後再試')
    } finally {
      setBusy('')
    }
  }, [])

  // 看一眼图片：带当前身份从 backend 取 Blob，不把对象存储地址交给浏览器。
  // object URL 只活一分钟，足够新窗口完成读取，随后主动回收。
  const viewPhoto = useCallback(async (photo) => {
    setBusy(`photo:${photo.id}`)
    let url = ''
    try {
      const { blob } = await api.visionPhoto(photo.id)
      url = URL.createObjectURL(blob)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch {
      toast('照片暫時無法開啟，請稍後再試')
    } finally {
      if (url) window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setBusy('')
    }
  }, [])

  // 账号切换时先于绘制清掉旧登录方式与设备清单；不能让新账号的
  // 页头短暂配上上一个账号的手机、微信或 Passkey。
  useLayoutEffect(() => {
    ownerKeyRef.current = ownerKey
    setIdentities([])
    setLoadState(ownerKey ? 'loading' : 'ready')
    setSessions([])
    setSessionsState(ownerKey ? 'loading' : 'off')
    setPhotos([])
    setPhotosState(ownerKey ? 'loading' : 'off')
    setBusy('')
    setError('')
    setPendingAsk(null)
    abortPasskeyRequest()
    confirmModal.close()
    phoneModal.close()
  }, [confirmModal.close, ownerKey, phoneModal.close])

  useEffect(() => {
    if (!signedIn || !ownerKey) return
    loadIdentities()
    loadSessions()
    loadPhotos()
    // 没开通的登录方式不该出现在界面上（这一条后端说了算）
    api.loginMethods().then(setMethods).catch(() => {})
  }, [signedIn, ownerKey, loadIdentities, loadSessions, loadPhotos])

  // 从微信那边跳回来时地址上挂着结果码：当面说一句，再把它从地址里抹掉，
  // 免得刷新一次又报一遍喜。
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const outcome = params.get('bind')
    if (!outcome) return
    toast(BIND_RESULT[outcome] || BIND_RESULT.retry)
    if (outcome === 'ok') {
      // 微信回跳已经在后端完成绑定；同步 /me，不能只刷新本页的 identities 清单。
      refreshProfile(ownerKey).catch(() => {})
    }
    params.delete('bind')
    const query = params.toString()
    navigate(`${location.pathname}${query ? `?${query}` : ''}`, { replace: true })
  }, [location.search, location.pathname, navigate, ownerKey, refreshProfile])

  const phone = useMemo(() => identities.find((item) => item.provider === 'phone'), [identities])
  const wechat = useMemo(() => identities.find((item) => item.provider === 'wechat'), [identities])
  const passkeys = useMemo(
    () => identities.filter((item) => item.provider === 'passkey'),
    [identities],
  )
  const password = useMemo(
    () => identities.find((item) => item.provider === 'password'),
    [identities],
  )
  // 「初次登门」用账号自己的建立时间（users.created_at，随 /api/users/me 下发）。
  // 从前拿「最早一条登录方式的绑定时间」估——那对老用户会显示得比真实入册日晚。
  // 老后端没有这个字段时才退回估值，不编也不空着。
  const earliestBound = useMemo(() => user?.created_at || identities
    .map((item) => item.boundAt)
    .filter(Boolean)
    .sort()[0] || null, [user, identities])

  const askConfirm = (payload) => {
    setPendingAsk(payload)
    confirmModal.open()
  }

  const runConfirm = () => {
    const task = pendingAsk?.run
    confirmModal.close()
    task?.()
  }

  const unbind = async (identity) => {
    const expectedOwner = ownerKeyRef.current
    if (!expectedOwner) return
    setBusy(`unbind:${identity.provider}:${identity.ident}`)
    setError('')
    try {
      const left = normalizeIdentities(await api.unbindIdentity(identity.provider, identity.ident))
      if (!ownerIsCurrent(expectedOwner)) return
      setIdentities(left)
      // 本机标记只用于把 Passkey 入口置顶；没有标记也仍可尝试系统同步的可发现凭据。
      if (!left.some((item) => item.provider === 'passkey')) forgetPasskeyOnDevice()
      await refreshProfile(expectedOwner).catch(() => {})
      if (ownerIsCurrent(expectedOwner)) toast('登入方式已解除')
    } catch (err) {
      if (ownerIsCurrent(expectedOwner)) setError(err.message || '登入方式暫未解除，請稍後再試。')
    } finally {
      if (ownerIsCurrent(expectedOwner)) setBusy('')
    }
  }

  const askUnbind = (identity, name) => askConfirm({
    title: `解除${name}登入`,
    lead: `解除後，下次不能再用${name}登入，請確認仍有其他可用方式。`,
    note: '問卦記錄與檔案不受影響。',
    action: '確認解除',
    danger: true,
    run: () => unbind(identity),
  })

  const bindWechat = async () => {
    const expectedOwner = ownerKeyRef.current
    if (!expectedOwner) return
    setBusy('wechat')
    setError('')
    try {
      const data = await api.accountWechatBind('/account')
      if (!ownerIsCurrent(expectedOwner)) return
      if (!data?.url) throw new Error('微信綁定暫時無法開始，請稍後再試。')
      window.location.href = data.url
    } catch (err) {
      if (ownerIsCurrent(expectedOwner)) {
        setBusy('')
        setError(err.message || '微信綁定暫未完成，請稍後再試。')
      }
    }
  }

  const addPasskey = async () => {
    const expectedOwner = ownerKeyRef.current
    if (!expectedOwner) return
    setBusy('passkey')
    setError('')
    try {
      // 登录弹窗与本页共用 core/passkey.js 这一份：翻译、能力探测、错误话术、
      // 「本机记号」全在里面（passkeyRegister 成功后自会 markPasskeyOnDevice）。
      // 两处各写一份的年代，改一处忘一处只是迟早的事。
      await passkeyRegister({
        stillCurrent: () => ownerIsCurrent(expectedOwner),
      })
      if (!ownerIsCurrent(expectedOwner)) return
      await loadIdentities()
      await refreshProfile(expectedOwner).catch(() => {})
      if (ownerIsCurrent(expectedOwner)) toast('這台裝置已可使用指紋或面容登入')
    } catch (err) {
      if (!ownerIsCurrent(expectedOwner) || err.passkeyIdentityChanged) return
      if (err.passkeyUnavailable) {
        // 这条路走不通（后端未开/设备不支持）：整块收起，别留一个按下去必然落空的按钮
        setPasskeyOn(false)
        toast('這台裝置暫不支援，請先使用手機號或微信登入')
      } else if (err.passkeyCancelled) {
        // 中途取消不算错，不必红字吓人
        toast('設定已取消，之後可隨時再試')
      } else if (err.passkeyAlreadyRegistered) {
        setError('這台裝置已設定過指紋或面容登入。')
      } else {
        setError(err.message || '指紋或面容登入暫未設定，請稍後再試。')
      }
    } finally {
      if (ownerIsCurrent(expectedOwner)) setBusy('')
    }
  }

  // 本机也被踢掉时（服务端认不出哪条会话是你手上这台，或你就是要退这一台）：
  // 当场把本机会话清干净，别让界面继续装作还登着。
  // 返回 true 表示「本机也在被退之列」，此时话已说过，调用方不必再报一次喜。
  const afterRevoke = async (result, expectedOwner) => {
    if (!ownerIsCurrent(expectedOwner)) return null
    if (result?.self_revoked) {
      await logout()
      toast('這台裝置已退出，請重新登入')
      return true
    }
    if (!ownerIsCurrent(expectedOwner)) return null
    setSessions(normalizeSessions(result?.sessions))
    return false
  }

  const revokeSession = async (session) => {
    const expectedOwner = ownerKeyRef.current
    if (!expectedOwner) return
    setBusy(`session:${session.id}`)
    setError('')
    try {
      const selfGone = await afterRevoke(
        await api.revokeAccountSession(session.id),
        expectedOwner,
      )
      if (selfGone === false && ownerIsCurrent(expectedOwner)) toast('該裝置已退出')
    } catch (err) {
      if (ownerIsCurrent(expectedOwner)) setError(err.message || '裝置暫未退出，請稍後再試。')
    } finally {
      if (ownerIsCurrent(expectedOwner)) setBusy('')
    }
  }

  const revokeOthers = async () => {
    const expectedOwner = ownerKeyRef.current
    if (!expectedOwner) return
    setBusy('others')
    setError('')
    try {
      const selfGone = await afterRevoke(
        await api.revokeOtherAccountSessions(),
        expectedOwner,
      )
      if (selfGone === false && ownerIsCurrent(expectedOwner)) toast('其他裝置已全部退出')
    } catch (err) {
      if (ownerIsCurrent(expectedOwner)) setError(err.message || '其他裝置暫未退出，請稍後再試。')
    } finally {
      if (ownerIsCurrent(expectedOwner)) setBusy('')
    }
  }

  const doLogout = async () => {
    setBusy('logout')
    try {
      await logout()
      toast('已退出帳號')
    } catch {
      setError('退出暫未完成，請稍後再試。')
    } finally {
      setBusy('')
    }
  }

  const removeAccount = async () => {
    setBusy('delete')
    setError('')
    try {
      await api.deleteMe()
      // 账号没了，本机的痕迹也要一起没：人脸/手掌缩略图存在 IndexedDB（比生辰更
      // 不可撤回），「上次用 138****1111 登录」存在 localStorage。留着它们，
      // 下一个用这台设备的人还能看见前一个人的脸。
      await clearPhotos().catch(() => {})
      forgetDevicePrefs()
      // 本页所有状态都不再作数：整页回大殿，从头开一份本机命簿
      window.location.replace('/')
    } catch (err) {
      setError(err.message || '帳號暫未註銷，現有資料仍在，請稍後再試。')
      setBusy('')
    }
  }

  const displayName = wechat?.label || user?.nickname
    || phone?.label || user?.phone_masked || '我的帳號'

  const unbindButton = (identity, name) => {
    if (!manageable || !identity?.ident) return null
    if (identity.provider === 'password') return null
    // 只剩这一条路时不许解。灰着不说话等于让人对着一个坏按钮猜谜，
    // 缘由必须写在旁边。
    if (!identity.removable) {
      return (
        <span className="st-acct-row-locked">
          <button type="button" className="st-acct-btn st-acct-btn-slim" disabled>解除</button>
          <small>
            {identity.isLast
              ? '這是目前唯一的登入方式，請先新增另一種方式再解除綁定。'
              : '目前無法解除這種登入方式。'}
          </small>
        </span>
      )
    }
    return (
      <button
        type="button"
        className="st-acct-btn st-acct-btn-slim"
        onClick={() => askUnbind(identity, name)}
        disabled={busy === `unbind:${identity.provider}:${identity.ident}`}
      >
        解除
      </button>
    )
  }

  const methodRow = ({ provider, identity, name, detail, extra }) => {
    const Icon = PROVIDERS[provider].icon
    return (
      <li className="st-acct-row" key={`${provider}:${identity?.ident || 'none'}`}>
        <span className="st-acct-row-icon" aria-hidden="true"><Icon size={17} /></span>
        <span className="st-acct-row-text">
          <b>{name}</b>
          <small>{detail}</small>
        </span>
        {extra}
      </li>
    )
  }

  const boundDetail = (identity, fallback) => [
    identity.label || fallback,
    identity.boundAt ? `${dayText(identity.boundAt)}綁定` : '',
  ].filter(Boolean).join(' · ')

  return (
    <section className="st-scene st-account" aria-label="帳號與安全">
      <div className="st-account-bg" aria-hidden="true" />

      <header className="st-acct-head">
        <h2>帳號與安全</h2>
        <p>在這裡管理登入方式、已登入裝置和圖像觀察照片。問卦記錄與檔案可前往檔案頁查看。</p>
      </header>

      <main className="st-acct-body">
        {!ready && <p className="st-acct-hint" role="status">正在載入這台裝置上的問卦記錄…</p>}

        {signedIn && loadState === 'loading' && (
          <p className="st-acct-hint" role="status">正在確認帳號身分…</p>
        )}

        {ready && !signedIn && (
          <section className="st-acct-card">
            <p className="st-acct-lead">
              你目前以訪客身分使用。問卦記錄只保存在這台裝置上，清除瀏覽器資料後可能遺失。
            </p>
            <button
              type="button"
              className="st-acct-btn st-acct-btn-primary st-acct-btn-block"
              onClick={() => openAuth({ returnTo: '/account' })}
            >
              登入並保存問卦記錄
            </button>
          </section>
        )}

        {signedIn && loadState === 'error' && (
          <section className="st-acct-card">
            <p className="st-acct-lead">帳號資料暫時無法載入。</p>
            <button type="button" className="st-acct-btn" onClick={loadIdentities}>再試一次</button>
          </section>
        )}

        {signedIn && loadState === 'ready' && (
          <>
            {error && <p className="st-acct-error" role="alert">{error}</p>}

            {/* ① 你是谁 */}
            <section className="st-acct-card st-acct-me">
              <span className="st-acct-face" aria-hidden="true">緣</span>
              <span className="st-acct-me-text">
                <b>{displayName}</b>
                <small>
                  {earliestBound ? `首次登入 ${dayText(earliestBound)}` : '帳號已建立'}
                </small>
              </span>
              <button
                type="button"
                className="st-acct-btn st-acct-btn-slim"
                onClick={() => askConfirm({
                  title: '退出帳號',
                  lead: '退出後，這台裝置需要重新登入；帳號中的問卦記錄與檔案仍會保留。',
                  action: '退出',
                  run: doLogout,
                })}
                disabled={busy === 'logout'}
              >
                退出
              </button>
            </section>

            {/* ② 能从哪几条路进来 */}
            <section className="st-acct-card" aria-labelledby="acct-methods">
              <h3 id="acct-methods" className="st-acct-card-title">登入方式</h3>
              <p className="st-acct-card-note">請至少保留一種可用方式，方便下次登入。</p>
              <ul className="st-acct-list">
                {methodRow({
                  provider: 'phone',
                  identity: phone,
                  name: PROVIDERS.phone.label,
                  detail: phone
                    ? boundDetail(phone, user?.phone_masked || '已綁定')
                    : PROVIDERS.phone.blurb,
                  extra: phone
                    ? unbindButton(phone, '手機號')
                    : (methods.phone && manageable ? (
                      <button
                        type="button"
                        className="st-acct-btn st-acct-btn-slim st-acct-btn-primary"
                        onClick={phoneModal.open}
                      >
                        綁定
                      </button>
                    ) : null),
                })}

                {/* 微信这条路本站没开通、缘主也没绑过时，连提都不必提 */}
                {(wechat || methods.wechat) && methodRow({
                  provider: 'wechat',
                  identity: wechat,
                  name: PROVIDERS.wechat.label,
                  detail: wechat
                    ? boundDetail(wechat, '已綁定')
                    : (inWechat()
                      ? PROVIDERS.wechat.blurb
                      : '請在微信中開啟這一頁，再完成綁定。'),
                  extra: wechat
                    ? unbindButton(wechat, '微信')
                    : (methods.wechat && manageable && inWechat() ? (
                      <button
                        type="button"
                        className="st-acct-btn st-acct-btn-slim st-acct-btn-primary"
                        onClick={bindWechat}
                        disabled={busy === 'wechat'}
                      >
                        綁定
                      </button>
                    ) : null),
                })}

                {/* 后台账号才有的那一套；解绑不在这里办，只让它出现在清单上 */}
                {password && methodRow({
                  provider: 'password',
                  identity: password,
                  name: PROVIDERS.password.label,
                  detail: `${password.label || '管理台帳號'} · ${PROVIDERS.password.blurb}`,
                  extra: null,
                })}
              </ul>
              {!manageable && (
                <p className="st-acct-card-note">目前只能查看登入方式，暫時無法修改。</p>
              )}
            </section>

            {/* ③ 指纹 / 面容：这台机子做不到就整块不提，免得平添一句废话 */}
            {passkeyOn && (
              <section className="st-acct-card" aria-labelledby="acct-passkey">
                <h3 id="acct-passkey" className="st-acct-card-title">指紋 · 面容</h3>
                <p className="st-acct-card-note">
                  {PROVIDERS.passkey.blurb}指紋或面容資料只由裝置系統保管，本站無法讀取。
                </p>
                {passkeys.length > 0 && (
                  <ul className="st-acct-list">
                    {passkeys.map((item) => methodRow({
                      provider: 'passkey',
                      identity: item,
                      name: item.label || '這台裝置',
                      detail: item.boundAt ? `${dayText(item.boundAt)}設定` : '已設定',
                      extra: unbindButton(item, '指紋或面容'),
                    }))}
                  </ul>
                )}
                <button
                  type="button"
                  className="st-acct-btn st-acct-btn-block"
                  onClick={addPasskey}
                  disabled={busy === 'passkey'}
                >
                  {busy === 'passkey' ? '請按系統提示操作…' : '設定指紋或面容登入'}
                </button>
              </section>
            )}

            {/* ④ 还有哪些机子留着门 */}
            {sessionsState !== 'off' && (
              <section className="st-acct-card" aria-labelledby="acct-devices">
                <h3 id="acct-devices" className="st-acct-card-title">已登入裝置</h3>
                {sessionsState === 'loading' && <p className="st-acct-card-note">正在載入裝置…</p>}
                {sessionsState === 'error' && (
                  <p className="st-acct-card-note">
                    暫時無法載入裝置列表。
                    <button type="button" className="st-acct-link" onClick={loadSessions}>重試</button>
                  </p>
                )}
                {sessionsState === 'ready' && sessions.length === 0 && (
                  <p className="st-acct-card-note">目前沒有其他已登入裝置。</p>
                )}
                {sessionsState === 'ready' && sessions.length > 0 && (
                  <ul className="st-acct-list">
                    {sessions.map((session) => (
                      <li className="st-acct-row" key={session.id}>
                        <span className="st-acct-row-icon" aria-hidden="true"><Laptop size={17} /></span>
                        <span className="st-acct-row-text">
                          <b>
                            {session.current ? '目前這台裝置' : '其他裝置'}
                            {session.current && <em className="st-acct-tag">目前</em>}
                          </b>
                          <small>
                            {[
                              session.lastSeenAt ? `${agoText(session.lastSeenAt)}使用` : '暫無活動記錄',
                              session.createdAt ? `${dayText(session.createdAt)}登入` : '',
                            ].filter(Boolean).join(' · ')}
                          </small>
                        </span>
                        <button
                          type="button"
                          className="st-acct-btn st-acct-btn-slim"
                          onClick={() => askConfirm({
                            title: session.current ? '退出這台裝置' : '退出該裝置',
                            lead: session.current
                              ? '退出後，這台裝置需要重新登入。'
                              : '該裝置會立即退出，下次使用時需要重新登入。',
                            action: '確認退出',
                            danger: true,
                            run: () => revokeSession(session),
                          })}
                          disabled={busy === `session:${session.id}`}
                        >
                          退出
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {sessionsState === 'ready' && sessions.length > 0 && (
                  <button
                    type="button"
                    className="st-acct-btn st-acct-btn-block"
                    onClick={() => askConfirm({
                      title: '退出其他裝置',
                      lead: '除目前這台裝置外，其他裝置都會立即退出；下次使用時需要重新登入。',
                      note: '若手機遺失或曾在他人裝置登入，可用這項操作保護帳號。'
                        + '若系統無法辨認目前裝置，這台也可能退出，重新登入即可。',
                      action: '確認退出其他裝置',
                      danger: true,
                      run: revokeOthers,
                    })}
                    disabled={busy === 'others'}
                  >
                    {busy === 'others' ? '正在退出…' : '退出其他所有裝置'}
                  </button>
                )}
              </section>
            )}


            {/* 图观留下的图片。人脸与手掌是最敏感的一类，所以这一栏必须存在：
                存了却看不见、删不掉，比不存更糟。 */}
            {photosState !== 'off' && (
              <section className="st-acct-card" aria-labelledby="acct-photos">
                <h3 id="acct-photos" className="st-acct-card-title">圖像觀察中保存的照片</h3>
                {photosState === 'loading' && <p className="st-acct-card-note">正在載入照片…</p>}
                {photosState === 'error' && (
                  <p className="st-acct-card-note">
                    暫時無法載入照片。
                    <button type="button" className="st-acct-link" onClick={loadPhotos}>重試</button>
                  </p>
                )}
                {photosState === 'ready' && photos.length === 0 && (
                  <p className="st-acct-card-note">
                    目前沒有保存的照片。
                    {photoRetention > 0 && `圖像觀察使用的照片會保留 ${photoRetention} 天，到期自動刪除。`}
                  </p>
                )}
                {photosState === 'ready' && photos.length > 0 && (
                  <>
                    <p className="st-acct-card-note">
                      {`圖像觀察使用的照片會保留 ${photoRetention} 天，到期自動刪除。`}
                      你也可以隨時手動刪除；註銷帳號時會一併清除。
                    </p>
                    <ul className="st-acct-list">
                      {photos.map((photo) => (
                        <li className="st-acct-row" key={photo.id}>
                          <span className="st-acct-row-icon" aria-hidden="true"><ImageIcon size={17} /></span>
                          <span className="st-acct-row-text">
                            <b>圖像觀察照片</b>
                            <small>
                              {[
                                // 相片最多留 30 天，写年份纯属占地方（手机上会把日期挤断行）。
                                // 用页面已有的相对写法：「26 天前看的 · 还剩 4 天」，一眼就够。
                                photo.created_at ? `${agoText(photo.created_at)}上傳` : '',
                                photo.expires_at ? daysLeftText(photo.expires_at) : '',
                              ].filter(Boolean).join(' · ')}
                            </small>
                          </span>
                          <button
                            type="button"
                            className="st-acct-btn st-acct-btn-slim"
                            onClick={() => viewPhoto(photo)}
                            disabled={busy === `photo:${photo.id}`}
                          >
                            查看
                          </button>
                          <button
                            type="button"
                            className="st-acct-btn st-acct-btn-slim"
                            onClick={() => askConfirm({
                              title: '刪除這張照片',
                              lead: '刪除後無法復原。',
                              // 不要在这里指路到「清空长期记忆」——真实 UI 里没有那个入口
                              // （/api/me/memory/all 只有 API，前端零入口），指过去等于让人扑空。
                              note: '刪除照片不會同時刪除已保存的文字觀察記錄。',
                              action: '確認刪除',
                              danger: true,
                              run: () => deletePhoto(photo),
                            })}
                            disabled={busy === `photo:${photo.id}`}
                          >
                            刪除
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            )}

            {/* ⑤ 走到这一步就没有回头路 */}
            <section className="st-acct-card st-acct-danger" aria-labelledby="acct-danger">
              <h3 id="acct-danger" className="st-acct-card-title">
                <ShieldAlert size={16} aria-hidden="true" />
                註銷帳號
              </h3>
              <p className="st-acct-card-note">
                註銷後，問卦記錄、檔案與圖鑑都會永久刪除，且無法復原。
              </p>
              <button
                type="button"
                className="st-acct-btn st-acct-btn-danger st-acct-btn-block"
                onClick={() => askConfirm({
                  title: '註銷帳號',
                  lead: '註銷後，帳號中的問卦記錄、檔案與圖鑑都會永久刪除。',
                  note: '這項操作無法復原。若只想離開目前裝置，退出帳號即可。',
                  action: '確認註銷帳號',
                  danger: true,
                  run: removeAccount,
                })}
                disabled={busy === 'delete'}
              >
                <Trash2 size={15} aria-hidden="true" />
                {busy === 'delete' ? '正在註銷…' : '註銷帳號'}
              </button>
            </section>
          </>
        )}
      </main>

      <JadeModal
        modal={confirmModal}
        title={pendingAsk?.title || '請再次確認'}
        footer={(
          <div className="st-acct-modal-actions">
            <button type="button" className="st-acct-btn" onClick={confirmModal.close}>取消</button>
            <button
              type="button"
              className={pendingAsk?.danger
                ? 'st-acct-btn st-acct-btn-danger'
                : 'st-acct-btn st-acct-btn-primary'}
              onClick={runConfirm}
            >
              {pendingAsk?.action || '確認'}
            </button>
          </div>
        )}
      >
        <p className="st-acct-modal-lead">{pendingAsk?.lead}</p>
        {pendingAsk?.note && <p className="st-acct-modal-note">{pendingAsk.note}</p>}
      </JadeModal>

      <JadeModal modal={phoneModal} title="綁定手機號">
        <PhoneBindPanel
          onBound={async (list) => {
            const expectedOwner = ownerKey
            if (!ownerIsCurrent(expectedOwner)) return
            phoneModal.close()
            setIdentities(normalizeIdentities(list))
            await refreshProfile(expectedOwner).catch(() => {})
            if (ownerIsCurrent(expectedOwner)) toast('手機號已綁定')
          }}
        />
      </JadeModal>
    </section>
  )
}
