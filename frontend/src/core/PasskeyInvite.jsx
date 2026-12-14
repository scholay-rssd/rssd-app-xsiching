import { useState } from 'react'
import { passkeyRegister } from './passkey.js'
import { notePasskeyInviteSkipped } from './prefs.js'

// 刚进门那一步的顺水人情：把指纹/面容存在这台设备上，下回免等验证码。
// 三条纪律：可跳过、跳过要记住（别每次都问）、失败也不能挡住缘主往下走。
export default function PasskeyInvite({ onBound, onSkip }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  const bind = async () => {
    if (busy) return
    setBusy(true)
    setNote('')
    try {
      await passkeyRegister()
      onBound()
    } catch (error) {
      if (error?.passkeyAlreadyRegistered) {
        // 这台设备本就存过，等同已绑：不必再劝，也不该报错。
        onBound()
        return
      }
      if (error?.passkeyUnavailable) {
        // 后端还没开这条路，或这台设备不支持：不留错，直接放行。
        onSkip({ silent: true })
        return
      }
      setNote(error?.message || '這次未完成設定，可稍後在「帳號與安全」重試。')
    } finally {
      setBusy(false)
    }
  }

  const skip = () => {
    if (busy) return
    notePasskeyInviteSkipped()
    onSkip({ silent: false })
  }

  return (
    <div className="st-auth-form">
      <p className="st-auth-intro">
        下次可用這台裝置的指紋或面容快速登入，無需等待驗證碼。
      </p>
      {note && <p className="st-auth-message is-error" role="alert">{note}</p>}
      <button type="button" className="st-auth-primary is-block" onClick={bind} disabled={busy}>
        {busy ? '設定中…' : '設定指紋或面容登入'}
      </button>
      <button type="button" className="st-auth-later" onClick={skip} disabled={busy}>
        稍後再說
      </button>
    </div>
  )
}
