import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { api } from './api.js'
import { clearPhotos } from '../stage/lib/photostore.js'
import { passkeyAssertLogin } from './passkey.js'
import {
  forgetSignedInHints,
  markPasskeyOnDevice,
  rememberLoginMethod,
  takeLoginIntent,
} from './prefs.js'
import {
  acceptAuthenticatedSession,
  ensureAccessToken,
  refreshAccessToken,
  resetClientSession,
  SESSION_RENEWED_EVENT,
  startGuestSession,
} from './session.js'

const Ctx = createContext(null)

const identityKey = (profile) => (
  profile?.id && profile?.role ? `${profile.role}:${profile.id}` : ''
)

// 人人皆有稳定的设备身份：启动优先凭 HttpOnly cookie 接续原会话，确实没有时
// 才创建访客。登录/注册由服务端把当前设备访客原地升级或原子合并到正式账户。
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const userRef = useRef(null)
  const [ready, setReady] = useState(false)
  const [authPrompt, setAuthPrompt] = useState({ open: false, returnTo: null })

  const commitUser = useCallback((profile) => {
    userRef.current = profile
    setUser(profile)
  }, [])

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        await ensureAccessToken()
        const me = await api.me()
        if (alive) commitUser(me)
        // 微信授权要整页跳出去再跳回来，登录成功这件事只能在回站时认出来：
        // 确认已是正式身份，才把出发前记下的去向转成「上次登录方式」。
        if (me?.role && me.role !== 'guest') {
          const intent = takeLoginIntent()
          if (intent) rememberLoginMethod(intent, me.phone_masked)
        }
      } catch {
        // 网络暂时不可用时不清设备会话；下一次请求仍会继续接续。
      } finally {
        if (alive) setReady(true)
      }
    })()
    return () => { alive = false }
  }, [commitUser])

  // access token 失效后若设备会话恢复成了另一身份（例如另一标签页刚登录，
  // 或设备会话确实失效而回到访客），同步刷新账号 UI，避免“界面说已登录、
  // 实际请求已是访客”的错位。
  useEffect(() => {
    let alive = true
    const syncIdentity = () => {
      api.me()
        .then((profile) => { if (alive) commitUser(profile) })
        .catch(() => {})
    }
    window.addEventListener(SESSION_RENEWED_EVENT, syncIdentity)
    return () => {
      alive = false
      window.removeEventListener(SESSION_RENEWED_EVENT, syncIdentity)
    }
  }, [commitUser])

  const isGuest = user?.role === 'guest'

  const afterAuth = async (result, wasGuest, method) => {
    // 服务端只有在设备访客迁移/升级完整成功后才返回 token；失败的非 2xx 会
    // 原样抛给登录弹窗，绝不出现「已登录但资料没迁完」的静默半成功。
    acceptAuthenticatedSession(result)
    let profile
    try {
      profile = await api.me()
    } catch (error) {
      error.sessionAccepted = true
      throw error
    }
    commitUser(profile)
    // 只在真的进来了之后才记；记的也只是「哪条路」和服务端给的掩码。
    rememberLoginMethod(method, profile?.phone_masked)
    const migrationSummary = result.migration_summary
    const migration = {
      migrated: Boolean(result.migrated),
      summary: migrationSummary || null,
      message: typeof migrationSummary === 'string'
        ? migrationSummary
        : migrationSummary?.message || null,
    }
    return {
      ...profile,
      migration,
      device_data_claimed: wasGuest && result.migrated !== false,
    }
  }

  // 手机号验证码登录：与邮箱登录同一条善后路径（合并本机卦历、写设备会话）
  const smsLogin = async (phone, code) => {
    const wasGuest = isGuest
    const result = await api.smsLogin(phone, code)
    return afterAuth(result, wasGuest, 'phone')
  }

  // 指纹/面容：同一条善后路径。接口未开通时 passkeyAssertLogin 抛的
  // passkeyUnavailable 原样上抛，由弹窗静默换回验证码。
  const passkeyLogin = async () => {
    const wasGuest = isGuest
    const result = await passkeyAssertLogin()
    const profile = await afterAuth(result, wasGuest, 'passkey')
    markPasskeyOnDevice()
    return profile
  }

  // 邮箱口令的 login / register 已删：那两个端点在后端也删了。
  // 缘主的入口是手机号 / 微信 / Passkey / 访客；管理员走 /admin/login，
  // 两套凭证互不通用（见 core/adminSession.js）。
  // 绑定新方式（如 Passkey）之后 login_methods 会变，拉一次让账号界面跟上。
  const refreshProfile = useCallback(async (expectedOwner = identityKey(userRef.current)) => {
    const profile = await api.me()
    // 账号中心里的绑定/解绑请求可能与另一处登录或退出交错。旧请求返回后只能
    // 刷新它发起时的账号，不能把旧 /me 响应重新盖到新身份上。
    if (expectedOwner && identityKey(userRef.current) !== expectedOwner) {
      return userRef.current
    }
    if (expectedOwner && identityKey(profile) !== expectedOwner) {
      return userRef.current
    }
    commitUser(profile)
    return profile
  }, [commitUser])

  const logout = async () => {
    // 只有服务端 logout 本身失败，才算没有退出。204 一回来，正式会话已经吊销；
    // 后续新建访客只是让页面继续可用，失败不能反过来把「已退出」说成失败。
    await api.logout()
    resetClientSession()
    // 「这台机子不再是我的」也包括那半个手机号：掩码留在本机就等于留了个指认。
    forgetSignedInHints()
    // 图观的缩略图存在本机（photostore.js，人脸/手掌从不上行）。
    // 退出登录就是「这台机子不再是我的」那一刻——本机留着的照片要跟着走。
    clearPhotos()
    commitUser(null)
    try {
      await startGuestSession()
      const guest = await api.me()
      commitUser(guest)
      return guest
    } catch {
      return null
    }
  }

  const openAuth = useCallback((options = {}) => {
    const fallback = `${window.location.pathname}${window.location.search}${window.location.hash}`
    const returnTo = typeof options === 'string'
      ? options
      : options.returnTo || fallback
    setAuthPrompt({ open: true, returnTo })
  }, [])

  const closeAuth = useCallback(() => {
    setAuthPrompt((current) => ({ ...current, open: false }))
  }, [])

  const value = useMemo(() => ({
    user,
    ready,
    isGuest,
    smsLogin,
    passkeyLogin,
    logout,
    refreshProfile,
    authPrompt,
    openAuth,
    closeAuth,
  }), [user, ready, isGuest, authPrompt, openAuth, closeAuth])

  return (
    <Ctx.Provider value={value}>
      {children}
    </Ctx.Provider>
  )
}

export const useAuth = () => useContext(Ctx)
