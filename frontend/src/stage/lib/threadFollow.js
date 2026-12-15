// 对话区滚动跟随的判断，都是纯函数。状态的含义见 useThreadFollow.js。

const NEAR_END = 24    // 缘主自己滚到离底这么近，就当他要跟着末行看
const HINT_GAP = 80    // 下面藏着不到两三行时不出按钮
const GLIDE_MS = 110   // 滑动的时间常数，越小越急

const endOf = ({ scrollHeight, clientHeight }) => Math.max(0, scrollHeight - clientHeight)

/** 该滚到哪里。turn 走到这一问的开头顶到上沿为止，tail 一直到底。 */
export function followTarget(mode, box) {
  const end = endOf(box)
  if (mode === 'tail' || box.turnTop == null) return end
  return Math.max(0, Math.min(end, box.turnTop))
}

/** 朝终点滑一帧。按经过的时间算，掉帧时步子跟着变大，不会越落越远。 */
export function glideStep(from, target, dt) {
  const left = target - from
  if (left <= 0.5) return target
  return from + left * (1 - Math.exp(-Math.min(dt, 100) / GLIDE_MS))
}

/** 一次滚动之后的状态。位置变小只可能是缘主往上翻：程序只往下滚，滚完都记了位置。 */
export function nextMode(mode, lastTop, box) {
  const gap = endOf(box) - box.scrollTop
  // 贴着底的「变小」是内容变短被夹回来，或 iOS 到底回弹，不是回看
  if (box.scrollTop < lastTop - 1 && gap > 2) return 'off'
  if (box.scrollTop > lastTop + 1 && gap < NEAR_END) return 'tail'
  return mode
}

/** 下面还有没看到、也不会自己滚上来的内容吗。 */
export function hasMoreBelow(mode, box) {
  const rest = mode === 'off' ? box.scrollTop : Math.max(box.scrollTop, followTarget(mode, box))
  return endOf(box) - rest > HINT_GAP
}
