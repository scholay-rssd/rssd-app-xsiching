import { Link } from 'react-router-dom'
import { ChevronDown } from 'lucide-react'
import {
  presentationDetails as visionResultDetails,
  presentationRecord as visionPresentation,
} from '../../lib/agentPresentation.js'
import { chartBrief } from './chartBrief.js'

export function Card({ card, onVisionUse, onOpenChart }) {
  if (card.kind === 'vision_analysis') {
    const presentation = visionPresentation(card.payload)
    const details = visionResultDetails(card.payload)
    const handling = card.payload?.data_handling || {}
    const cover = card.payload?.localImageUrl || presentation.cover || '/dao-flat/scene-xiangshu.webp'
    const title = presentation.title || card.title || '圖像觀察'
    const archived = Boolean(card.payload?.archived)
    return (
      <section className="agh-vision-result" aria-label={title}>
        <header>
          <img src={cover} alt="" />
          <div>
            <small>{archived ? '已保存到問卦記錄' : '尚未保存'}</small>
            <h3>{title}</h3>
          </div>
        </header>
        {card.payload?.stub ? (
          <p className="agh-vision-result__note">{card.payload.note || '暫時無法查看這張圖片，請稍後再試。'}</p>
        ) : (
          <dl>
            {details.map((item, index) => (
              <div key={`${item.label}-${index}`}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="agh-vision-result__privacy">
          {/* 兜底文案：后端正常时一律用 handling.notice（它按当次实际存没存说话）。
              这一句只在拿不到 data_handling 时出现，所以不能把留存说死。 */}
          {handling.notice || '可在「帳號與安全」查看或刪除圖片；文字觀察可保存到本次問卦記錄。'}
        </p>
        {!card.payload?.stub && !archived && (
          <button type="button" onClick={() => onVisionUse?.(card)}>
            繼續請道長解讀
          </button>
        )}
      </section>
    )
  }

  if (card.kind === 'case_summary') {
    const summary = card.payload || {}
    return (
      <section className="agh-case-summary" aria-label="本次問卦摘要">
        <header>
          <span aria-hidden="true">卷</span>
          <div>
            <small>問卦記錄已整理</small>
            <h3>{summary.question || '本次所问'}</h3>
          </div>
        </header>
        {summary.key_findings?.length > 0 && (
          <ul>
            {summary.key_findings.slice(0, 3).map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        )}
        <Link to="/archive?tab=records">去问卦记录查看与续问</Link>
      </section>
    )
  }

  if (card.kind === 'knowledge_sources') {
    const items = Array.isArray(card.payload?.items) ? card.payload.items : []
    if (!items.length) return null
    return (
      <section className="agh-knowledge-card" aria-label="本次回答参考的经典依据">
        <header>
          <span aria-hidden="true">典</span>
          <div>
            <small>有据可查</small>
            <h3>本次回答参考了这些典籍</h3>
          </div>
          <em>{items.length}</em>
        </header>
        <div className="agh-knowledge-card__items">
          {items.map((item, index) => (
            <details key={item.chunk_id || `${item.source}-${index}`}>
              <summary>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <span>
                  <strong>{item.title || '经典摘录'}</strong>
                  <small>{item.source || item.source_id}</small>
                </span>
                <ChevronDown size={15} aria-hidden="true" />
              </summary>
              <p>{item.excerpt || '本条仅记录了出处索引。'}</p>
            </details>
          ))}
        </div>
      </section>
    )
  }

  if (card.kind === 'reading_scroll') {
    const sections = Array.isArray(card.payload?.sections) && card.payload.sections.length
      ? card.payload.sections
      : [{ title: '卦书详解', text: card.text || '' }]
    const citations = Array.isArray(card.payload?.citations) ? card.payload.citations : []
    return (
      <section className="agh-reading-report" aria-label="道長的完整解讀">
        <header className="agh-reading-report__head">
          <div>
            <small>完整解讀</small>
            <h3>本次問卦的完整解讀</h3>
            <p>以下內容圍繞本次盤面展開。</p>
          </div>
          <span aria-hidden="true">断</span>
        </header>

        <div className="agh-reading-report__sections">
          {sections.map((section, index) => (
            <details key={`${section.title}-${index}`}>
              <summary>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <span>
                  <small>解讀章節</small>
                  <strong>{section.title || `其 ${index + 1}`}</strong>
                </span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div>
                {(section.text || section.body || section.content || '')
                  .split(/\n+/)
                  .map((paragraph) => paragraph.trim())
                  .filter(Boolean)
                  .map((paragraph, paragraphIndex) => <p key={paragraphIndex}>{paragraph}</p>)}
              </div>
            </details>
          ))}
        </div>

        {citations.length > 0 && (
          <details className="agh-reading-sources">
            <summary>
              <span>经典依据</span>
              <small>{citations.length} 條參考依據</small>
              <ChevronDown size={15} aria-hidden="true" />
            </summary>
            <ul>
              {citations.map((citation, index) => <li key={`${citation}-${index}`}>{citation}</li>)}
            </ul>
          </details>
        )}
      </section>
    )
  }

  // 对话里的盘面只给一条凭据，点开才是完整面板（见 chartBrief 与 ChartSheet）
  const visual = card.payload
  if (visual?.semantic_graph && visual?.layout_type) {
    const brief = chartBrief(visual)
    return (
      <button
        type="button"
        className="agh-proof"
        aria-label={`${card.title}，查看完整盤面`}
        onClick={() => onOpenChart?.({ visual, title: card.title })}
      >
        <span className="agh-proof__mark" aria-hidden="true">
          {brief.yao
            ? brief.yao.map((yang, i) => (
              <i
                key={i}
                className={[yang ? 'is-yang' : 'is-yin',
                  brief.moving?.includes(6 - i) ? 'is-moving' : ''].filter(Boolean).join(' ')}
              />
            ))
            : <b>{brief.seal || '盘'}</b>}
        </span>

        <span className="agh-proof__body">
          <small>{card.title} · 盘已定</small>
          <strong>
            {brief.name || card.title}
            {brief.sub && <em>{brief.sub}</em>}
          </strong>
          {brief.verdict && <span className="agh-proof__verdict">{brief.verdict}</span>}
          {brief.tags?.length > 0 && (
            <span className="agh-proof__tags">
              {brief.tags.slice(0, 4).map((t) => <i key={t}>{t}</i>)}
            </span>
          )}
        </span>

        <ChevronDown size={16} className="agh-proof__go" aria-hidden="true" />
      </button>
    )
  }

  return (
    <div className="agh-chart-card">
      <span className="agh-chart-card__mark" aria-hidden="true">☰</span>
      <span>
        <small>{card.kind === 'huangli' ? '历法推演' : '术数盘面'}</small>
        <strong>{card.title}</strong>
      </span>
    </div>
  )
}
