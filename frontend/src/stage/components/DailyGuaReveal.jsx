import { useCallback, useEffect, useRef, useState } from 'react'
import { resolveDailyGuaReveal, todayKey } from '../lib/dailyGua.js'
import { markDailyGuaSeen } from '../lib/dailyGuaPrompt.js'

const PHASE = {
  idle: 'idle',
  loading: 'loading',
  reveal: 'reveal',
  error: 'error',
}

export default function DailyGuaReveal({
  active,
  autoReveal = false,
  onAskMaster,
  onWait,
  onRevealed,
}) {
  const [phase, setPhase] = useState(PHASE.idle)
  const [error, setError] = useState('')
  const [card, setCard] = useState(null)
  const busyRef = useRef(false)

  useEffect(() => {
    if (active) return undefined
    busyRef.current = false
    setPhase(PHASE.idle)
    setError('')
    setCard(null)
    return undefined
  }, [active])

  const beginReveal = useCallback(async () => {
    if (busyRef.current) return
    busyRef.current = true
    setPhase(PHASE.loading)
    setError('')
    try {
      const next = await resolveDailyGuaReveal(todayKey())
      markDailyGuaSeen(next)
      setCard(next)
      setPhase(PHASE.reveal)
      onRevealed?.(next)
    } catch {
      busyRef.current = false
      setError('今日一籤暫時無法載入，請稍後再試。')
      setPhase(PHASE.error)
    }
  }, [onRevealed])

  useEffect(() => {
    if (!active || !autoReveal) return undefined
    beginReveal()
    return undefined
  }, [active, autoReveal, beginReveal])

  if (phase === PHASE.idle || phase === PHASE.loading) {
    return (
      <div className="agh-daily-gua-modal agh-daily-gua-modal--idle">
        {autoReveal || phase === PHASE.loading ? (
          <p className="agh-daily-gua-modal__status" aria-live="polite">
            {phase === PHASE.loading ? '起籤中…' : '正在準備今日一籤…'}
          </p>
        ) : (
          <button
            type="button"
            className="agh-daily-gua-modal__view"
            onClick={beginReveal}
          >
            查看今日一籤
          </button>
        )}
      </div>
    )
  }

  if (phase === PHASE.error) {
    return (
      <div className="agh-daily-gua-modal agh-daily-gua-modal--error">
        <p>{error}</p>
        <button type="button" className="agh-daily-gua-modal__view" onClick={beginReveal}>
          再試一次
        </button>
      </div>
    )
  }

  const { gua, lines, clause } = card
  return (
    <div className="agh-daily-gua-modal agh-daily-gua-modal--reveal" aria-live="polite">
      <span className="agh-daily-gua-modal__eyebrow">今日一籤</span>
      <span
        className="agh-gua-lines agh-daily-gua-modal__lines"
        role="img"
        aria-label={`${gua.name}卦的卦畫`}
      >
        {lines.map((yang, index) => (
          <b
            key={index}
            className={yang ? undefined : 'is-yin'}
            style={{ '--yao': index }}
          />
        ))}
      </span>
      <strong className="agh-daily-gua-modal__name">{gua.name}卦</strong>
      <span className="agh-home-rule agh-daily-gua-modal__rule" aria-hidden="true" />
      {clause ? <small className="agh-daily-gua-modal__clause">{clause}</small> : null}
      <em className="agh-daily-gua-modal__note">僅作今日提示，不會保存到問卦記錄</em>

      <div className="agh-daily-gua-modal__actions">
        <button type="button" className="agh-daily-gua-modal__ask" onClick={onAskMaster}>
          請道長解讀
        </button>
        <button type="button" className="agh-daily-gua-modal__wait" onClick={onWait}>
          稍後再看
        </button>
      </div>
    </div>
  )
}
