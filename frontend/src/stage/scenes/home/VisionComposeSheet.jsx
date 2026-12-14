import { useEffect, useRef, useState } from 'react'
import { Camera, FileImage, ImagePlus, X } from 'lucide-react'
import { api } from '../../../core/api.js'
import { JadeModal, useModal } from '../../components/overlays.jsx'
import { compressImageFile } from '../../lib/compressImage.js'
import {
  presentationRecord as visionPresentation,
  visionAccept,
  visionCapability,
} from '../../lib/agentPresentation.js'

/** 图观提交的回执：与仪式回执同一族——「我交了什么」得看得见，且要能跨重进。
 *
 * 不回显原图，也不回显整段摘要：前者是敏感照片（只留在本机，见 photostore.js），
 * 后者是给模型的载荷。回执文案由 Agent presentation 直接提供。
 */
export function visionReceipt(card) {
  const receipt = visionPresentation(card.payload).receipt || {}
  return {
    kind: 'vision',
    title: typeof receipt.title === 'string' ? receipt.title : (card.title || '图像观察已呈'),
    chips: Array.isArray(receipt.chips)
      ? receipt.chips.filter((chip) => typeof chip === 'string')
      : [],
    note: typeof receipt.note === 'string' ? receipt.note : '',
  }
}

/** Agent 为对话回放生成的可持久化投影。
 *
 * 即时结果可带临时图层需要的几何数据；人脸框、掌纹折线等哪些应被剥离，
 * 必须由 Agent 能力的输出协议决定。前端只接受 `record`，不再重复实现一份领域最小化规则。
 */
export function stripForRecord(payload = {}) {
  const record = payload?.record
  const safeRecord = record && typeof record === 'object' && !Array.isArray(record) ? record : {}
  const presentation = visionPresentation(payload)
  return Object.keys(presentation).length > 0
    ? { ...safeRecord, presentation }
    : safeRecord
}

export function visionContinuation(card) {
  const handoff = card.payload?.handoff
  return typeof handoff === 'string' ? handoff.trim() : ''
}

/** 两条视觉入口共用同一份明确授权文案与控件。
 *
 * purpose 使用 Agent capability 给出的可读标题；真正提交的 purpose 枚举与
 * consent_version 仍由调用方一并交给后端校验。换图时调用方必须把 checked 重置。
 */
/**
 * 图片处理说明的同意项：一行——勾选框、「我已阅读并同意」、一个打开说明全文的链接。
 * 从前整段说明排在勾选框旁边，窄屏上被挤成每行两三个字的一竖条。
 */
export function VisionConsentControl({
  checked,
  onChange,
  purposeTitle,
  retentionDays = 0,
  imageStored = false,
  className = '',
  disabled = false,
}) {
  const terms = useModal('vision-terms')
  const purpose = purposeTitle || '圖像觀察'
  return (
    <div className={`agh-vision-consent ${className || 'agh-vision-sheet__consent'}`}>
      <label className="agh-vision-consent__check">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>我已閱讀並同意</span>
      </label>
      <button type="button" className="agh-vision-consent__link" onClick={terms.open}>
        圖片處理說明
      </button>
      <JadeModal modal={terms} title="圖片處理說明" className="agh-vision-terms" plain>
        <ul className="agh-vision-terms__list">
          <li>這張圖片只用於本次「{purpose}」。</li>
          <li>圖片會發送給第三方 AI 圖像分析服務，由它給出觀察結果。</li>
          <li>
            {imageStored && retentionDays > 0
              ? `圖片將在本站保存 ${retentionDays} 天，可隨時在「帳號與安全」中刪除。`
              : '圖片不會保存，只用於本次分析。'}
          </li>
          <li>請只上傳本人的，或已徵得當事人同意的圖片。</li>
          <li>解讀屬傳統民俗的趣味參詳，不作醫療、法律或重大決定的依據。</li>
        </ul>
        <button
          type="button"
          className="agh-vision-terms__agree"
          disabled={disabled}
          onClick={() => { onChange(true); terms.close() }}
        >
          同意並繼續
        </button>
      </JadeModal>
    </div>
  )
}

export function VisionComposeSheet({ purpose, onClose, onComplete }) {
  const [capabilities, setCapabilities] = useState(null)
  const [file, setFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [note, setNote] = useState('')
  const [consented, setConsented] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cameraRef = useRef(null)
  const galleryRef = useRef(null)
  // 每次选图/清除都抬高 epoch。压缩 A 尚未完成时若用户改选 B（或清除），
  // A 的异步回调只能看见自己已经过期，不能把当前文件与预览覆盖回 A。
  const fileSelectionEpochRef = useRef(0)

  useEffect(() => {
    let alive = true
    api.visionCapabilities()
      .then((data) => {
        if (alive) setCapabilities(data)
      })
      .catch(() => {
        if (alive) setError('圖像觀察暫時不可用，請稍後再試。')
      })
    return () => { alive = false }
  }, [purpose])

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  useEffect(() => () => {
    fileSelectionEpochRef.current += 1
  }, [])

  if (!purpose) return null

  const capability = visionCapability(capabilities, purpose)
  const enabled = capabilities?.enabled === true
  const canAnalyze = enabled && Boolean(capability)
  const accept = visionAccept(capabilities)
  const title = capability?.title || '圖像觀察'
  const dataHandling = capabilities?.data_handling || {}
  const retentionDays = Number(dataHandling.image_retention_days) || 0

  const assignFile = (next) => {
    const epoch = ++fileSelectionEpochRef.current
    setError('')
    setConsented(false)
    if (!next) {
      setFile(null)
      setPreviewUrl((url) => {
        if (url) URL.revokeObjectURL(url)
        return ''
      })
      return
    }
    setFile(next)
    setPreviewUrl((url) => {
      if (url) URL.revokeObjectURL(url)
      return URL.createObjectURL(next)
    })
    compressImageFile(next, {
      maxPixels: capabilities?.vision_max_pixels,
      maxBytes: capabilities?.max_upload_bytes,
    }).then((compressed) => {
      if (fileSelectionEpochRef.current !== epoch) return
      setFile(compressed)
      setPreviewUrl((url) => {
        if (url) URL.revokeObjectURL(url)
        return URL.createObjectURL(compressed)
      })
    }).catch(() => {})
  }

  const onPick = (event) => {
    assignFile(event.target.files?.[0] || null)
    event.target.value = ''
  }

  const clearFile = () => assignFile(null)

  const submit = async () => {
    if (!file || busy) return
    const trimmed = note.trim()

    if (!canAnalyze) {
      setError('目前暫不支援這項圖像觀察，請選擇其他問卦方式。')
      return
    }
    if (!consented) {
      setError('請先閱讀並勾選圖片處理說明。')
      return
    }
    const thumbUrl = URL.createObjectURL(file)

    setBusy(true)
    setError('')
    try {
      const result = await api.visionAnalyze(
        purpose,
        file,
        file.name || 'capture.jpg',
        {
          consent: consented,
          consentVersion: capabilities.consent_version,
        },
      )
      onComplete({
        card: {
          kind: 'vision_analysis',
          title: visionPresentation(result).title || title,
          payload: result,
        },
        note: trimmed,
        imageUrl: thumbUrl,
        photoBlob: file,
      })
    } catch {
      URL.revokeObjectURL(thumbUrl)
      setError('這張圖片暫時無法辨識，請換一張清晰圖片或稍後再試。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="agh-vision-sheet" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="agh-vision-sheet__backdrop" aria-label="关闭" onClick={onClose} />
      <section className="agh-vision-sheet__panel">
        <header className="agh-vision-sheet__head">
          <span className="agh-vision-sheet__badge" aria-hidden="true">
            <FileImage size={18} />
          </span>
          <div>
            <small>圖像觀察</small>
            <strong>{title}</strong>
          </div>
          <button type="button" aria-label="关闭" onClick={onClose}>
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        <p className="agh-vision-sheet__desc">{capability?.description || '上傳一張清晰圖片，也可補充想問的事。'}</p>

        <div className={previewUrl ? 'agh-vision-sheet__media has-preview' : 'agh-vision-sheet__media'}>
          {previewUrl ? (
            <>
              <img src={previewUrl} alt="已选图片预览" />
              <button type="button" className="agh-vision-sheet__clear" onClick={clearFile}>
                重新选择
              </button>
            </>
          ) : (
            <div className="agh-vision-sheet__empty">
              <FileImage size={28} aria-hidden="true" />
              <strong>上傳或拍攝照片</strong>
              <small>支援 JPG、PNG、WebP</small>
              <div className="agh-vision-sheet__actions">
                <button type="button" onClick={() => cameraRef.current?.click()}>
                  <Camera size={16} aria-hidden="true" />
                  拍照
                </button>
                <button type="button" onClick={() => galleryRef.current?.click()}>
                  <ImagePlus size={16} aria-hidden="true" />
                  相簿
                </button>
              </div>
            </div>
          )}
          <input
            ref={cameraRef}
            type="file"
            accept={accept}
            capture={capability?.capture}
            hidden
            onChange={onPick}
          />
          <input
            ref={galleryRef}
            type="file"
            accept={accept}
            hidden
            onChange={onPick}
          />
        </div>

        <label className="agh-vision-sheet__note">
          <span>想问什么（可选）</span>
          <textarea
            rows={3}
            value={note}
            placeholder={capability?.placeholder || '把想问的事写在这里…'}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>

        {canAnalyze && (
          <VisionConsentControl
            checked={consented}
            onChange={setConsented}
            purposeTitle={title}
            retentionDays={retentionDays}
            imageStored={dataHandling.raw_image_stored === true}
            disabled={busy}
          />
        )}

        {!capabilities && !error && (
          <p className="agh-vision-sheet__status">正在確認圖像觀察功能…</p>
        )}
        {capabilities && !canAnalyze && (
          <p className="agh-vision-sheet__status">
            目前暫不支援這項圖像觀察，請選擇其他問卦方式。
          </p>
        )}
        {error && <p className="agh-vision-sheet__error" role="alert">{error}</p>}

        <button
          type="button"
          className="agh-vision-sheet__submit"
          disabled={!file || busy || !canAnalyze || !consented}
          onClick={submit}
        >
          {busy ? '道長正在觀察…' : '開始觀察'}
        </button>
      </section>
    </div>
  )
}
