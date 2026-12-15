// 对话区的滚动跟随。判断都在 threadFollow.js（纯函数，有测试），这里只接 DOM。
//
// 三种状态：
//   turn  跟着新长出来的字往下走，走到「这一问」顶到对话区上沿为止。
//         道长出字比人读得快，一直贴底等于逼着缘主追着末行看，开头早被推走了；
//         停在这一问的开头，缘主就能按自己的速度往下读。
//   tail  一直贴着末行。缘主自己滚到底、或点了「回到最新」才进来。
//   off   缘主在回看，一动不动。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { followTarget, glideStep, hasMoreBelow, nextMode } from './threadFollow.js'

export function useThreadFollow({ active, live, turnKey, needsUser }) {
  const scrollRef = useRef(null)
  const innerRef = useRef(null)
  const modeRef = useRef('turn')
  const lastTopRef = useRef(0)    // 上一次已知的位置：我们滚完也记，于是对不上的就是缘主滚的
  const posRef = useRef(0)        // 带小数的位置；scrollTop 会取整，慢速时靠它累计
  const frameRef = useRef(0)
  const frameTimeRef = useRef(0)
  const touchingRef = useRef(false)
  const [moreBelow, setMoreBelow] = useState(false)

  const measure = useCallback(() => {
    const el = scrollRef.current
    const inner = innerRef.current
    if (!el || !inner) return null
    const asked = inner.querySelectorAll('.agh-message--user')
    const last = asked[asked.length - 1]
    // 内衬的上边距就是给顶部「近问」带让出来的那一截，问题要停在它下面
    const inset = parseFloat(getComputedStyle(inner).paddingTop) || 0
    return {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      turnTop: last
        ? last.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - inset
        : null,
    }
  }, [])

  const moveTo = useCallback((top) => {
    const el = scrollRef.current
    if (!el) return
    posRef.current = top
    el.scrollTop = top
    lastTopRef.current = el.scrollTop
  }, [])

  const refreshHint = useCallback((box = measure()) => {
    if (box) setMoreBelow(hasMoreBelow(modeRef.current, box))
  }, [measure])

  const stop = useCallback(() => {
    cancelAnimationFrame(frameRef.current)
    frameRef.current = 0
  }, [])

  // 一条动画循环，只在还没到位时转。内容变高只是把终点推远，不会打断正在进行的滑动——
  // 从前每换一行重新发起一次平滑滚动，看着就是一顿一顿的。
  const run = useCallback((now) => {
    frameRef.current = 0
    const box = measure()
    if (!box || modeRef.current === 'off' || touchingRef.current) return
    const target = followTarget(modeRef.current, box)
    if (Math.abs(posRef.current - box.scrollTop) > 1) posRef.current = box.scrollTop
    if (target - posRef.current <= 0.5) {
      refreshHint(box)
      return
    }
    const dt = frameTimeRef.current ? now - frameTimeRef.current : 16
    frameTimeRef.current = now
    moveTo(glideStep(posRef.current, target, dt))
    frameRef.current = requestAnimationFrame(run)
  }, [measure, moveTo, refreshHint])

  const kick = useCallback(() => {
    if (frameRef.current || modeRef.current === 'off') return
    frameTimeRef.current = 0
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      const box = measure()
      if (box) moveTo(Math.max(box.scrollTop, followTarget(modeRef.current, box)))
      refreshHint()
      return
    }
    frameRef.current = requestAnimationFrame(run)
  }, [measure, moveTo, refreshHint, run])

  const setMode = useCallback((mode) => {
    modeRef.current = mode
    if (mode === 'off') stop()
    else kick()
    refreshHint()
  }, [kick, refreshHint, stop])

  // 换了一问（发出新问题，或翻开另一卷）就重新跟。翻旧卷不滑，直接到位。
  const liveRef = useRef(live)
  liveRef.current = live
  useLayoutEffect(() => {
    if (!active) return
    modeRef.current = 'turn'
    if (!liveRef.current) {
      const box = measure()
      if (box) moveTo(followTarget('turn', box))
    }
    kick()
    refreshHint()
  }, [active, turnKey, measure, moveTo, kick, refreshHint])

  // 摇卦、填生辰这类非做不可的一步要带进视野；正在回看前文就不拽，只留按钮。
  // 可点的选项不算：它跟在长回答后面，滚过去就把缘主从开头拽走了。
  useEffect(() => {
    if (active && needsUser && modeRef.current !== 'off') setMode('tail')
  }, [active, needsUser, setMode])

  // 正文、卦盘、图片、键盘升起都会改变高度，一处看住，不必逐个列依赖。
  useEffect(() => {
    if (!active || !scrollRef.current || !innerRef.current) return undefined
    const observer = new ResizeObserver(() => {
      kick()
      refreshHint()
    })
    observer.observe(innerRef.current)
    observer.observe(scrollRef.current)
    return () => {
      observer.disconnect()
      stop()
    }
  }, [active, kick, refreshHint, stop])

  const onScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const box = { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }
    const mode = nextMode(modeRef.current, lastTopRef.current, box)
    lastTopRef.current = el.scrollTop
    if (mode !== modeRef.current) setMode(mode)
    else refreshHint()
  }, [refreshHint, setMode])

  // 滚轮往上的那一下就松手，不等位置真的变——等的话，跟随会先把这一下抵消掉。
  const onWheel = useCallback((event) => {
    if (event.deltaY < 0 && scrollRef.current?.scrollTop > 0) setMode('off')
  }, [setMode])

  const onTouchStart = useCallback(() => {
    touchingRef.current = true
    stop()
  }, [stop])

  const onTouchEnd = useCallback((event) => {
    if (event.touches.length) return
    touchingRef.current = false
    kick()
  }, [kick])

  const toLatest = useCallback(() => setMode('tail'), [setMode])

  return {
    innerRef,
    moreBelow,
    toLatest,
    scrollProps: { ref: scrollRef, onScroll, onWheel, onTouchStart, onTouchEnd, onTouchCancel: onTouchEnd },
  }
}
