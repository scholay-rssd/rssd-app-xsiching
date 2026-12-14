// 对话内的六爻显卦组件。
// 生产中的六爻组件只消费 Agent ask 已冻结的六爻，完成后回传 {revealed:true}；
// 它不选卦、不查卦典，也不生成排盘结论。
//
// 数据口径：
//   ① 六爻 = 三枚铜钱六掷。ask 流里由后端 CSPRNG 冻结六爻（payload.lines），
//      此处只随机打乱同一爻对应的铜钱正背排列，用于动画，不改变阴阳或动静；
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './chat-widgets.css'

export const WIDGET_LIUYAO = 'liuyao_coins'

const COIN_FRONT = '/coins/front-2.webp'
const COIN_BACK = '/coins/back-1.webp'

const YAO_NAMES = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻']

// ---------------------------------------------------------------- 六爻铜钱

// 三枚铜钱：正(字)=1、背=0；三同为动爻（老阳/老阴）
function classifyLine(bits) {
  const ones = bits.reduce((a, b) => a + b, 0)
  if (ones === 3) return { bits, value: 1, moving: true, tag: '老陽' }
  if (ones === 0) return { bits, value: 0, moving: true, tag: '老陰' }
  if (ones === 2) return { bits, value: 1, moving: false, tag: '少陽' }
  return { bits, value: 0, moving: false, tag: '少陰' }
}

function shuffle(list) {
  const next = [...list]
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[next[i], next[j]] = [next[j], next[i]]
  }
  return next
}

// 后端已冻结的爻（阴阳 + 是否动）→ 还原成一组合法的铜钱正背面
function bitsFromFrozen(line) {
  const yang = line?.yinYang === '阳'
  if (line?.moving) return yang ? [1, 1, 1] : [0, 0, 0]
  return yang ? shuffle([1, 1, 0]) : shuffle([1, 0, 0])
}

// 这里从前有个 randomBits()：没拿到冻结爻时就自己 Math.random 掷三枚铜钱。
// 它是错的，而且错得很难发现——缘主亲手「摇」出一卦，道长断的却是服务端另掷的那卦；
// 刷新页面又变回道长那一卦。更早的首页入口更糟：客户端掷出来的卦会被当成事实
// 发给道长，服务端从没排过这一盘，于是盘面卡、断法、一致性校验、道行全都不存在。
// 现在爻一律由服务端 CSPRNG 掷定并随 ask 下发（红线①）；给不出爻就不摇，不编。

function Coin({ face, spinning, delay }) {
  return (
    <span
      className={['aghw-coin', spinning ? 'is-spinning' : '', face === null ? 'is-idle' : ''].filter(Boolean).join(' ')}
      style={{ '--coin-delay': `${delay}ms` }}
    >
      <img src={face === 0 ? COIN_BACK : COIN_FRONT} alt="" draggable="false" />
      <b>{spinning || face === null ? '' : (face === 1 ? '字' : '背')}</b>
    </span>
  )
}

function LiuyaoCoins({ disabled, payload = {}, onSubmit }) {
  // 六爻必须整套由服务端掷定并送到，缺一爻都不摇（见上面 randomBits 那段注释）
  const frozen = Array.isArray(payload.frozen) && payload.frozen.length === 6
    ? payload.frozen
    : null
  const ready = Boolean(frozen)
  const [lines, setLines] = useState([])
  const [coins, setCoins] = useState([null, null, null])
  const [spinning, setSpinning] = useState(false)
  const [sent, setSent] = useState(false)
  const linesRef = useRef([])
  const spinRef = useRef(false)
  const timersRef = useRef([])

  useEffect(() => {
    const timers = timersRef.current
    return () => timers.forEach((id) => window.clearTimeout(id))
  }, [])

  const toss = useCallback((auto = false) => {
    if (spinRef.current || linesRef.current.length >= 6) return
    const index = linesRef.current.length
    const line = frozen?.[index]
    // 没有这一爻就不摇。宁可停在这儿让人看出不对，也不能随手掷一个冒充卦象
    if (!line) return
    spinRef.current = true
    setSpinning(true)
    const bits = bitsFromFrozen(line)
    timersRef.current.push(window.setTimeout(() => {
      const next = [...linesRef.current, classifyLine(bits)]
      linesRef.current = next
      spinRef.current = false
      setCoins(bits)
      setLines(next)
      setSpinning(false)
      if (auto && next.length < 6) {
        timersRef.current.push(window.setTimeout(() => toss(true), 360))
      }
    }, auto ? 460 : 820))
  }, [frozen])

  const movingIndexes = useMemo(
    () => lines.map((line, i) => (line.moving ? i : -1)).filter((i) => i >= 0),
    [lines],
  )

  const handoff = () => {
    if (sent || disabled || lines.length < 6) return
    setSent(true)
    const movingText = movingIndexes.length
      ? movingIndexes.map((i) => YAO_NAMES[i]).join('、')
      : '無動爻'
    onSubmit?.({
      revealed: true,
      // 只回传完成意图；六爻事实已经在服务端 ask 中冻结，浏览器不再据爻查卦典、
      // 拼本卦/变卦结论后交给 Agent。
      text: '六爻已经逐爻显现，请继续为我参详。',
      receipt: {
        kind: 'liuyao_shake',
        title: '六爻已定',
        yao: [...lines].reverse().map((line, i) => ({
          yang: line.value === 1,
          moving: Boolean(line.moving),
          position: lines.length - i,
        })),
        note: movingIndexes.length ? `動爻 ${movingText}` : '無動爻',
      },
    })
  }

  const step = Math.min(lines.length, 5)
  const finished = lines.length >= 6

  return (
    <section className="aghw aghw--liuyao" aria-label="六爻起卦">
      <header className="aghw__head">
        <span className="aghw__seal" aria-hidden="true">爻</span>
        <div className="aghw__title">
          <h3>{finished ? '六爻已成' : `第 ${lines.length + 1} 擲 · ${YAO_NAMES[step]}`}</h3>
        </div>
        <em className="aghw__stamp">{lines.length}/6</em>
      </header>

      <p className="aghw-ly__prompt">
        {payload.prompt || '心裡默念要問的事，點擊「擲銅錢」六次，卦就成了。'}
      </p>
      {!ready && <p className="aghw-ly__prompt" role="alert">卦象暫未準備好，請稍後重試。</p>}

      <div className="aghw-ly__stage">
        <div className="aghw-ly__coins" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <Coin key={i} face={spinning ? null : coins[i]} spinning={spinning} delay={i * 90} />
          ))}
        </div>

        <div className="aghw-ly__lines" aria-label="已成之爻">
          {[5, 4, 3, 2, 1, 0].map((index) => {
            const line = lines[index]
            return (
              <div
                key={YAO_NAMES[index]}
                className={['aghw-ly__line', line ? 'is-set' : 'is-empty', line?.moving ? 'is-moving' : ''].filter(Boolean).join(' ')}
                aria-label={line ? `${YAO_NAMES[index]} ${line.tag}` : `${YAO_NAMES[index]} 未显现`}
              >
                <small>{YAO_NAMES[index]}</small>
                <span className={line && line.value === 0 ? 'is-yin' : 'is-yang'}>
                  {line && line.value === 0 ? <><i /><i /></> : <i />}
                </span>
                <em>{line ? line.tag : '—'}</em>
              </div>
            )
          })}
        </div>
      </div>

      <footer className="aghw__foot">
        {!finished && (
          <>
            <button
              type="button"
              className="aghw__cta"
              disabled={disabled || spinning || !ready}
              onClick={() => toss(false)}
            >
              {spinning ? '銅錢正落…' : '擲銅錢'}
            </button>
            <button
              type="button"
              className="aghw__ghost"
              disabled={disabled || spinning || !ready}
              onClick={() => toss(true)}
            >
              自動完成剩餘投擲
            </button>
          </>
        )}
        {finished && (
          <button type="button" className="aghw__cta" disabled={disabled || sent} onClick={handoff}>
            {sent ? '已提交給道長' : '交給道長解讀'}
          </button>
        )}
      </footer>
    </section>
  )
}

// ---------------------------------------------------------------- 分发

export default function ChatWidget({ widget, disabled = false, onSubmit }) {
  if (!widget?.kind) return null
  if (widget.kind === WIDGET_LIUYAO) {
    return <LiuyaoCoins disabled={disabled} payload={widget.payload} onSubmit={onSubmit} />
  }
  return null
}
