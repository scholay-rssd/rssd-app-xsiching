import { useMemo, useState } from 'react'

export const SHICHEN = [
  { name: '子时', range: '23–01', value: '00:00' },
  { name: '丑时', range: '01–03', value: '02:00' },
  { name: '寅时', range: '03–05', value: '04:00' },
  { name: '卯时', range: '05–07', value: '06:00' },
  { name: '辰时', range: '07–09', value: '08:00' },
  { name: '巳时', range: '09–11', value: '10:00' },
  { name: '午时', range: '11–13', value: '12:00' },
  { name: '未时', range: '13–15', value: '14:00' },
  { name: '申时', range: '15–17', value: '16:00' },
  { name: '酉时', range: '17–19', value: '18:00' },
  { name: '戌时', range: '19–21', value: '20:00' },
  { name: '亥时', range: '21–23', value: '22:00' },
]

export const BIRTH_MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']
export const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
export function formatBirthDate(value) {
  if (!value) return '尚未填写'
  const [year, month, day] = value.split('-')
  return `${year} 年 ${Number(month)} 月 ${Number(day)} 日`
}

export function formatBirthTime(value) {
  if (!value || value === '未知') return '时辰不详'
  const shichen = SHICHEN.find((item) => item.value === value)
  return shichen ? `${shichen.name}（${shichen.range} 时）` : value
}

export function birthDateParts(value) {
  if (!value) return null
  const [year, month, day] = value.split('-').map(Number)
  if (!year || !month || !day) return null
  return { year, month: month - 1, day }
}

export function birthDateValue(year, month, day) {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function BirthDatePicker({ value, disabled, onChange }) {
  const today = useMemo(() => new Date(), [])
  const selected = birthDateParts(value)
  const defaultYear = today.getFullYear() - 30
  const [mode, setMode] = useState(selected ? 'days' : 'years')
  const [viewYear, setViewYear] = useState(selected?.year || defaultYear)
  const [viewMonth, setViewMonth] = useState(selected?.month || 0)
  const yearPageStart = Math.floor(viewYear / 12) * 12

  const moveView = (direction) => {
    if (mode === 'years') {
      setViewYear((year) => year + (direction * 12))
      return
    }
    if (mode === 'months') {
      setViewYear((year) => year + direction)
      return
    }
    const next = new Date(viewYear, viewMonth + direction, 1)
    setViewYear(next.getFullYear())
    setViewMonth(next.getMonth())
  }

  const cannotMoveBack = mode === 'years'
    ? yearPageStart <= 1900
    : mode === 'months'
      ? viewYear <= 1900
      : viewYear <= 1900 && viewMonth === 0
  const cannotMoveForward = mode === 'years'
    ? yearPageStart + 12 > today.getFullYear()
    : mode === 'months'
      ? viewYear >= today.getFullYear()
      : viewYear === today.getFullYear() && viewMonth >= today.getMonth()

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay()
  const dayCount = new Date(viewYear, viewMonth + 1, 0).getDate()
  const calendarDays = Array.from({ length: 42 }, (_, index) => {
    const day = index - firstWeekday + 1
    return day > 0 && day <= dayCount ? day : null
  })

  return (
    <div className="agh-birth-date">
      <label className="agh-birth-date__native">
        <span>公历出生日期</span>
        <input
          type="date"
          min="1900-01-01"
          max={birthDateValue(today.getFullYear(), today.getMonth(), today.getDate())}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
        <small>{value ? `已選 ${formatBirthDate(value)}` : '可使用手機內建的日期選擇器'}</small>
      </label>

      <div className={value ? 'agh-date-selected has-value' : 'agh-date-selected'}>
        <span className="agh-date-selected__seal" aria-hidden="true">历</span>
        <span>
          <small>{value ? '已选公历生辰' : '公历生辰'}</small>
          <strong>{value ? formatBirthDate(value) : '请先选择出生年份'}</strong>
        </span>
        {value && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setMode('years')}
          >
            重选
          </button>
        )}
      </div>

      <div className="agh-date-picker" aria-label="选择公历出生日期">
        <header className="agh-date-picker__nav">
          <button
            type="button"
            disabled={disabled || cannotMoveBack}
            aria-label={mode === 'years' ? '前十二年' : mode === 'months' ? '上一年' : '上个月'}
            onClick={() => moveView(-1)}
          >
            ‹
          </button>

          <div className="agh-date-picker__title">
            {mode === 'years' ? (
              <strong>{yearPageStart} — {yearPageStart + 11}</strong>
            ) : (
              <>
                <button type="button" disabled={disabled} onClick={() => setMode('years')}>
                  {viewYear} 年
                </button>
                {mode === 'days' && (
                  <button type="button" disabled={disabled} onClick={() => setMode('months')}>
                    {viewMonth + 1} 月
                  </button>
                )}
                {mode === 'months' && <small>选择月份</small>}
              </>
            )}
          </div>

          <button
            type="button"
            disabled={disabled || cannotMoveForward}
            aria-label={mode === 'years' ? '后十二年' : mode === 'months' ? '下一年' : '下个月'}
            onClick={() => moveView(1)}
          >
            ›
          </button>
        </header>

        {mode === 'years' && (
          <div className="agh-date-picker__years">
            {Array.from({ length: 12 }, (_, index) => yearPageStart + index).map((year) => (
              <button
                key={year}
                type="button"
                disabled={disabled || year < 1900 || year > today.getFullYear()}
                className={selected?.year === year ? 'is-selected' : ''}
                aria-pressed={selected?.year === year}
                onClick={() => {
                  setViewYear(year)
                  setMode('months')
                }}
              >
                {year}
              </button>
            ))}
          </div>
        )}

        {mode === 'months' && (
          <div className="agh-date-picker__months">
            {BIRTH_MONTHS.map((month, index) => {
              const future = viewYear === today.getFullYear() && index > today.getMonth()
              return (
                <button
                  key={month}
                  type="button"
                  disabled={disabled || future}
                  className={selected?.year === viewYear && selected?.month === index ? 'is-selected' : ''}
                  aria-pressed={selected?.year === viewYear && selected?.month === index}
                  onClick={() => {
                    setViewMonth(index)
                    setMode('days')
                  }}
                >
                  <strong>{index + 1}</strong>
                  <small>{month}</small>
                </button>
              )
            })}
          </div>
        )}

        {mode === 'days' && (
          <>
            <div className="agh-date-picker__weekdays" aria-hidden="true">
              {WEEKDAYS.map((weekday) => <span key={weekday}>{weekday}</span>)}
            </div>
            <div className="agh-date-picker__days">
              {calendarDays.map((day, index) => {
                if (!day) return <span key={`empty-${index}`} />
                const future = new Date(viewYear, viewMonth, day) > today
                const active = selected?.year === viewYear
                  && selected?.month === viewMonth
                  && selected?.day === day
                return (
                  <button
                    key={day}
                    type="button"
                    disabled={disabled || future}
                    className={active ? 'is-selected' : ''}
                    aria-label={`${viewYear} 年 ${viewMonth + 1} 月 ${day} 日`}
                    aria-pressed={active}
                    onClick={() => onChange(birthDateValue(viewYear, viewMonth, day))}
                  >
                    {day}
                  </button>
                )
              })}
            </div>
          </>
        )}

        <footer className="agh-date-picker__hint">
          <span aria-hidden="true">◆</span>
          {mode === 'years' ? '先定年份' : mode === 'months' ? '再擇月份' : value ? '生辰已記，可繼續' : '最後選擇日期'}
        </footer>
      </div>
    </div>
  )
}
