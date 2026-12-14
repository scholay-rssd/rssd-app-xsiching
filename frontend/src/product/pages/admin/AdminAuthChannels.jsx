import { useEffect, useState } from 'react'
import { api, requestJson } from '../../../core/api.js'
import { BRAND_NAME } from '../../../core/brand.js'

// 与模型配置页同一套密钥状态口径：库里有密钥但当前取不出，绝不能显示成「未设置」——
// 那会让管理员顺手重填一次，把还能救回的那把顶掉。
const keyStatus = (set, masked, broken) => {
  if (broken) return '已存在，但当前取不出'
  return set ? masked : '未设置'
}

const saveError = (e) => {
  const detail = e?.data?.detail
  const text = (typeof detail === 'string' && detail)
    || detail?.message || detail?.reason || e?.message || '保存未成功，请稍后重试。'
  return e?.status === 409 ? `${text}（要覆盖请勾选替换确认后再保存。）` : String(text)
}

// 「登录接入」——配的是**缘主**怎么登录（微信、短信通道）。
// 它不是后台登录页；后台登录在 AdminSignIn.jsx。
// 从前这个文件叫 AdminLogin.jsx，名字把两件事混在一起了。
export default function AdminAuthChannels() {
  const [wechat, setWechat] = useState(null)
  const [sms, setSms] = useState(null)
  const [wxForm, setWxForm] = useState({ app_id: '', app_secret: '' })
  const [smsForm, setSmsForm] = useState({
    provider: 'aliyun', access_key_id: '', access_key_secret: '',
    sign_name: '', template_code: '', skip_verify: false,
  })
  const [replaceWx, setReplaceWx] = useState(false)
  const [replaceSms, setReplaceSms] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () => Promise.all([api.getWechat(), api.getSms()]).then(([w, s]) => {
    setWechat(w)
    setSms(s)
    setWxForm({ app_id: w.app_id || '', app_secret: '' })
    setSmsForm({
      provider: s.provider || 'aliyun',
      access_key_id: s.access_key_id || '',
      access_key_secret: '',
      sign_name: s.sign_name || '',
      template_code: s.template_code || '',
      skip_verify: !!s.skip_verify,
    })
    setReplaceWx(false)
    setReplaceSms(false)
  }).catch((e) => setErr(e.message))

  useEffect(() => { load() }, [])

  const wxBroken = !!wechat?.app_secret_broken
  const smsBroken = !!sms?.access_key_secret_broken

  const saveWechat = async (e) => {
    e.preventDefault()
    setBusy(true); setMsg(''); setErr('')
    try {
      const patch = { app_id: wxForm.app_id.trim() }
      if (wxForm.app_secret && (!wxBroken || replaceWx)) patch.app_secret = wxForm.app_secret
      const overwrite = wxBroken && !!patch.app_secret
      if (overwrite) await requestJson('/api/admin/wechat?force=true', { method: 'PUT', body: patch })
      else await api.setWechat(patch)
      await load()
      setMsg('微信登录配置已保存。')
    } catch (e2) {
      setErr(saveError(e2))
    } finally {
      setBusy(false)
    }
  }

  const saveSms = async (e) => {
    e.preventDefault()
    setBusy(true); setMsg(''); setErr('')
    try {
      const patch = {
        provider: smsForm.provider,
        access_key_id: smsForm.access_key_id.trim(),
        sign_name: smsForm.sign_name.trim(),
        template_code: smsForm.template_code.trim(),
        skip_verify: smsForm.skip_verify,
      }
      if (smsForm.access_key_secret && (!smsBroken || replaceSms)) {
        patch.access_key_secret = smsForm.access_key_secret
      }
      const overwrite = smsBroken && !!patch.access_key_secret
      if (overwrite) await requestJson('/api/admin/sms?force=true', { method: 'PUT', body: patch })
      else await api.setSms(patch)
      await load()
      setMsg('短信通道配置已保存。')
    } catch (e2) {
      setErr(saveError(e2))
    } finally {
      setBusy(false)
    }
  }

  const setWx = (k) => (e) => setWxForm({ ...wxForm, [k]: e.target.value })
  const setS = (k) => (e) => setSmsForm({ ...smsForm, [k]: e.target.value })

  return (
    <div className="xj-admin-page">
      <div className="xj-admin-title-row">
        <div>
          <div className="serif xj-admin-title">登录接入</div>
          <p className="xj-muted">
            用户端的两条登录路：微信内一键授权、微信外手机号验证码。两条都没配好时，
            用户仍可作为访客照常问卦；登录用于保存问卦记录，并在更换设备后找回。
          </p>
        </div>
      </div>

      {msg && <div className="xj-ok-msg">{msg}</div>}
      {err && <div className="xj-err">{err}</div>}

      <div className="xj-admin-cols">
        <form className="xj-card xj-form" onSubmit={saveWechat}>
          <h3 className="xj-form-title">微信网页授权</h3>
          <p className="xj-muted">
            需要<b>认证服务号</b>与<b>已备案域名</b>；还要在公众号后台
            「设置与开发 → 公众号设置 → 功能设置」里把本站域名填进「网页授权域名」。
          </p>

          <label className="xj-label">AppID</label>
          <input className="xj-input" placeholder="wx…" value={wxForm.app_id} onChange={setWx('app_id')} />

          <label className="xj-label">AppSecret {wxBroken
            ? <span className="xj-status-warn">（库里有一把，当前取不出）</span>
            : wechat?.app_secret_set && <span className="xj-muted">（已设置，留空则不改）</span>}</label>
          <input className="xj-input" type="password" value={wxForm.app_secret}
                 onChange={setWx('app_secret')}
                 placeholder={wechat?.app_secret_set ? wechat.app_secret_masked : '公众号后台获取'} />
          {wxBroken && (
            <label className="xj-check">
              <input type="checkbox" checked={replaceWx} onChange={(e) => setReplaceWx(e.target.checked)} />
              我确认原密钥不再需要，允许替换
            </label>
          )}

          <button className="xj-btn" disabled={busy}>{busy ? '保存中…' : '保存微信配置'}</button>
        </form>

        <form className="xj-card xj-form" onSubmit={saveSms}>
          <h3 className="xj-form-title">短信验证码</h3>
          <p className="xj-muted">
            阿里云「短信服务」：签名与模板都需先在控制台审核通过，模板正文须包含验证码变量 <code>{'${code}'}</code>。
            未来如接入一键登录，可继续使用同一 AccessKey。
          </p>

          {/* 免验开关放在最上面，且开着时把下面整块通道配置收起来——那些字段
              在免验模式下一个都不会被用到，摆着只会让人以为「配了就生效」。 */}
          <label className="xj-check xj-check-danger">
            <input type="checkbox" checked={smsForm.skip_verify}
                   onChange={(e) => setSmsForm({ ...smsForm, skip_verify: e.target.checked })} />
            测试模式：跳过验证码
          </label>
          {smsForm.skip_verify ? (
            <p className="xj-status-warn">
              <b>开启后不会校验验证码。</b>任何知道手机号的人都可能进入对应账号，绑定手机号时也不会验证。
              仅限联调与内部试用，<b>正式对外前必须关闭</b>。
              开着期间每次放行都会写进服务日志，后端每次启动也会告警。
            </p>
          ) : (
            <>
              <label className="xj-label">通道</label>
              <select className="xj-input" value={smsForm.provider} onChange={setS('provider')}>
                <option value="aliyun">阿里云短信服务</option>
                <option value="fake">开发通道（不发真短信，验证码只打日志）</option>
              </select>
              {smsForm.provider === 'fake' && (
                <p className="xj-status-warn">开发通道：验证码不会发到手机上，只写进服务日志。生产环境务必换回阿里云。</p>
              )}
            </>
          )}

          {!smsForm.skip_verify && smsForm.provider === 'aliyun' && (
            <>
              <label className="xj-label">AccessKey ID</label>
              <input className="xj-input" placeholder="LTAI…" value={smsForm.access_key_id}
                     onChange={setS('access_key_id')} />

              <label className="xj-label">AccessKey Secret {smsBroken
                ? <span className="xj-status-warn">（库里有一把，当前取不出）</span>
                : sms?.access_key_secret_set && <span className="xj-muted">（已设置，留空则不改）</span>}</label>
              <input className="xj-input" type="password" value={smsForm.access_key_secret}
                     onChange={setS('access_key_secret')}
                     placeholder={sms?.access_key_secret_set ? sms.access_key_secret_masked : '建议用子账号 AK'} />
              {smsBroken && (
                <label className="xj-check">
                  <input type="checkbox" checked={replaceSms} onChange={(e) => setReplaceSms(e.target.checked)} />
                  我确认原密钥不再需要，允许替换
                </label>
              )}

              <label className="xj-label">短信签名</label>
              <input className="xj-input" placeholder={BRAND_NAME} value={smsForm.sign_name} onChange={setS('sign_name')} />

              <label className="xj-label">模板 CODE</label>
              <input className="xj-input" placeholder="SMS_123456789" value={smsForm.template_code}
                     onChange={setS('template_code')} />
            </>
          )}

          <button className="xj-btn" disabled={busy}>{busy ? '保存中…' : '保存短信配置'}</button>
        </form>

        <aside className="xj-admin-col-side">
          {wechat && (
            <div className="xj-muted xj-llm-status">
              微信登录：{wechat.enabled ? <b>已开通</b> : <span className="xj-status-warn">未开通（微信内不显示入口）</span>}
              {' '}· 密钥{' '}
              <span className={wxBroken ? 'xj-status-warn' : undefined}>
                {keyStatus(wechat.app_secret_set, wechat.app_secret_masked, wxBroken)}
              </span>
            </div>
          )}
          {sms && (
            <div className="xj-muted xj-llm-status">
              手机号登录：{sms.enabled
                ? <b>已开通（{sms.skip_verify ? '测试模式：跳过验证码' : (sms.provider === 'fake' ? '开发通道' : '阿里云')}）</b>
                : <span className="xj-status-warn">未开通（界面不显示手机号入口）</span>}
              {!sms.skip_verify && (
                <>
                  {' '}· 密钥{' '}
                  <span className={smsBroken ? 'xj-status-warn' : undefined}>
                    {keyStatus(sms.access_key_secret_set, sms.access_key_secret_masked, smsBroken)}
                  </span>
                </>
              )}
            </div>
          )}
          {sms?.skip_verify && (
            <div className="xj-status-warn xj-llm-status">
              <b>测试模式已开启</b>：验证码不会校验，知道手机号即可进入对应账号。正式对外前必须关闭。
            </div>
          )}
          <section className="xj-admin-callout">
            <div>
              <b>防刷已内置，无需另配</b>
              <span>同号 60 秒一条、每日 8 条；验证码 5 分钟过期、错 5 次即作废；按 IP 每小时 20 条封顶。</span>
              <span>手机号明文不入索引：查找用摘要、展示用掩码、全文以密文保存，与生辰档案同一纪律。</span>
            </div>
          </section>
        </aside>
      </div>
    </div>
  )
}
