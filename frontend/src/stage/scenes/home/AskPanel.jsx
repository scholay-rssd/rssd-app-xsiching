import { useEffect, useRef, useState } from 'react'
import { Compass } from 'lucide-react'
import { api } from '../../../core/api.js'
import ChatWidget, { WIDGET_LIUYAO } from '../../components/ChatWidgets.jsx'
import {
  BirthDatePicker,
  SHICHEN,
  formatBirthDate,
  formatBirthTime,
} from './BirthDatePicker.jsx'

export function AutoRitual({ ask, disabled, onSubmit }) {
  const submittedRef = useRef(false)
  const isQian = ask.kind === 'qian_tube'
  const lines = Array.isArray(ask.payload?.lines) ? [...ask.payload.lines].reverse() : []

  useEffect(() => {
    if (disabled || submittedRef.current) return undefined
    const timer = setTimeout(() => {
      submittedRef.current = true
      onSubmit(isQian ? { shaken: true } : { revealed: true })
    }, isQian ? 1900 : 2500)
    return () => clearTimeout(timer)
  }, [disabled, isQian, onSubmit])

  return (
    <div className={[
      'agh-ask agh-auto-ritual',
      isQian ? 'is-qian' : 'is-liuyao',
      disabled ? 'is-paused' : '',
    ].filter(Boolean).join(' ')}>
      <div className="agh-auto-ritual__copy">
        <small>{isQian ? '求籤儀式' : '六爻起卦'}</small>
        <strong>{isQian ? '籤筒已起，正在為你取籤' : '卦已起，六爻正在依次顯現'}</strong>
        <p>{isQian ? '無需操作，籤落之後會自動繼續。' : '無需點擊，卦成之後會自動交給道長參詳。'}</p>
      </div>

      {isQian ? (
        <div className="agh-qian-motion" aria-hidden="true">
          <i /><i /><i /><i /><span />
        </div>
      ) : (
        <div className="agh-liuyao-motion" aria-hidden="true">
          {(lines.length ? lines : Array.from({ length: 6 })).map((line, index) => (
            <span
              key={line?.position || index}
              className={line?.yinYang === '阴' ? 'is-yin' : 'is-yang'}
              style={{ '--i': index }}
            >
              <i />
            </span>
          ))}
        </div>
      )}

      <div className="agh-auto-ritual__progress" role="status" aria-live="polite">
        <span />
      </div>
    </div>
  )
}

export function AskPanel({ ask, disabled, onSubmit, durableArchive = false }) {
  const [numbers, setNumbers] = useState(['', '', ''])
  const [birthStep, setBirthStep] = useState(0)
  const [birth, setBirth] = useState({ date: '', time: '', gender: '' })
  const [exactTime, setExactTime] = useState(false)
  const [birthProfiles, setBirthProfiles] = useState([])
  const [archiveEnabled, setArchiveEnabled] = useState(durableArchive)
  const [fengshui, setFengshui] = useState({
    year: '',
    gender: '',
    facing: '',
  })

  useEffect(() => {
    if (!['birth_form', 'fengshui_form'].includes(ask?.kind)) return undefined
    let alive = true
    // 正式会员默认开启；只有服务端明确返回关闭，才退回本轮临时使用。
    setArchiveEnabled(durableArchive)
    api.birthProfiles()
      .then((rows) => {
        if (alive) setBirthProfiles(Array.isArray(rows) ? rows : [])
      })
      .catch(() => {
        if (alive) setBirthProfiles([])
      })
    if (durableArchive) {
      api.memoryConsent()
        .then((policy) => {
          if (alive) setArchiveEnabled(policy?.enabled === true)
        })
        .catch(() => {
          // 读取开关失败时沿用会员默认，不把已登录用户误画成访客。
        })
    }
    return () => { alive = false }
  }, [ask?.kind, durableArchive])

  if (!ask) return null

  if (ask.kind === 'meihua_numbers') {
    // 0 是合法的报数：引擎按「余 0 取 8」处理（meihua.mjs 的 m8/m6），(4,1,0) 起出豫卦。
    // 这里从前卡 1..999，比引擎还严——缘主报了个 0，提交键点下去**什么都不发生**、
    // 也不说为什么，看着就是卡死。闸门要么与引擎一致，要么就别拦。
    const blank = numbers.findIndex((n) => String(n).trim() === '')
    const submitNumbers = () => {
      if (blank >= 0) return
      onSubmit({ numbers: numbers.map(Number) })
    }
    return (
      <div className="agh-ask">
        <p>{ask.prompt}</p>
        <div className="agh-number-row">
          {numbers.map((number, index) => (
            <input
              key={index}
              autoFocus={index === 0}
              inputMode="numeric"
              value={number}
              aria-label={`第 ${index + 1} 个数`}
              onChange={(event) => {
                const next = [...numbers]
                next[index] = event.target.value.replace(/\D/g, '').slice(0, 3)
                setNumbers(next)
              }}
            />
          ))}
          {/* 不能填的时候就把键置灰并说明白，不能让它看着可点、点了没反应 */}
          <button
            type="button"
            disabled={disabled || blank >= 0}
            onClick={submitNumbers}
          >
            提交給道長
          </button>
        </div>
        {blank >= 0 && (
          <p className="agh-ask-hint">還差第 {'一二三'[blank] || blank + 1} 個數。請填寫三個 0–999 的整數。</p>
        )}
      </div>
    )
  }

  if (ask.kind === 'birth_form') {
    const persistBirthProfile = durableArchive && archiveEnabled
    const stepReady = [
      Boolean(birth.date),
      Boolean(birth.time),
      Boolean(birth.gender),
    ][birthStep]

    const nextBirthStep = () => {
      if (!stepReady || birthStep >= 2) return
      setBirthStep((step) => step + 1)
    }

    return (
      <div className="agh-ask agh-birth-flow">
        <header className="agh-birth-head">
          <div>
            <small>生辰資料</small>
            <strong>三步完成八字排盤</strong>
          </div>
          <span>{birthStep + 1} / 3</span>
        </header>

        {birthProfiles.length > 0 && birthStep === 0 && (
          <div className="agh-saved-profiles" aria-label="已保存的生辰檔">
            <small>也可以使用檔案中的加密生辰檔</small>
            <div>
              {birthProfiles.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSubmit({
                    birth_profile_id: profile.id,
                    consent: true,
                  })}
                >
                  {profile.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="agh-birth-progress" aria-label={`第 ${birthStep + 1} 步，共 3 步`}>
          {[0, 1, 2].map((step) => (
            <i key={step} className={step <= birthStep ? 'is-active' : ''} />
          ))}
        </div>

        <div
          className={birthStep === 0 ? 'agh-birth-step agh-birth-step--date' : 'agh-birth-step'}
          key={birthStep}
        >
          {birthStep === 0 && (
            <>
              <div className="agh-birth-question">
                <span>第一步</span>
                <h4>你是哪一天出生的？</h4>
                <p>
                  {persistBirthProfile
                    ? '請按公曆填寫。登入後，生辰會加密保存到檔案。'
                    : durableArchive
                      ? '你已關閉生辰自動保存；本次資料只用於排盤，不會保存到帳號。可在檔案頁重新開啟。'
                      : '請按公曆填寫。訪客資料只用於本次排盤。'}
                </p>
              </div>
              <BirthDatePicker
                value={birth.date}
                disabled={disabled}
                onChange={(date) => setBirth((current) => ({ ...current, date }))}
              />
            </>
          )}

          {birthStep === 1 && (
            <>
              <div className="agh-birth-question">
                <span>第二步</span>
                <h4>大約在什麼時辰出生？</h4>
                <p>知道大致時辰即可；如果記得準確時間，也可以直接填寫。</p>
              </div>
              {!exactTime ? (
                <>
                  <div className="agh-shichen-grid">
                    {SHICHEN.map((item) => (
                      <button
                        key={item.name}
                        type="button"
                        className={birth.time === item.value ? 'is-selected' : ''}
                        aria-pressed={birth.time === item.value}
                        onClick={() => setBirth((value) => ({ ...value, time: item.value }))}
                      >
                        <strong>{item.name}</strong>
                        <small>{item.range}</small>
                      </button>
                    ))}
                  </div>
                  <div className="agh-time-alternatives">
                    <button type="button" onClick={() => setExactTime(true)}>填寫準確時間</button>
                    <button
                      type="button"
                      className={birth.time === '未知' ? 'is-selected' : ''}
                      onClick={() => setBirth((value) => ({ ...value, time: '未知' }))}
                    >
                      不知道時辰
                    </button>
                  </div>
                </>
              ) : (
                <div className="agh-exact-time">
                  <label>
                    <span>準確出生時間</span>
                    <input
                      autoFocus
                      type="time"
                      value={birth.time === '未知' ? '' : birth.time}
                      onChange={(event) => setBirth((value) => ({ ...value, time: event.target.value }))}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setExactTime(false)
                      setBirth((value) => ({ ...value, time: '' }))
                    }}
                  >
                    返回選擇時辰
                  </button>
                </div>
              )}
            </>
          )}

          {birthStep === 2 && (
            <>
              <div className="agh-birth-question">
                <span>最後一步</span>
                <h4>請選擇你的出生性別</h4>
                <p>傳統排盤會用到出生性別。</p>
              </div>
              <div className="agh-gender-options">
                {[
                  { value: 'male', label: '男' },
                  { value: 'female', label: '女' },
                ].map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className={birth.gender === item.value ? 'is-selected' : ''}
                    aria-pressed={birth.gender === item.value}
                    onClick={() => setBirth((value) => ({ ...value, gender: item.value }))}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <dl className="agh-birth-summary">
                <div>
                  <dt>出生日期</dt>
                  <dd>{formatBirthDate(birth.date)}</dd>
                </div>
                <div>
                  <dt>出生时辰</dt>
                  <dd>{formatBirthTime(birth.time)}</dd>
                </div>
              </dl>
              <p className="agh-birth-privacy">
                {persistBirthProfile
                  ? '生辰會加密保存到目前帳號並用於排盤，可隨時在檔案中查看或刪除。'
                  : durableArchive
                    ? '你已關閉生辰自動保存；以上資料只用於本次排盤，不會保存到帳號。'
                    : '點擊「確認並排盤」，即表示你同意只為本次八字排盤使用以上生辰資訊。'}
              </p>
            </>
          )}
        </div>

        <footer className="agh-birth-actions">
          {birthStep > 0 ? (
            <button
              type="button"
              className="agh-birth-back"
              disabled={disabled}
              onClick={() => setBirthStep((step) => step - 1)}
            >
              上一步
            </button>
          ) : <span />}
          {birthStep < 2 ? (
            <button
              type="button"
              className="agh-birth-next"
              disabled={disabled || !stepReady}
              onClick={nextBirthStep}
            >
              继续
            </button>
          ) : (
            <button
              type="button"
              className="agh-birth-submit"
              disabled={disabled || !stepReady}
              onClick={() => onSubmit({
                ...birth,
                time: birth.time || '未知',
                consent: true,
                persist_profile: persistBirthProfile,
                ...(persistBirthProfile ? { profile_label: '我的生辰' } : {}),
              })}
            >
              {persistBirthProfile ? '保存生辰並排盤' : '確認並排盤'}
            </button>
          )}
        </footer>
      </div>
    )
  }

  if (ask.kind === 'fengshui_form') {
    const eligibleProfiles = birthProfiles.filter(
      (profile) => profile.fields_present?.includes('gender'),
    )
    const ready = /^\d{4}$/.test(fengshui.year) && Boolean(fengshui.gender)
    const directions = Array.isArray(ask.payload?.directions)
      ? ask.payload.directions
      : ['', '正北', '东北', '正东', '东南', '正南', '西南', '正西', '西北']
    return (
      <div className="agh-ask agh-fengshui-form">
        <header>
          <span><Compass size={19} aria-hidden="true" /></span>
          <div>
            <small>八宅风水 · 命卦定方</small>
            <strong>先定命卦，再看居家方位</strong>
          </div>
        </header>
        <p>{ask.prompt}</p>

        {eligibleProfiles.length > 0 && (
          <div className="agh-saved-profiles" aria-label="可用的生辰檔">
            <small>使用檔案中的加密生辰檔</small>
            <div>
              {eligibleProfiles.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSubmit({
                    birth_profile_id: profile.id,
                    facing: fengshui.facing,
                    consent: true,
                  })}
                >
                  {profile.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="agh-fengshui-fields">
          <label>
            <span>出生年份</span>
            <input
              inputMode="numeric"
              maxLength="4"
              placeholder="例如 1990"
              value={fengshui.year}
              onChange={(event) => setFengshui((current) => ({
                ...current,
                year: event.target.value.replace(/\D/g, '').slice(0, 4),
              }))}
            />
          </label>
          <fieldset>
            <legend>出生性别</legend>
            <div>
              {['男', '女'].map((gender) => (
                <button
                  key={gender}
                  type="button"
                  className={fengshui.gender === gender ? 'is-selected' : ''}
                  aria-pressed={fengshui.gender === gender}
                  onClick={() => setFengshui((current) => ({ ...current, gender }))}
                >
                  {gender}
                </button>
              ))}
            </div>
          </fieldset>
          <label>
            <span>住宅主要朝向（可不填）</span>
            <select
              value={fengshui.facing}
              onChange={(event) => setFengshui((current) => ({
                ...current,
                facing: event.target.value,
              }))}
            >
              {directions.map((direction) => (
                <option key={direction || 'unknown'} value={direction}>
                  {direction || '暂不确定'}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="agh-birth-privacy">
          點擊排盤即表示你同意只為本次八宅風水使用出生年份與性別。方位結果按傳統八宅簡化算法生成，僅供參考。
        </p>
        <button
          type="button"
          className="agh-fengshui-submit"
          disabled={disabled || !ready}
          onClick={() => onSubmit({ ...fengshui, consent: true })}
        >
          確認資訊並排盤
        </button>
      </div>
    )
  }

  // 六爻：卦已由道观 CSPRNG 起定，这里用三枚铜钱把冻结的六爻逐掷显现
  if (ask.kind === 'liuyao_shake') {
    return (
      <ChatWidget
        widget={{
          kind: WIDGET_LIUYAO,
          payload: { frozen: ask.payload?.lines, prompt: ask.prompt },
        }}
        disabled={disabled}
        onSubmit={() => onSubmit({ revealed: true })}
      />
    )
  }

  return <AutoRitual ask={ask} disabled={disabled} onSubmit={onSubmit} />
}
