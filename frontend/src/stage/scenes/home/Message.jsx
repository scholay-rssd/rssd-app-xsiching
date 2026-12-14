import ChatWidget from '../../components/ChatWidgets.jsx'
import { AskPanel } from './AskPanel.jsx'
import { Card } from './Card.jsx'
import { CHART_CARD_KINDS } from './chartBrief.js'
import { Receipt } from './Receipt.jsx'

export function Message({
  message,
  isLatest,
  choices,
  pendingAsk,
  disabled,
  onChoice,
  onAsk,
  onVisionUse,
  onOpenChart,
  onWidget,
  traceLabel,
  durableArchive,
}) {
  if (message.role === 'user') {
    return (
      <article className="agh-message agh-message--user">
        {message.imageUrl && (
          <div className="agh-message__thumb">
            <img src={message.imageUrl} alt="本次上傳" />
          </div>
        )}
        {message.receipt && <Receipt receipt={message.receipt} />}
        {message.content && <div className="agh-message__body">{message.content}</div>}
      </article>
    )
  }

  // 盘面（chart/huangli）与「解读的延伸」（卷轴/摘要/出处）分开排，见下面的注释
  const cards = message.cards || []
  const chartCards = cards.filter((card) => CHART_CARD_KINDS.has(card.kind))
  const tailCards = cards.filter((card) => !CHART_CARD_KINDS.has(card.kind))
  const hasRichContent = Boolean(cards.length || message.widget || (isLatest && pendingAsk))

  return (
    <article className={hasRichContent
      ? 'agh-message agh-message--assistant agh-message--rich'
      : 'agh-message agh-message--assistant'}>
      <div className="agh-message__avatar" aria-hidden="true">師</div>
      <div className="agh-message__content">
        <div className="agh-message__meta">
          <strong>道長</strong>
        </div>
        {/* 盘面在上、断语在下。
            两者都挂在同一条 assistant 消息上，而盘面比第一句话先到——
            都堆在正文后面的话，断语会一句句从盘的**上方**长出来，
            读起来是「先听结论、再回头找盘」，和「先看见盘再听解读」正好反着。
            卦书卷轴与案卷摘要是解读的延伸，仍留在正文之后。 */}
        {chartCards.map((card, index) => (
          <Card key={`${card.kind}-${index}`} card={card} onVisionUse={onVisionUse} onOpenChart={onOpenChart} />
        ))}
        {message.retracted && (
          <p className="agh-retracted-note" role="status">{message.retracted}</p>
        )}
        {message.content && (
          <div className={message.retracted ? 'agh-message__body is-retracted' : 'agh-message__body'}>
            {/* 按空行分段。从前是 split('\n')——后端逐句发、逐句换行，
                于是六十句变成六十个等距的单句段落，没有轻重也没有呼吸。 */}
            {message.content.split(/\n{2,}/).map((para) => para.trim()).filter(Boolean)
              .map((para, index, paras) => (
                <p key={index}>
                  {para}
                  {/* 光标跟在最后一个字后面；放在段落外会自己占一行，收尾时整段又缩回去 */}
                  {index === paras.length - 1 && isLatest && disabled && !message.thinking && (
                    <span className="agh-stream-caret" aria-hidden="true" />
                  )}
                </p>
              ))}
          </div>
        )}
        {tailCards.map((card, index) => (
          <Card key={`${card.kind}-${index}`} card={card} onVisionUse={onVisionUse} onOpenChart={onOpenChart} />
        ))}
        {message.widget && (
          <ChatWidget
            widget={message.widget}
            disabled={disabled}
            onSubmit={(result) => onWidget?.(result)}
          />
        )}
        {message.thinking && (
          // 参详痕迹从第二轮起就没地方显示了：等待层（全屏面板）只在首轮亮，
          // 而它本就不该盖住已有对话。第二轮之后的排盘、查典籍那十几秒，
          // 缘主从前只能看着三个点——现在痕迹显示在这只气泡里。
          <span
            className="agh-thinking"
            role="status"
            aria-label={traceLabel ? `道长正在${traceLabel}` : '道长正在参详'}
          >
            <i /><i /><i />
            {isLatest && traceLabel ? (
              <em className="agh-thinking__note">{traceLabel}</em>
            ) : null}
          </span>
        )}
        {isLatest && choices?.length > 0 && !disabled && !pendingAsk && (
          <div className="agh-choices" aria-label="可继续追问">
            {choices.map((choice) => (
              <button
                key={choice.id}
                type="button"
                onClick={() => onChoice(choice)}
              >
                {choice.text}
              </button>
            ))}
          </div>
        )}
        {isLatest && pendingAsk && (
          <>
            {pendingAsk.replayed && (
              // 一事一卦：这一卷已经掷定过，交回的是原卦。
              // 不写明白，缘主看到同样的结果只会当成界面坏了。
              <p className="agh-ask-note">本次問題已經起過卦；再次查看仍會顯示原卦。</p>
            )}
            <AskPanel
              ask={pendingAsk}
              disabled={disabled}
              onSubmit={onAsk}
              durableArchive={durableArchive}
            />
          </>
        )}
      </div>
    </article>
  )
}
