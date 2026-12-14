// 缘主图谱画布：自研力导向 + canvas 绘制，不引图库。
//
// 物理只有四种力，足够把这种规模（几十到几百枚节点）的图铺开：
//   ① 节点两两斥力（O(n²)，这个量级不需要 Barnes-Hut）
//   ② 边上的弹簧，静息长度按边的类型给
//   ③ 朝画布中心的微弱引力，防止孤岛飘走
//   ④ 关系视图专用的同心圆力：按到「我」的最短跳数分层
// alpha 逐帧衰减到阈值就停帧，不空转占 CPU；拖拽/换数据时重新升温。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const NODE_STYLE = {
  self: { fill: '#f0dca8', ring: '#f7ecc9', label: '#f4ecdc' },
  person: { fill: '#c9776a', ring: '#e0a396', label: '#eddcd6' },
  note: { fill: '#d5b06a', ring: '#eed3a0', label: '#efe4cd' },
  fact: { fill: '#8a8172', ring: '#b3a894', label: '#cec5b4' },
  case: { fill: '#6f8fa8', ring: '#9dbdd4', label: '#d6e2ea' },
}

const NOTE_KIND_FILL = {
  person: '#c9776a',
  event: '#d5b06a',
  topic: '#7fa08c',
  insight: '#a89bc9',
  place: '#9aa7b8',
}

// 不同语义的边，静息长度不同：血缘近、案卷远
const EDGE_LENGTH = {
  relationship: 96,
  about: 74,
  has_fact: 62,
  has_note: 104,
  has_case: 132,
  supports: 88,
  mentions: 96,
  caused: 88,
  follows: 88,
  same_as: 52,
}

const MIN_ALPHA = 0.006
const RING_GAP = 118

function nodeRadius(node) {
  if (node.type === 'self') return 17
  return 5.5 + Math.min(node.weight || 3, 9) * 1.35
}

function nodeFill(node) {
  if (node.type === 'note') return NOTE_KIND_FILL[node.data?.kind] || NODE_STYLE.note.fill
  return (NODE_STYLE[node.type] || NODE_STYLE.fact).fill
}

/** 按到「我」的最短跳数分层，供关系视图的同心圆力使用 */
function ringDepths(nodes, edges) {
  const adjacency = new Map(nodes.map((node) => [node.id, []]))
  for (const edge of edges) {
    if (!adjacency.has(edge.source) || !adjacency.has(edge.target)) continue
    adjacency.get(edge.source).push(edge.target)
    adjacency.get(edge.target).push(edge.source)
  }
  const depth = new Map()
  const queue = ['self']
  depth.set('self', 0)
  while (queue.length) {
    const current = queue.shift()
    for (const next of adjacency.get(current) || []) {
      if (depth.has(next)) continue
      depth.set(next, depth.get(current) + 1)
      queue.push(next)
    }
  }
  for (const node of nodes) {
    if (!depth.has(node.id)) depth.set(node.id, 3)
  }
  return depth
}

export default function GraphCanvas({
  nodes = [],
  edges = [],
  selectedId = null,
  onSelect,
  onOpen,
  layout = 'force',
  emptyHint = '图谱还是空的。',
}) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const stateRef = useRef({
    positions: new Map(),
    camera: { x: 0, y: 0, k: 1 },
    alpha: 1,
    size: { w: 800, h: 520 },
    drag: null,
    hoverId: null,
    pointer: null,
  })
  const [hoverId, setHoverId] = useState(null)
  const frameRef = useRef(0)

  const depths = useMemo(() => ringDepths(nodes, edges), [nodes, edges])
  const neighbors = useMemo(() => {
    const map = new Map()
    for (const edge of edges) {
      if (!map.has(edge.source)) map.set(edge.source, new Set())
      if (!map.has(edge.target)) map.set(edge.target, new Set())
      map.get(edge.source).add(edge.target)
      map.get(edge.target).add(edge.source)
    }
    return map
  }, [edges])

  // 数据变了：保留老节点坐标，新节点在中心附近随机播种，并重新升温
  useEffect(() => {
    const state = stateRef.current
    const next = new Map()
    const count = Math.max(nodes.length, 1)
    nodes.forEach((node, index) => {
      const old = state.positions.get(node.id)
      if (old) {
        next.set(node.id, old)
        return
      }
      const angle = (index / count) * Math.PI * 2
      const radius = node.id === 'self' ? 0 : 90 + (depths.get(node.id) || 1) * 60
      next.set(node.id, {
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      })
    })
    state.positions = next
    state.alpha = 1
  }, [nodes, depths])

  useEffect(() => {
    stateRef.current.alpha = Math.max(stateRef.current.alpha, 0.9)
  }, [layout])

  const tick = useCallback(() => {
    const state = stateRef.current
    const positions = state.positions
    const list = nodes.map((node) => ({ node, p: positions.get(node.id) })).filter((item) => item.p)
    const alpha = state.alpha

    // ① 斥力
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i]
      for (let j = i + 1; j < list.length; j += 1) {
        const b = list[j]
        let dx = b.p.x - a.p.x
        let dy = b.p.y - a.p.y
        let distSq = dx * dx + dy * dy
        if (distSq < 0.01) {
          dx = (Math.random() - 0.5) * 2
          dy = (Math.random() - 0.5) * 2
          distSq = dx * dx + dy * dy
        }
        const dist = Math.sqrt(distSq)
        const minDist = nodeRadius(a.node) + nodeRadius(b.node) + 16
        const force = (2600 / distSq + (dist < minDist ? (minDist - dist) * 0.9 : 0)) * alpha
        const fx = (dx / dist) * force
        const fy = (dy / dist) * force
        a.p.vx -= fx
        a.p.vy -= fy
        b.p.vx += fx
        b.p.vy += fy
      }
    }

    // ② 弹簧
    for (const edge of edges) {
      const a = positions.get(edge.source)
      const b = positions.get(edge.target)
      if (!a || !b) continue
      const dx = b.x - a.x
      const dy = b.y - a.y
      const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 0.01)
      const rest = EDGE_LENGTH[edge.type] || 90
      const force = (dist - rest) * 0.055 * alpha
      const fx = (dx / dist) * force
      const fy = (dy / dist) * force
      a.vx += fx
      a.vy += fy
      b.vx -= fx
      b.vy -= fy
    }

    // ③ 向心 + ④ 同心圆分层
    const radial = layout === 'radial'
    for (const { node, p } of list) {
      if (node.id === 'self') {
        p.vx += (0 - p.x) * 0.12 * alpha
        p.vy += (0 - p.y) * 0.12 * alpha
        continue
      }
      p.vx += (0 - p.x) * 0.006 * alpha
      p.vy += (0 - p.y) * 0.006 * alpha
      if (radial) {
        const target = (depths.get(node.id) || 3) * RING_GAP
        const dist = Math.max(Math.sqrt(p.x * p.x + p.y * p.y), 0.01)
        const pull = (target - dist) * 0.08 * alpha
        p.vx += (p.x / dist) * pull
        p.vy += (p.y / dist) * pull
      }
    }

    for (const { node, p } of list) {
      if (state.drag?.id === node.id) {
        p.vx = 0
        p.vy = 0
        continue
      }
      p.vx *= 0.82
      p.vy *= 0.82
      p.x += Math.max(-24, Math.min(24, p.vx))
      p.y += Math.max(-24, Math.min(24, p.vy))
    }
    state.alpha = Math.max(0, alpha - alpha * 0.022)
  }, [depths, edges, layout, nodes])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    const state = stateRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const { w, h } = state.size
    const dpr = window.devicePixelRatio || 1
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    const { x: cx, y: cy, k } = state.camera
    ctx.save()
    ctx.translate(w / 2 + cx, h / 2 + cy)
    ctx.scale(k, k)

    const active = state.hoverId || selectedId
    const near = active ? neighbors.get(active) || new Set() : null
    const isLit = (id) => !active || id === active || near.has(id)

    for (const edge of edges) {
      const a = state.positions.get(edge.source)
      const b = state.positions.get(edge.target)
      if (!a || !b) continue
      const lit = !active || (isLit(edge.source) && isLit(edge.target))
      const pending = edge.status === 'pending'
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.lineWidth = lit ? 1.1 : 0.6
      ctx.strokeStyle = pending
        ? `rgba(213, 176, 106, ${lit ? 0.34 : 0.08})`
        : `rgba(213, 176, 106, ${lit ? 0.24 : 0.06})`
      if (pending) ctx.setLineDash([4, 4])
      ctx.stroke()
      ctx.restore()
    }

    for (const node of nodes) {
      const p = state.positions.get(node.id)
      if (!p) continue
      const radius = nodeRadius(node)
      const lit = isLit(node.id)
      const pending = node.status === 'pending'
      const selected = node.id === selectedId

      ctx.save()
      ctx.globalAlpha = lit ? 1 : 0.34
      if (selected || node.id === state.hoverId) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius + 8, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(213, 176, 106, 0.14)'
        ctx.fill()
      }
      ctx.beginPath()
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
      if (pending) {
        ctx.fillStyle = 'rgba(18, 17, 14, 0.9)'
        ctx.fill()
        ctx.setLineDash([3, 3])
        ctx.lineWidth = 1.4
        ctx.strokeStyle = nodeFill(node)
        ctx.stroke()
      } else {
        ctx.fillStyle = nodeFill(node)
        ctx.fill()
        if (selected) {
          ctx.setLineDash([])
          ctx.lineWidth = 2
          ctx.strokeStyle = '#f7ecc9'
          ctx.stroke()
        }
      }
      if (node.type === 'self') {
        ctx.setLineDash([])
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius + 5, 0, Math.PI * 2)
        ctx.lineWidth = 1
        ctx.strokeStyle = 'rgba(240, 220, 168, 0.5)'
        ctx.stroke()
      }
      ctx.restore()

      // 标签：放大到一定程度、或本来就是要角、或正被指着，才写字
      const important = node.type === 'self' || node.type === 'person' || (node.weight || 0) >= 6
      if (k > 0.72 || important || node.id === active) {
        ctx.save()
        ctx.globalAlpha = lit ? 1 : 0.3
        ctx.font = `${node.type === 'self' ? 13 : 11.5}px "LXGW WenKai", serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        ctx.fillStyle = pending
          ? 'rgba(213, 176, 106, 0.7)'
          : (NODE_STYLE[node.type] || NODE_STYLE.note).label
        const label = node.label.length > 12 ? `${node.label.slice(0, 12)}…` : node.label
        ctx.shadowColor = 'rgba(0, 0, 0, 0.85)'
        ctx.shadowBlur = 5
        ctx.fillText(label, p.x, p.y + radius + 5)
        ctx.restore()
      }
    }
    ctx.restore()
  }, [edges, neighbors, nodes, selectedId])

  // 渲染循环：alpha 落到阈值以下就只重绘不再算力，指针交互时按需重绘
  useEffect(() => {
    let running = true
    const loop = () => {
      if (!running) return
      const state = stateRef.current
      if (state.alpha > MIN_ALPHA || state.drag) tick()
      draw()
      frameRef.current = window.requestAnimationFrame(loop)
    }
    frameRef.current = window.requestAnimationFrame(loop)
    return () => {
      running = false
      window.cancelAnimationFrame(frameRef.current)
    }
  }, [draw, tick])

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return undefined
    const resize = () => {
      const rect = wrap.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      stateRef.current.size = { w: rect.width, h: rect.height }
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      canvas.style.width = `${rect.width}px`
      canvas.style.height = `${rect.height}px`
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [])

  const toWorld = useCallback((clientX, clientY) => {
    const canvas = canvasRef.current
    const state = stateRef.current
    const rect = canvas.getBoundingClientRect()
    const { x: cx, y: cy, k } = state.camera
    return {
      x: (clientX - rect.left - state.size.w / 2 - cx) / k,
      y: (clientY - rect.top - state.size.h / 2 - cy) / k,
    }
  }, [])

  const hitTest = useCallback((world) => {
    const state = stateRef.current
    let best = null
    let bestDist = Infinity
    for (const node of nodes) {
      const p = state.positions.get(node.id)
      if (!p) continue
      const dx = world.x - p.x
      const dy = world.y - p.y
      const dist = Math.sqrt(dx * dx + dy * dy)
      if (dist <= nodeRadius(node) + 7 && dist < bestDist) {
        best = node
        bestDist = dist
      }
    }
    return best
  }, [nodes])

  const onPointerDown = (event) => {
    const state = stateRef.current
    event.currentTarget.setPointerCapture(event.pointerId)
    const world = toWorld(event.clientX, event.clientY)
    const node = hitTest(world)
    if (node) {
      state.drag = {
        id: node.id,
        offsetX: world.x - state.positions.get(node.id).x,
        offsetY: world.y - state.positions.get(node.id).y,
        moved: false,
      }
      state.alpha = Math.max(state.alpha, 0.5)
    } else {
      state.drag = { id: null, startX: event.clientX, startY: event.clientY, camX: state.camera.x, camY: state.camera.y, moved: false }
    }
  }

  const onPointerMove = (event) => {
    const state = stateRef.current
    if (state.drag) {
      state.drag.moved = true
      if (state.drag.id) {
        const world = toWorld(event.clientX, event.clientY)
        const p = state.positions.get(state.drag.id)
        if (p) {
          p.x = world.x - state.drag.offsetX
          p.y = world.y - state.drag.offsetY
        }
        state.alpha = Math.max(state.alpha, 0.36)
      } else {
        state.camera.x = state.drag.camX + (event.clientX - state.drag.startX)
        state.camera.y = state.drag.camY + (event.clientY - state.drag.startY)
      }
      return
    }
    const node = hitTest(toWorld(event.clientX, event.clientY))
    const id = node?.id || null
    if (id !== state.hoverId) {
      state.hoverId = id
      setHoverId(id)
    }
  }

  const onPointerUp = (event) => {
    const state = stateRef.current
    const drag = state.drag
    state.drag = null
    if (!drag) return
    if (drag.id && !drag.moved) {
      const node = nodes.find((item) => item.id === drag.id)
      if (node) onSelect?.(node)
      return
    }
    if (!drag.id && !drag.moved) {
      onSelect?.(null)
    }
    if (drag.id) {
      // 松手后让它重新参与布局
      state.alpha = Math.max(state.alpha, 0.25)
    }
    event.currentTarget.releasePointerCapture?.(event.pointerId)
  }

  const onDoubleClick = (event) => {
    const node = hitTest(toWorld(event.clientX, event.clientY))
    if (node) onOpen?.(node)
  }

  const onWheel = (event) => {
    event.preventDefault()
    const state = stateRef.current
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    const px = event.clientX - rect.left - state.size.w / 2
    const py = event.clientY - rect.top - state.size.h / 2
    const factor = Math.exp(-event.deltaY * 0.0016)
    const next = Math.max(0.35, Math.min(2.6, state.camera.k * factor))
    const ratio = next / state.camera.k
    // 以指针为锚点缩放，视觉上不跑位
    state.camera.x = px - (px - state.camera.x) * ratio
    state.camera.y = py - (py - state.camera.y) * ratio
    state.camera.k = next
  }

  const resetView = () => {
    const state = stateRef.current
    state.camera = { x: 0, y: 0, k: 1 }
    state.alpha = 1
  }

  const hovered = hoverId ? nodes.find((node) => node.id === hoverId) : null

  return (
    <div className="st-graph-canvas" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          stateRef.current.hoverId = null
          setHoverId(null)
        }}
        onDoubleClick={onDoubleClick}
        onWheel={onWheel}
        style={{ cursor: hoverId ? 'pointer' : 'grab' }}
      />
      {nodes.length <= 1 && <p className="st-graph-empty">{emptyHint}</p>}
      {hovered && hovered.id !== selectedId && (
        <div className="st-graph-tip" aria-hidden="true">
          <strong>{hovered.label}</strong>
          {hovered.data?.excerpt && <span>{hovered.data.excerpt}</span>}
        </div>
      )}
      <button type="button" className="st-graph-reset" onClick={resetView}>
        复位
      </button>
    </div>
  )
}
