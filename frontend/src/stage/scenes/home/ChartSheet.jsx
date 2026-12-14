import { useEffect } from 'react'
import VisualReadingRouter from '../../../shared/reading/VisualReadingRouter.jsx'
import { chartBrief } from './chartBrief.js'

/** 完整盘面的底部抽屉。
 *
 * 研习（点每一爻查含义）是主动行为，不该占着断语的位置——缘主想深究时才升起来，
 * 看完即关，全程不离开对话。
 */
export function ChartSheet({ chart, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    // 抽屉开着时锁住身后的滚动，免得手指滑到对话上去
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  return (
    <div className="agh-chart-sheet" role="dialog" aria-modal="true" aria-label={`${chart.title}完整盘面`}>
      <button type="button" className="agh-chart-sheet__scrim" aria-label="关闭" onClick={onClose} />
      <section className="agh-chart-sheet__panel">
        <header>
          {/* 展示素材也是 Agent 产物的一部分；客户端只渲染，不按术法分支。 */}
          <img src={chartBrief(chart.visual).art} alt="" />
          <span className="agh-chart-sheet__grip" aria-hidden="true" />
          <div>
            <small>盤面已生成。點選任一位置，可查看它在本次解讀中的含義。</small>
            <h3>{chart.title}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="收起盘面">收起</button>
        </header>
        {/* 抽屉里也分页：竖着摞的话，长长的检视区会把盘挤出视野，
            而缘主点进来第一眼要看的就是盘 */}
        <div className="agh-chart-sheet__body">
          <VisualReadingRouter visual={chart.visual} paged />
        </div>
      </section>
    </div>
  )
}
