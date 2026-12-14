// 六爻爻线：阳爻=整条金杠，阴爻=左右两段中间留缺口；动爻可高亮。
// lines: [{value:0|1, moving?:bool}]，自下而上（index0=初爻）。DOM 从上到下渲染需 reverse。

export default function HexagramLines({
  lines,
  width = 200,
  barHeight = 14,
  gap = 12,
  variant = 'solid', // solid | ghost
  showMoving = false, // 动爻是否染 seal-red
  dot = false, // 动爻右侧红点标记
  className = '',
}) {
  if (!lines || !lines.length) return null
  const ordered = [...lines].reverse() // 上爻在最上
  const gapPct = 0.16
  // 用百分比表示每段宽度：两段各占 (100%-间距)/2，中间留 gapPct 缺口。
  // 百分比对 width 为数值或 '100%' 字符串都成立（修复传字符串宽度时 NaN 导致阴爻不分两段的 bug）。
  const segW = `${((1 - gapPct) / 2) * 100}%`

  return (
    <div
      className={className}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap,
        width,
        opacity: variant === 'ghost' ? 0.16 : 1,
      }}
    >
      {ordered.map((l, i) => {
        const moving = showMoving && l.moving
        const color = moving ? 'var(--seal-red)' : 'var(--gold)'
        const bar = {
          height: barHeight,
          background: color,
          borderRadius: Math.max(1, Math.round(barHeight / 6)),
        }
        return (
          <div
            key={i}
            style={{ display: 'flex', alignItems: 'center', gap: 0, position: 'relative' }}
          >
            <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between' }}>
              {l.value === 1 ? (
                <div style={{ ...bar, width: '100%' }} />
              ) : (
                <>
                  <div style={{ ...bar, width: segW }} />
                  <div style={{ ...bar, width: segW }} />
                </>
              )}
            </div>
            {dot && l.moving && (
              <span
                style={{
                  position: 'absolute',
                  right: -18,
                  width: 11,
                  height: 11,
                  borderRadius: '50%',
                  background: 'var(--bg-base)',
                  border: '2px solid var(--seal-red)',
                }}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

/** 由 binary 串（下→上）构造 lines（无动爻信息） */
export function linesFromBinary(binary) {
  return binary.split('').map((c) => ({ value: Number(c), moving: false }))
}
