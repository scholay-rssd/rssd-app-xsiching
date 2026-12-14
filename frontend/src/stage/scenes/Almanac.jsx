// 黄历（案头老黄历 /almanac）：上半日用黄历，下半万年历，一张纸展完。
// ① GET /api/huangli/today|?date= → 公历+干支、建除、宜/忌、节气；
// ② 「今日签到」→ POST /api/cultivation/dex/jieqi/checkin；
// ③ 「问道长」只携带日期与自然语言意图；
// ④ GET /api/huangli/month → 月历铺格；点格即切换上方日用区。
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { todayKey } from '../lib/dailyGua.js'
import { sessionFetch } from '../../core/session.js'
import { toast } from '../components/overlays.jsx'
import { CAN_USE_HISTORY } from '../lib/embed.js'
import './almanac.css'

const BASE = import.meta.env.VITE_API_BASE || ''

async function fetchHuangli(date) {
  const path = date === todayKey()
    ? '/api/huangli/today'
    : `/api/huangli?date=${encodeURIComponent(date)}`
  const res = await fetch(`${BASE}${path}`)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.detail || '所查日期的黃曆暫時無法載入，請稍後再試。')
  return data
}

async function fetchHuangliMonth(year, month) {
  const res = await fetch(`${BASE}/api/huangli/month?year=${year}&month=${month}`)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.detail || '本月黃曆暫時無法載入，請稍後再試。')
  return data
}

async function fetchSignedToday() {
  const res = await sessionFetch(`${BASE}/api/cultivation/me`)
  if (!res.ok) throw new Error('簽到暫未完成，請稍後再試。')
  const data = await res.json().catch(() => ({}))
  return !!data.signed_today
}

async function postJieqiCheckin() {
  const res = await sessionFetch(`${BASE}/api/cultivation/dex/jieqi/checkin`, {
    method: 'POST',
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.detail || '節氣資料暫時無法載入，請稍後再試。')
  return data
}

// 「今日是否已签」以**服务端**为准（GET /api/cultivation/me 的 signed_today）。
//
// 从前这一位记在 localStorage 的 st:checkin:<日期> 上，而签到本身早就是入库的
// （merit_logs + cultivations.streak_days，服务端幂等）。浏览器那一份只是影子，
// 且是会撒谎的影子：换台设备、清一次缓存，按钮就又亮成「今日签到」——
// 缘主点下去，服务端幂等地回一句「今日已签过」，白高兴一场。
// 反过来同一天换设备签到，这台的按钮还灰着。
// 真值一直在库里，而且本来就在这个响应里带着，取它就是了。

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六']

function MonthCell({ cell, isToday, isSelected, onPick }) {
  const mark = cell.festival || cell.jieqi || cell.lunarText
  const tone = cell.festival ? 'is-festival' : (cell.jieqi ? 'is-jieqi' : '')
  const weekend = cell.weekday === 0 || cell.weekday === 6
  return (
    <button
      type="button"
      className={[
        'st-alm-cell',
        isToday ? 'is-today' : '',
        isSelected ? 'is-selected' : '',
        weekend ? 'is-weekend' : '',
      ].filter(Boolean).join(' ')}
      aria-label={`${cell.date} ${cell.lunarText}${cell.jieqi ? ` ${cell.jieqi}` : ''}${cell.festival ? ` ${cell.festival}` : ''}`}
      aria-current={isToday ? 'date' : undefined}
      onClick={() => onPick(cell.date)}
    >
      <b>{cell.day}</b>
      <small className={tone}>{mark}</small>
    </button>
  )
}

function MonthPanel({
  cursor,
  data,
  failed,
  selectedDate,
  onStep,
  onToday,
  onPick,
  onRetry,
}) {
  const [year, month] = cursor.split('-').map(Number)
  const today = todayKey()
  const lead = data?.days?.length ? data.days[0].weekday : 0
  return (
    <div className="st-alm-month" aria-label={`${year}年${month}月 月曆`}>
      <div className="st-alm-monthbar">
        <button type="button" onClick={() => onStep(-1)} aria-label="上個月">
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <b>{year} 年 {month} 月</b>
        <button type="button" onClick={() => onStep(1)} aria-label="下個月">
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="st-alm-weekhead" aria-hidden="true">
        {WEEKDAY.map((w, i) => (
          <span key={w} className={i === 0 || i === 6 ? 'is-weekend' : undefined}>{w}</span>
        ))}
      </div>

      {failed ? (
        <div className="st-alm-monthempty" role="status">
          <p>這一月的歷沒排開。</p>
          <button type="button" className="st-alm-retry" onClick={onRetry}>再排一次</button>
        </div>
      ) : !data ? (
        <div className="st-alm-monthempty" role="status" aria-live="polite">
          <p>正在排這一月的歷…</p>
        </div>
      ) : (
        <div className="st-alm-grid" role="grid">
          {Array.from({ length: lead }).map((_, i) => (
            <span key={`lead-${i}`} className="st-alm-cell is-blank" aria-hidden="true" />
          ))}
          {data.days.map((cell) => (
            <MonthCell
              key={cell.date}
              cell={cell}
              isToday={cell.date === today}
              isSelected={cell.date === selectedDate}
              onPick={onPick}
            />
          ))}
        </div>
      )}

      <div className="st-alm-monthfoot">
        <button type="button" onClick={onToday}>回到今日</button>
        <small>點一格看那日黃曆</small>
      </div>
    </div>
  )
}

export default function Almanac() {
  const navigate = useNavigate()
  const [day, setDay] = useState(null)
  const [failed, setFailed] = useState(false)
  const [tick, setTick] = useState(0)
  const [selectedDate, setSelectedDate] = useState(todayKey)
  const [signed, setSigned] = useState(false)
  const [signing, setSigning] = useState(false)
  const [monthCursor, setMonthCursor] = useState(() => todayKey().slice(0, 7))
  const [month, setMonth] = useState(null)
  const [monthFailed, setMonthFailed] = useState(false)
  const [monthTick, setMonthTick] = useState(0)
  const stackRef = useRef(null)

  // 签到态：进场问一次服务端。取不到就保持「未签」——
  // 按钮点下去服务端还是幂等的，最坏是白点一次，比错误地灰着好。
  useEffect(() => {
    let alive = true
    fetchSignedToday()
      .then((s) => { if (alive) setSigned(s) })
      .catch(() => { /* 未登录/网络不好：留在未签态 */ })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    setFailed(false)
    fetchHuangli(selectedDate)
      .then((d) => { if (alive) setDay(d) })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [selectedDate, tick])

  useEffect(() => {
    let alive = true
    const [y, m] = monthCursor.split('-').map(Number)
    setMonthFailed(false)
    fetchHuangliMonth(y, m)
      .then((d) => { if (alive) setMonth(d) })
      .catch(() => { if (alive) setMonthFailed(true) })
    return () => { alive = false }
  }, [monthCursor, monthTick])

  useEffect(() => {
    const cursor = selectedDate.slice(0, 7)
    if (cursor === monthCursor) return
    setMonthCursor(cursor)
  }, [selectedDate, monthCursor])

  const retry = () => {
    setFailed(false)
    setDay(null)
    setTick((t) => t + 1)
  }

  const stepMonth = (delta) => {
    const [y, m] = monthCursor.split('-').map(Number)
    const next = new Date(Date.UTC(y, m - 1 + delta, 1))
    setMonthCursor(`${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`)
  }

  const returnToday = () => {
    const today = todayKey()
    if (selectedDate === today) {
      const cursor = today.slice(0, 7)
      if (cursor !== monthCursor) setMonthCursor(cursor)
      return
    }
    setSelectedDate(today)
    stackRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const pickFromMonth = (date) => {
    if (date === selectedDate) return
    setSelectedDate(date)
    stackRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleCheckin = async () => {
    if (signed || signing) return
    setSigning(true)
    try {
      const res = await postJieqiCheckin()
      const jq = res.jieqi || {}
      // 响应本身就是最新的修行档，直接采信它，别再自己记一份
      setSigned(res.signed_today !== undefined ? !!res.signed_today : true)
      if (jq.gained > 0 && jq.newly) toast(`道行 +${jq.gained} · 點亮節氣「${jq.term}」`)
      else if (jq.gained > 0) toast(`今日簽到成功 · 道行 +${jq.gained}`)
      else toast('今日已簽過，明日再來')
    } catch {
      toast('簽到沒成，稍後再試')
    } finally {
      setSigning(false)
    }
  }

  const [yCursor, mCursor] = monthCursor.split('-').map(Number)
  const monthData =
    month && Number(month.year) === yCursor && Number(month.month) === mCursor
      ? month
      : null

  const monthPanel = (
    <MonthPanel
      cursor={monthCursor}
      data={monthData}
      failed={monthFailed}
      selectedDate={selectedDate}
      onStep={stepMonth}
      onToday={returnToday}
      onPick={pickFromMonth}
      onRetry={() => { setMonthFailed(false); setMonthTick((t) => t + 1) }}
    />
  )

  const iso = day?.date || selectedDate
  const isToday = iso === todayKey()
  const [yy, mm, dd] = iso.split('-').map(Number)
  const weekday = WEEKDAY[new Date(yy, mm - 1, dd).getDay()]
  const monthNote = day?.monthZhi ? `月建${day.monthZhi}月` : '月建暫未提供'
  const jieqiName = day?.jieqi || day?.solarTerm || ''
  const askIntent = `请帮我看看${yy}年${mm}月${dd}日的黄历与宜忌，并结合我准备做的事给出建议。`
  const askHref = `/?${new URLSearchParams({ prompt: askIntent }).toString()}`
  const dayStale = !!day && day.date && day.date !== selectedDate

  return (
    <section className="st-scene st-alm" aria-label="黃曆">
      <div className="st-alm-wrap">
        <div className="st-alm-stack" ref={stackRef}>
          <article
            className="st-alm-paper"
            aria-label={day ? `${yy}年${mm}月${dd}日 黃曆` : '黃曆'}
          >
            <header className="st-alm-band">
              <i aria-hidden="true" /><span aria-hidden="true">老黃曆</span><i aria-hidden="true" />
            </header>

            {failed && !day ? (
              <div className="st-alm-sheet st-alm-fallback" role="status">
                <p>這一頁沒翻開，許是網絡打了個盹。</p>
                <button type="button" className="st-alm-retry" onClick={retry}>再翻一次</button>
              </div>
            ) : !day ? (
              <div className="st-alm-sheet st-alm-fallback" role="status" aria-live="polite">
                <p>正在翻開…</p>
              </div>
            ) : (
              <div className={`st-alm-sheet${dayStale ? ' is-stale' : ''}`}>
                <div className="st-alm-date">
                  <b className="st-alm-daynum">{dd}</b>
                  <div className="st-alm-datemeta">
                    <span>{yy}年{mm}月 · 星期{weekday}</span>
                    <span className="st-alm-ganzhi">{day.dayGanzhi}日</span>
                    <span className="st-alm-monthzhi">{monthNote}</span>
                  </div>
                  <div className="st-alm-jianchu">
                    <small>建除</small>
                    <b>{day.jianChu}</b>
                    <em>{day.luck}</em>
                  </div>
                </div>

                <div className="st-alm-yiji">
                  <div className="st-alm-yi">
                    <h3>宜</h3>
                    <ul aria-label={isToday ? '今日宜' : '當日宜'}>
                      {(day.yi || []).map((it) => <li key={it}>{it}</li>)}
                    </ul>
                  </div>
                  <div className="st-alm-ji">
                    <h3>忌</h3>
                    <ul aria-label={isToday ? '今日忌' : '當日忌'}>
                      {(day.ji || []).map((it) => <li key={it}>{it}</li>)}
                    </ul>
                  </div>
                </div>

                {jieqiName && (
                  <div className="st-alm-jieqi" aria-label={`${isToday ? '今日' : '當日'}節氣 ${jieqiName}`}>
                    <small>{isToday ? '今日節氣' : '當日節氣'}</small>
                    <b>{jieqiName}</b>
                  </div>
                )}

                {isToday && (
                  <button
                    type="button"
                    className="st-alm-signin"
                    onClick={handleCheckin}
                    disabled={signed || signing}
                  >
                    {signing ? '簽到中…' : signed ? '今日已簽到' : '今日簽到'}
                  </button>
                )}

                <a
                  className="st-alm-ask"
                  href={askHref}
                  // 微应用里 iframe 不能跳转（见 lib/embed.js），改走应用内路由
                  onClick={CAN_USE_HISTORY ? undefined : (event) => {
                    event.preventDefault()
                    navigate(askHref)
                  }}
                >
                  請道長看這一天
                </a>
              </div>
            )}

            {monthPanel}

            <p className="st-alm-foot">黃曆只作參考，如何行動仍由你決定。</p>
          </article>
        </div>
      </div>
    </section>
  )
}
