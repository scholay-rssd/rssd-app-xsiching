// 本地模式的模型密钥设置。首次打开（还没有密钥）时全屏引导；之后从顶栏钥匙图标进入。
import { Suspense, lazy, useEffect, useState } from 'react'
import {
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  effectiveApiKey,
  hasUsableConfig,
  maskKey,
  readModelConfig,
  writeModelConfig,
} from './config.js'
import { resetLocalData } from './localApi.js'
import { isDeepSeekUrl } from './providerCompat.js'
import { describeModelFailure } from './modelFailure.js'
import { remountApp } from '../main.jsx'
import { confirmAction } from '../stage/lib/embed.js'
import './local-settings.css'

// 微应用（linux.do 应用广场）：可以不填密钥，走道观代付的每日次数（服务器开放时）；
// 填了自己的密钥则经我们的转发端点交给模型厂商。说明文字与按钮随之不同。
const MINIAPP = import.meta.env.VITE_MINIAPP === '1'
// 手机应用：登录本站的账号就能问，自己的密钥是可选的。账号那一栏只有它有；
// 写成编译期的三元，微应用的单文件包里不会带上它和 Capacitor。
const AccountPanel = MINIAPP ? null : lazy(() => import('../app/AccountPanel.jsx'))

async function probe({ baseUrl, model, apiKey }) {
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: '只回复两个字：在此' }],
      max_tokens: 16,
      // 试连只要一句回话；思考会把这点额度吃光、回一个空串
      ...(isDeepSeekUrl(url) ? { thinking: { type: 'disabled' } } : { enable_thinking: false }),
    }),
    signal: AbortSignal.timeout(20000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const nested = data?.error && typeof data.error === 'object' ? data.error : {}
    const code = data?.code ?? nested.code ?? nested.type
    const friendly = describeModelFailure(
      { status: res.status, code: typeof code === 'string' ? code : null },
      { miniapp: MINIAPP },
    )
    throw new Error(friendly || nested.message || data?.message || `HTTP ${res.status}`)
  }
  return String(data?.choices?.[0]?.message?.content || '').trim() || '（已连通）'
}

export default function LocalSettings() {
  const initial = readModelConfig()
  // 手机应用不在首次打开时拦着：不登录也能排盘、翻图鉴，要对话时再请缘主登录
  const [open, setOpen] = useState(() => MINIAPP && !hasUsableConfig(initial))
  const [firstRun, setFirstRun] = useState(() => MINIAPP && !hasUsableConfig(initial))
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl || DEFAULT_BASE_URL)
  const [model, setModel] = useState(initial?.model || DEFAULT_MODEL)
  const [apiKey, setApiKey] = useState('')
  const [savedKey, setSavedKey] = useState(initial?.apiKey || '')
  const [status, setStatus] = useState(null) // { kind: 'ok'|'err'|'busy', text }

  useEffect(() => {
    const onOpen = () => {
      const cfg = readModelConfig()
      setBaseUrl(cfg?.baseUrl || DEFAULT_BASE_URL)
      setModel(cfg?.model || DEFAULT_MODEL)
      setSavedKey(cfg?.apiKey || '')
      setApiKey('')
      setStatus(null)
      setOpen(true)
    }
    window.addEventListener('xj:open-local-settings', onOpen)
    return () => window.removeEventListener('xj:open-local-settings', onOpen)
  }, [])

  const effectiveKey = apiKey.trim() || savedKey
  const canSave = Boolean(effectiveKey && baseUrl.trim() && model.trim())
  // 微应用里「测试连接」也能测代付那条路：不填密钥就用占位密钥，由转发端点代付
  const canTest = MINIAPP ? Boolean(baseUrl.trim() && model.trim()) : canSave

  const test = async () => {
    setStatus({ kind: 'busy', text: '正在连线模型服务…' })
    try {
      const reply = await probe({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: MINIAPP ? effectiveApiKey({ apiKey: effectiveKey }) : effectiveKey,
      })
      setStatus({ kind: 'ok', text: `连通了，模型回复：${reply}` })
    } catch (error) {
      setStatus({ kind: 'err', text: `没有通过：${String(error?.message || error).slice(0, 160)}` })
    }
  }

  const save = () => {
    const cfg = writeModelConfig({ baseUrl, model, apiKey: effectiveKey })
    setSavedKey(cfg.apiKey)
    setApiKey('')
    setFirstRun(false)
    setOpen(false)
  }

  // 微应用：清掉自己的密钥，回到道观代付
  const useHouseQuota = () => {
    writeModelConfig({ baseUrl: DEFAULT_BASE_URL, model: DEFAULT_MODEL, apiKey: '' })
    setSavedKey('')
    setApiKey('')
    setBaseUrl(DEFAULT_BASE_URL)
    setModel(DEFAULT_MODEL)
    setStatus({ kind: 'ok', text: MINIAPP
      ? '已清除你的密钥，之后的对话使用道观提供的每日次数（若已开放）。'
      : '已清除你的密钥，之后的对话使用登录后的每日次数。' })
  }

  // 登录回来就把面板收起：人是为了接着问才登录的。失败时留着，让他看到那句话
  useEffect(() => {
    if (MINIAPP) return undefined
    const onSignIn = () => { if (hasUsableConfig()) setOpen(false) }
    window.addEventListener('xj:app-sign-in', onSignIn)
    return () => window.removeEventListener('xj:app-sign-in', onSignIn)
  }, [])

  const wipe = async () => {
    // 微应用沙箱里原生 confirm 不弹、直接返回 false，所以走 confirmAction（见 stage/lib/embed.js）
    if (!(await confirmAction(MINIAPP
      ? '清空这个浏览器里你的全部问卦记录？此操作不可撤销。'
      : '清空这台设备上的全部问卦记录？此操作不可撤销。', { okText: '清空' }))) return
    resetLocalData()
    sessionStorage.clear()
    // 微应用里整页跳转会离开应用（iframe 一导航就到论坛去了），改为界面重挂
    if (MINIAPP) {
      setOpen(false)
      remountApp()
      return
    }
    window.location.replace('/')
  }

  if (!open) return null

  const form = (
    <>
      <label className="xj-local__field">
        <span>API Key</span>
        <input
          type="password"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={savedKey ? `已保存 ${maskKey(savedKey)}，留空则不改` : (MINIAPP ? '可不填：使用道观每日次数' : 'sk-…')}
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
        />
      </label>
      <label className="xj-local__field">
        <span>模型</span>
        <input autoCapitalize="off" spellCheck={false} value={model} onChange={(e) => setModel(e.target.value)} />
      </label>
      <label className="xj-local__field">
        <span>Base URL</span>
        <input type="url" autoCapitalize="off" spellCheck={false} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
      </label>

      {status && <p className={`xj-local__status xj-local__status--${status.kind}`}>{status.text}</p>}

      <div className="xj-local__actions">
        <button type="button" className="xj-local__btn" disabled={!canTest || status?.kind === 'busy'} onClick={test}>
          测试连接
        </button>
        <button type="button" className="xj-local__btn xj-local__btn--primary" disabled={!canSave} onClick={save}>
          保存
        </button>
      </div>
    </>
  )

  return (
    <div className="xj-local" role="dialog" aria-modal="true" aria-labelledby="xj-local-title">
      <div className="xj-local__panel">
        <h2 id="xj-local-title" className="xj-local__title">{MINIAPP ? (firstRun ? '先为道长接上灵台' : '模型密钥') : '账号与模型'}</h2>
        {MINIAPP ? (
          <>
            <p className="xj-local__lead">
              道长与排盘引擎都在你的浏览器里运行，问卦记录只存在这个浏览器里。
              对话需要调用模型：不填密钥时使用道观提供的每日次数（若已开放）；
              填上你自己的阿里云百炼千问或 DeepSeek 密钥则不限次数。
              密钥只保存在本机，每次对话时经本应用的转发服务交给模型厂商，转发时不保存、不记录。
            </p>
            {form}
          </>
        ) : (
          <>
            <Suspense fallback={null}><AccountPanel /></Suspense>
            <details className="xj-local__own" open={Boolean(savedKey)}>
              <summary>用自己的模型密钥（可选）</summary>
              <p className="xj-local__lead">
                填了自己的密钥，对话就从手机直连模型服务（支持阿里云百炼千问与 DeepSeek），不占每日次数，也不经过本站。
                密钥只保存在这台手机上。
              </p>
              {form}
            </details>
          </>
        )}

        <div className="xj-local__foot">
          {firstRun ? (
            <button type="button" className="xj-local__link" onClick={() => setOpen(false)}>先随便看看</button>
          ) : (
            <>
              <button type="button" className="xj-local__link" onClick={() => setOpen(false)}>关闭</button>
              {savedKey && (
                <button type="button" className="xj-local__link" onClick={useHouseQuota}>不用自己的密钥</button>
              )}
              <button type="button" className="xj-local__link xj-local__link--danger" onClick={wipe}>清空本机记录</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
