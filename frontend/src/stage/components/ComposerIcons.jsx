// 问卦输入栏专用图标：左·能力（八卦轮），右·发送（太极）。
// 太极用双色：currentColor + --agh-send-void，贴合发送钮底色。

function IconShell({ size = 18, strokeWidth = 1.55, children, ...props }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  )
}

const BAGUA_TICKS = [0, 45, 90, 135, 180, 225, 270, 315]
  .map((deg) => {
    const rad = (deg * Math.PI) / 180
    const inner = 5.35
    const outer = 8.35
    const x1 = 12 + Math.sin(rad) * inner
    const y1 = 12 - Math.cos(rad) * inner
    const x2 = 12 + Math.sin(rad) * outer
    const y2 = 12 - Math.cos(rad) * outer
    return `M${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}`
  })
  .join('')

/** 八卦轮：打开大师能力 */
export function AbilityIcon({ size = 18, ...props }) {
  return (
    <IconShell size={size} {...props}>
      <circle cx="12" cy="12" r="9.25" />
      <circle cx="12" cy="12" r="2.8" />
      <path d={BAGUA_TICKS} />
    </IconShell>
  )
}

/** 太极：发送（经典阴阳鱼，左阴右阳） */
export function TaijiIcon({ size = 20, ...props }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      {...props}
    >
      {/* 阳底（右半亮） */}
      <circle cx="12" cy="12" r="9.5" fill="currentColor" />
      {/* 阴鱼：左大半圆 + 下鱼头 − 上鱼头 */}
      <path
        fill="var(--agh-send-void, #1a1814)"
        d="M12 2.5a9.5 9.5 0 0 0 0 19 4.75 4.75 0 0 0 0-9.5 4.75 4.75 0 0 1 0-9.5Z"
      />
      {/* 阳中阴眼（上鱼头） */}
      <circle cx="12" cy="7.25" r="1.35" fill="var(--agh-send-void, #1a1814)" />
      {/* 阴中阳眼（下鱼头） */}
      <circle cx="12" cy="16.75" r="1.35" fill="currentColor" />
    </svg>
  )
}

/** 流式中：停止 */
export function StopIcon({ size = 19, ...props }) {
  return (
    <IconShell size={size} strokeWidth="1.7" {...props}>
      <circle cx="12" cy="12" r="9.2" />
      <rect x="8.15" y="8.15" width="7.7" height="7.7" rx="1.15" fill="currentColor" stroke="none" />
    </IconShell>
  )
}
