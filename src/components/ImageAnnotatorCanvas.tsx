'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import {
  MousePointer2,
  Box,
  Hexagon,
  MapPin,
  CircleDot,
  ZoomIn,
  ZoomOut,
  Maximize,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  Trash2,
  RotateCcw,
  Sun,
  Contrast,
  Droplets,
} from 'lucide-react'

// ---------------------------------------------------------------------------
// Types — all coordinates are normalized 0..1 relative to natural image size
// ---------------------------------------------------------------------------

export type ShapeType = 'bbox' | 'polygon' | 'keypoint' | 'point'
export type Tool = 'select' | 'bbox' | 'polygon' | 'keypoint' | 'point'

export interface CanvasPoint {
  x: number
  y: number
}

export interface CanvasShape {
  id: string
  type: ShapeType
  label: string
  // bbox uses x/y/w/h; polygon/keypoint/point use points[]
  bbox?: { x: number; y: number; w: number; h: number }
  points?: CanvasPoint[]
  occluded?: boolean
  truncated?: boolean
  note?: string
  visible?: boolean
  locked?: boolean
}

export interface ImageMeta {
  width: number
  height: number
}

interface Props {
  mediaUrl: string
  labels: string[]
  shapes: CanvasShape[]
  onShapesChange: (shapes: CanvasShape[]) => void
  onReady?: (meta: ImageMeta) => void
}

const PALETTE = [
  '#6366f1', '#22c55e', '#f59e0b', '#ef4444', '#ec4899',
  '#06b6d4', '#a855f7', '#eab308', '#f97316', '#14b8a6',
]

const TOOLS: { id: Tool; key: string; icon: typeof Box; label: string }[] = [
  { id: 'select', key: 'V', icon: MousePointer2, label: 'Select / Edit' },
  { id: 'bbox', key: 'B', icon: Box, label: '2D Bounding Box' },
  { id: 'polygon', key: 'P', icon: Hexagon, label: 'Polygon' },
  { id: 'keypoint', key: 'K', icon: MapPin, label: 'Keypoints' },
  { id: 'point', key: 'D', icon: CircleDot, label: 'Point' },
]

function safeCapture(el: Element | null | undefined, pointerId: number) {
  try {
    el?.setPointerCapture?.(pointerId)
  } catch {
    // pointerId may not correspond to an active pointer (synthetic events, etc.)
  }
}

function uid() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function ImageAnnotatorCanvas({
  mediaUrl,
  labels,
  shapes,
  onShapesChange,
  onReady,
}: Props) {
  const [tool, setTool] = useState<Tool>('select')
  const [activeLabelIdx, setActiveLabelIdx] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showOverlay, setShowOverlay] = useState(true)
  const [showAdjust, setShowAdjust] = useState(false)
  const [adjust, setAdjust] = useState({ brightness: 100, contrast: 100, saturate: 100 })

  // View transform (zoom/pan)
  const [view, setView] = useState({ scale: 1, tx: 0, ty: 0 })
  const [spaceDown, setSpaceDown] = useState(false)
  const [imgSize, setImgSize] = useState<ImageMeta | null>(null)

  // Drawing drafts
  const [bboxDraft, setBboxDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [polyDraft, setPolyDraft] = useState<CanvasPoint[] | null>(null)
  const [polyHover, setPolyHover] = useState<CanvasPoint | null>(null)
  const [keypointDraft, setKeypointDraft] = useState<CanvasPoint[] | null>(null)

  // Drag state for select tool
  const dragRef = useRef<{
    mode: 'pan' | 'move' | 'resize' | 'vertex'
    shapeId?: string
    corner?: string
    vertexIdx?: number
    startNorm?: CanvasPoint
    origShape?: CanvasShape
    panStart?: { x: number; y: number; tx: number; ty: number }
  } | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  // Undo / redo history (snapshots of shapes array)
  const historyRef = useRef<{ past: CanvasShape[][]; future: CanvasShape[][] }>({
    past: [],
    future: [],
  })
  const [, forceRender] = useState(0)

  const activeLabel = labels[activeLabelIdx] || labels[0] || 'object'
  const labelColor = (label: string) => {
    const idx = labels.indexOf(label)
    return PALETTE[(idx >= 0 ? idx : label.length) % PALETTE.length]
  }

  // The canvas remounts with the workspace on every task change, so view,
  // drafts, selection and history all reset automatically — no effect needed.

  // -------------------------------------------------------------------------
  // History
  // -------------------------------------------------------------------------

  const commit = useCallback(
    (next: CanvasShape[]) => {
      historyRef.current.past.push(shapes)
      if (historyRef.current.past.length > 100) historyRef.current.past.shift()
      historyRef.current.future = []
      onShapesChange(next)
      forceRender((n) => n + 1)
    },
    [shapes, onShapesChange]
  )

  const undo = useCallback(() => {
    const h = historyRef.current
    if (h.past.length === 0) return
    h.future.push(shapes)
    const prev = h.past.pop()!
    onShapesChange(prev)
    forceRender((n) => n + 1)
  }, [shapes, onShapesChange])

  const redo = useCallback(() => {
    const h = historyRef.current
    if (h.future.length === 0) return
    h.past.push(shapes)
    const next = h.future.pop()!
    onShapesChange(next)
    forceRender((n) => n + 1)
  }, [shapes, onShapesChange])

  // -------------------------------------------------------------------------
  // Coordinate helpers — convert client px to normalized 0..1 image coords
  // -------------------------------------------------------------------------

  const toNorm = useCallback((clientX: number, clientY: number): CanvasPoint | null => {
    const el = contentRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    return {
      x: clamp((clientX - rect.left) / rect.width, 0, 1),
      y: clamp((clientY - rect.top) / rect.height, 0, 1),
    }
  }, [])

  // -------------------------------------------------------------------------
  // Zoom / pan
  // -------------------------------------------------------------------------

  const zoomAt = useCallback((clientX: number, clientY: number, factor: number) => {
    setView((v) => {
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect) return v
      const cx = clientX - rect.left
      const cy = clientY - rect.top
      const newScale = clamp(v.scale * factor, 0.1, 12)
      const k = newScale / v.scale
      return {
        scale: newScale,
        tx: cx - (cx - v.tx) * k,
        ty: cy - (cy - v.ty) * k,
      }
    })
  }, [])

  const zoomCenter = useCallback((factor: number) => {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor)
  }, [zoomAt])

  // Fit the whole image inside the viewport (used on load + Fit button)
  const fitView = useCallback(() => {
    const c = containerRef.current?.getBoundingClientRect()
    if (!c || c.width === 0 || c.height === 0 || !imgSize) return
    const s = Math.min(c.width / imgSize.width, c.height / imgSize.height) * 0.96
    setView({
      scale: s,
      tx: (c.width - imgSize.width * s) / 2,
      ty: (c.height - imgSize.height * s) / 2,
    })
  }, [imgSize])

  // Auto-fit once the image natural size is known
  useEffect(() => {
    if (imgSize) fitView()
  }, [imgSize, fitView])

  // Wheel zoom (non-passive listener so we can preventDefault)
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 0.89)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  // Space key for pan mode
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.code === 'Space') {
        e.preventDefault()
        setSpaceDown(true)
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  // -------------------------------------------------------------------------
  // Shape mutations
  // -------------------------------------------------------------------------

  const updateShape = useCallback(
    (id: string, updater: (s: CanvasShape) => CanvasShape) => {
      commit(shapes.map((s) => (s.id === id ? updater(s) : s)))
    },
    [commit, shapes]
  )

  const deleteShape = useCallback(
    (id: string) => {
      commit(shapes.filter((s) => s.id !== id))
      if (selectedId === id) setSelectedId(null)
    },
    [commit, shapes, selectedId]
  )

  const shapeAtPoint = useCallback(
    (p: CanvasPoint): CanvasShape | null => {
      // topmost = last drawn
      for (let i = shapes.length - 1; i >= 0; i--) {
        const s = shapes[i]
        if (s.visible === false || s.locked) continue
        const hit =
          s.type === 'bbox' && s.bbox
            ? p.x >= s.bbox.x && p.x <= s.bbox.x + s.bbox.w && p.y >= s.bbox.y && p.y <= s.bbox.y + s.bbox.h
            : (s.points || []).some((pt) => Math.hypot(pt.x - p.x, pt.y - p.y) < 0.015)
        if (hit) return s
      }
      return null
    },
    [shapes]
  )

  // -------------------------------------------------------------------------
  // Pointer handlers (drawing + pan + select-drag)
  // -------------------------------------------------------------------------

  function handlePointerDown(e: React.PointerEvent) {
    const isMiddle = e.button === 1
    const wantPan = spaceDown || isMiddle
    if (wantPan) {
      dragRef.current = {
        mode: 'pan',
        panStart: { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty },
      }
      safeCapture(e.target as Element, e.pointerId)
      return
    }
    if (e.button !== 0) return

    const p = toNorm(e.clientX, e.clientY)
    if (!p) return

    // Select tool: try grab a shape
    if (tool === 'select') {
      const hit = shapeAtPoint(p)
      if (hit) {
        setSelectedId(hit.id)
        dragRef.current = { mode: 'move', shapeId: hit.id, startNorm: p, origShape: hit }
      } else {
        setSelectedId(null)
      }
      safeCapture(e.target as Element, e.pointerId)
      return
    }

    // Drawing tools
    if (tool === 'bbox') {
      setBboxDraft({ x: p.x, y: p.y, w: 0, h: 0 })
      dragRef.current = { mode: 'resize', shapeId: '__bbox__', startNorm: p }
    } else if (tool === 'point') {
      commit([
        ...shapes,
        {
          id: uid(),
          type: 'point',
          label: activeLabel,
          points: [p],
          visible: true,
          locked: false,
        },
      ])
    }
    // polygon & keypoint use click handlers
    safeCapture(e.target as Element, e.pointerId)
  }

  function handlePointerMove(e: React.PointerEvent) {
    const d = dragRef.current
    const p = toNorm(e.clientX, e.clientY)

    if (d?.mode === 'pan' && d.panStart) {
      setView((v) => ({
        ...v,
        tx: d.panStart!.tx + (e.clientX - d.panStart!.x),
        ty: d.panStart!.ty + (e.clientY - d.panStart!.y),
      }))
      return
    }

    if (!p) return

    // Live previews while drawing
    if (tool === 'bbox' && d?.mode === 'resize' && d.startNorm) {
      const s = d.startNorm
      setBboxDraft({
        x: Math.min(s.x, p.x),
        y: Math.min(s.y, p.y),
        w: Math.abs(p.x - s.x),
        h: Math.abs(p.y - s.y),
      })
      return
    }
    if (tool === 'polygon' && polyDraft) setPolyHover(p)

    // Select-tool dragging
    if (tool === 'select' && d && d.shapeId && d.origShape && p) {
      const orig = d.origShape
      if (d.mode === 'move' && d.startNorm) {
        const dx = p.x - d.startNorm.x
        const dy = p.y - d.startNorm.y
        // move live without committing history until pointerup
        const moved = moveShape(orig, dx, dy)
        onShapesChange(shapes.map((s) => (s.id === orig.id ? moved : s)))
      }
    }
  }

  function handlePointerUp(e: React.PointerEvent) {
    const d = dragRef.current
    dragRef.current = null
    if (!d) return

    if (d.mode === 'pan') return

    const p = toNorm(e.clientX, e.clientY)

    if (d.mode === 'resize' && d.shapeId === '__bbox__' && bboxDraft && p) {
      if (bboxDraft.w > 0.005 && bboxDraft.h > 0.005) {
        commit([
          ...shapes,
          {
            id: uid(),
            type: 'bbox',
            label: activeLabel,
            bbox: bboxDraft,
            visible: true,
            locked: false,
          },
        ])
        setSelectedId(null)
      }
      setBboxDraft(null)
      return
    }

    // Commit move/resize drag into history once
    if (d.mode === 'move' && d.origShape) {
      const current = shapes.find((s) => s.id === d.shapeId)
      if (current && JSON.stringify(current) !== JSON.stringify(d.origShape)) {
        historyRef.current.past.push(shapes.map((s) => (s.id === d.origShape!.id ? d.origShape! : s)))
        historyRef.current.future = []
      }
    }
  }

  function moveShape(s: CanvasShape, dx: number, dy: number): CanvasShape {
    const clampP = (pt: CanvasPoint) => ({
      x: clamp(pt.x + dx, 0, 1),
      y: clamp(pt.y + dy, 0, 1),
    })
    if (s.bbox) {
      return {
        ...s,
        bbox: {
          x: clamp(s.bbox.x + dx, 0, 1 - s.bbox.w),
          y: clamp(s.bbox.y + dy, 0, 1 - s.bbox.h),
          w: s.bbox.w,
          h: s.bbox.h,
        },
      }
    }
    return { ...s, points: (s.points || []).map(clampP) }
  }

  // Click-based tools: polygon vertices & keypoints
  function handleSvgClick(e: React.MouseEvent) {
    if (tool !== 'polygon' && tool !== 'keypoint') return
    if ((e.target as Element).closest('[data-handle]')) return
    const p = toNorm(e.clientX, e.clientY)
    if (!p) return

    if (tool === 'polygon') {
      setPolyDraft((prev) => (prev ? [...prev, p] : [p]))
    } else {
      setKeypointDraft((prev) => (prev ? [...prev, p] : [p]))
    }
  }

  function closePolygon() {
    if (polyDraft && polyDraft.length >= 3) {
      commit([
        ...shapes,
        {
          id: uid(),
          type: 'polygon',
          label: activeLabel,
          points: polyDraft,
          visible: true,
          locked: false,
        },
      ])
    }
    setPolyDraft(null)
    setPolyHover(null)
  }

  function closeKeypoints() {
    if (keypointDraft && keypointDraft.length >= 1) {
      commit([
        ...shapes,
        {
          id: uid(),
          type: 'keypoint',
          label: activeLabel,
          points: keypointDraft,
          visible: true,
          locked: false,
        },
      ])
    }
    setKeypointDraft(null)
  }

  // -------------------------------------------------------------------------
  // Keyboard shortcuts
  // -------------------------------------------------------------------------

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

      const mod = e.ctrlKey || e.metaKey

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
        return
      }

      if (mod) return

      switch (e.key) {
        case 'v': case 'V': setTool('select'); break
        case 'b': case 'B': setTool('bbox'); break
        case 'p': case 'P': setTool('polygon'); break
        case 'k': case 'K': setTool('keypoint'); break
        case 'd': case 'D': setTool('point'); break
        case 'h': case 'H': setShowOverlay((s) => !s); break
        case '+': case '=': zoomCenter(1.25); break
        case '-': case '_': zoomCenter(0.8); break
        case '0': fitView(); break
        case 'Enter':
          if (polyDraft) closePolygon()
          else if (keypointDraft) closeKeypoints()
          break
        case 'Escape':
          setPolyDraft(null)
          setPolyHover(null)
          setKeypointDraft(null)
          setBboxDraft(null)
          setSelectedId(null)
          break
        case 'Delete': case 'Backspace':
          if (selectedId) {
            e.preventDefault()
            deleteShape(selectedId)
          }
          break
        default:
          if (/^[1-9]$/.test(e.key)) {
            const idx = Number(e.key) - 1
            if (idx < labels.length) setActiveLabelIdx(idx)
          }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, polyDraft, keypointDraft, labels.length, undo, redo, deleteShape, zoomCenter, fitView])

  // -------------------------------------------------------------------------
  // Render helpers
  // -------------------------------------------------------------------------

  const selected = shapes.find((s) => s.id === selectedId) || null

  function renderShape(s: CanvasShape) {
    const color = labelColor(s.label)
    const common = {
      stroke: color,
      strokeWidth: 2,
      vectorEffect: 'non-scaling-stroke' as const,
      fill: s.type === 'polygon' ? `${color}33` : 'none',
      style: { cursor: tool === 'select' ? 'move' : 'crosshair' },
      onPointerDown: (e: React.PointerEvent) => {
        if (tool !== 'select' || s.locked) return
        e.stopPropagation()
        setSelectedId(s.id)
        const p = toNorm(e.clientX, e.clientY)
        if (p) dragRef.current = { mode: 'move', shapeId: s.id, startNorm: p, origShape: s }
        safeCapture(e.target as Element, e.pointerId)
      },
    }

    if (s.type === 'bbox' && s.bbox) {
      const { x, y, w, h } = s.bbox
      return (
        <g key={s.id}>
          <rect x={x} y={y} width={w} height={h} {...common} />
          <text
            x={x}
            y={Math.max(0.02, y - 0.01)}
            fill={color}
            fontSize={0.025}
            style={{ userSelect: 'none' }}
          >
            {s.label}
          </text>
        </g>
      )
    }

    if (s.type === 'polygon' && s.points) {
      const pts = s.points.map((p) => `${p.x},${p.y}`).join(' ')
      return (
        <g key={s.id}>
          <polygon points={pts} {...common} />
          {s.points.map((p, i) => (
            <circle key={i} {...common} cx={p.x} cy={p.y} r={0.006} fill={color} />
          ))}
        </g>
      )
    }

    if ((s.type === 'keypoint' || s.type === 'point') && s.points) {
      return (
        <g key={s.id}>
          {s.points.map((p, i) => (
            <g key={i}>
              <circle {...common} cx={p.x} cy={p.y} r={0.008} fill={color} stroke="#fff" strokeWidth={0.002} vectorEffect="non-scaling-stroke" />
              {s.type === 'keypoint' && (
                <text x={p.x + 0.01} y={p.y - 0.01} fill={color} fontSize={0.02} style={{ userSelect: 'none' }}>
                  {i + 1}
                </text>
              )}
            </g>
          ))}
        </g>
      )
    }
    return null
  }

  function renderDraft() {
    if (bboxDraft && (bboxDraft.w > 0 || bboxDraft.h > 0)) {
      const { x, y, w, h } = bboxDraft
      return (
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          stroke="#818cf8"
          strokeWidth={2}
          strokeDasharray="0.01 0.008"
          vectorEffect="non-scaling-stroke"
          fill="#818cf833"
        />
      )
    }
    const pts = polyDraft
      ? [...polyDraft, ...(polyHover ? [polyHover] : [])]
      : null
    if (pts && pts.length > 0) {
      return (
        <g>
          {pts.length > 2 && (
            <polygon
              points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
              stroke="#818cf8"
              strokeWidth={2}
              strokeDasharray="0.01 0.008"
              vectorEffect="non-scaling-stroke"
              fill="#818cf822"
            />
          )}
          {pts.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={0.006} fill="#818cf8" />
          ))}
        </g>
      )
    }
    if (keypointDraft) {
      return (
        <g>
          {keypointDraft.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={0.008} fill="#818cf8" stroke="#fff" strokeWidth={0.002} vectorEffect="non-scaling-stroke" />
          ))}
        </g>
      )
    }
    return null
  }

  function renderSelection() {
    if (!selected || selected.visible === false) return null
    const color = labelColor(selected.label)

    if (selected.type === 'bbox' && selected.bbox) {
      const { x, y, w, h } = selected.bbox
      const corners: [string, number, number][] = [
        ['nw', x, y],
        ['ne', x + w, y],
        ['sw', x, y + h],
        ['se', x + w, y + h],
      ]
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} fill="none" stroke="#fff" strokeWidth={0.004} vectorEffect="non-scaling-stroke" strokeDasharray="0.01 0.006" />
          {corners.map(([c, cx, cy]) => (
            <rect
              key={c}
              data-handle={c}
              x={cx - 0.008}
              y={cy - 0.008}
              width={0.016}
              height={0.016}
              fill="#fff"
              stroke={color}
              strokeWidth={0.003}
              vectorEffect="non-scaling-stroke"
              style={{ cursor: 'nwse-resize' }}
              onPointerDown={(e) => {
                e.stopPropagation()
                dragRef.current = { mode: 'resize', shapeId: selected.id, corner: c, origShape: selected }
                safeCapture(e.target as Element, e.pointerId)
              }}
            />
          ))}
        </g>
      )
    }

    if (selected.type === 'polygon' && selected.points) {
      return (
        <g>
          {selected.points.map((p, i) => (
            <rect
              key={i}
              data-handle={`v${i}`}
              x={p.x - 0.008}
              y={p.y - 0.008}
              width={0.016}
              height={0.016}
              fill="#fff"
              stroke={color}
              strokeWidth={0.003}
              vectorEffect="non-scaling-stroke"
              style={{ cursor: 'move' }}
              onPointerDown={(e) => {
                e.stopPropagation()
                dragRef.current = { mode: 'vertex', shapeId: selected.id, vertexIdx: i, origShape: selected, startNorm: p }
                safeCapture(e.target as Element, e.pointerId)
              }}
            />
          ))}
        </g>
      )
    }
    return null
  }

  // Resize/vertex drag handling inside pointermove — extend existing handler
  // (kept separate for clarity; merged via dragRef modes 'resize'/'vertex')
  const basePointerMove = handlePointerMove
  function handlePointerMoveExtended(e: React.PointerEvent) {
    const d = dragRef.current
    const p = toNorm(e.clientX, e.clientY)
    if (d && (d.mode === 'resize' || d.mode === 'vertex') && d.shapeId && d.shapeId !== '__bbox__' && d.origShape && p) {
      const orig = d.origShape
      let next = orig
      if (d.mode === 'vertex' && d.vertexIdx !== undefined && orig.points) {
        const pts = orig.points.map((pt, i) => (i === d.vertexIdx ? p : pt))
        next = { ...orig, points: pts }
      } else if (d.mode === 'resize' && orig.bbox && d.corner) {
        const b = { ...orig.bbox }
        const [cx, cy] = d.corner === 'nw' ? [b.x, b.y]
          : d.corner === 'ne' ? [b.x + b.w, b.y]
          : d.corner === 'sw' ? [b.x, b.y + b.h]
          : [b.x + b.w, b.y + b.h]
        // anchor = opposite corner
        const ax = d.corner.includes('w') ? b.x + b.w : b.x
        const ay = d.corner.includes('n') ? b.y + b.h : b.y
        const nx = clamp(p.x, 0, 1)
        const ny = clamp(p.y, 0, 1)
        next = {
          ...orig,
          bbox: {
            x: Math.min(ax, nx),
            y: Math.min(ay, ny),
            w: Math.abs(ax - nx),
            h: Math.abs(ay - ny),
          },
        }
        void cx; void cy
      }
      if (next !== orig) onShapesChange(shapes.map((s) => (s.id === orig.id ? next : s)))
      return
    }
    basePointerMove(e)
  }

  function handlePointerUpExtended(e: React.PointerEvent) {
    const d = dragRef.current
    if (d && (d.mode === 'move' || d.mode === 'resize' || d.mode === 'vertex') && d.shapeId && d.shapeId !== '__bbox__' && d.origShape) {
      const current = shapes.find((s) => s.id === d.shapeId)
      if (current && JSON.stringify(current) !== JSON.stringify(d.origShape)) {
        // replace live-edited array with history push
        historyRef.current.past.push(shapes.map((s) => (s.id === d.origShape!.id ? d.origShape! : s)))
        historyRef.current.future = []
        forceRender((n) => n + 1)
      }
      dragRef.current = null
      return
    }
    handlePointerUp(e)
  }

  // -------------------------------------------------------------------------
  // Objects panel helpers
  // -------------------------------------------------------------------------

  const TYPE_ICON: Record<ShapeType, string> = {
    bbox: '⬜',
    polygon: '⬠',
    keypoint: '📍',
    point: '•',
  }

  const filter = `brightness(${adjust.brightness}%) contrast(${adjust.contrast}%) saturate(${adjust.saturate}%)`

  return (
    <div className="flex flex-col lg:flex-row h-full min-h-0">
      {/* Left toolbar — horizontal scroll strip on mobile, vertical rail on desktop */}
      <div className="flex lg:flex-col flex-row gap-1 p-2 bg-slate-900/60 backdrop-blur-xl border-b lg:border-b-0 lg:border-r border-white/10 overflow-x-auto lg:overflow-visible shrink-0">
        {TOOLS.map(({ id, key, icon: Icon, label }) => (
          <button
            key={id}
            type="button"
            title={`${label} (${key})`}
            onClick={() => setTool(id)}
            className={`p-2 rounded-lg transition ${
              tool === id
                ? 'bg-gradient-to-br from-indigo-500 to-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                : 'text-slate-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Icon className="w-4 h-4" />
          </button>
        ))}
        <div className="my-1 border-t border-white/10 lg:mx-0 mx-1" />
        <button type="button" title="Zoom in (+)" onClick={() => zoomCenter(1.25)} className="p-2 rounded-lg text-slate-400 hover:bg-white/10 hover:text-white">
          <ZoomIn className="w-4 h-4" />
        </button>
        <button type="button" title="Zoom out (-)" onClick={() => zoomCenter(0.8)} className="p-2 rounded-lg text-slate-400 hover:bg-white/10 hover:text-white">
          <ZoomOut className="w-4 h-4" />
        </button>
        <button type="button" title="Fit image to screen (0)" onClick={fitView} className="p-2 rounded-lg text-slate-400 hover:bg-white/10 hover:text-white">
          <Maximize className="w-4 h-4" />
        </button>
        <button type="button" title="Toggle overlays (H)" onClick={() => setShowOverlay((s) => !s)} className={`p-2 rounded-lg transition ${showOverlay ? 'text-indigo-300 bg-indigo-500/20' : 'text-slate-400 hover:bg-white/10'}`}>
          {showOverlay ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
        </button>
        <button type="button" title="Image adjustments" onClick={() => setShowAdjust((s) => !s)} className={`p-2 rounded-lg transition ${showAdjust ? 'text-amber-300 bg-amber-500/20' : 'text-slate-400 hover:bg-white/10'}`}>
          <Sun className="w-4 h-4" />
        </button>
        <button type="button" title="Undo (Ctrl+Z)" onClick={undo} className="p-2 rounded-lg text-slate-400 hover:bg-white/10 hover:text-white">
          <RotateCcw className="w-4 h-4" />
        </button>
      </div>

      {/* Canvas viewport */}
      <div className="relative flex-1 min-h-[300px] lg:min-h-0 min-w-0 bg-[#05070D] overflow-hidden">
        <div
          ref={containerRef}
          className="absolute inset-0 overflow-hidden"
          style={{ cursor: spaceDown ? 'grab' : tool === 'select' ? 'default' : 'crosshair' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMoveExtended}
          onPointerUp={handlePointerUpExtended}
        >
          <div
            ref={contentRef}
            className="absolute top-0 left-0"
            style={{
              transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`,
              transformOrigin: '0 0',
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={mediaUrl}
              alt="Annotation target"
              draggable={false}
              onLoad={(e) => {
                const img = e.target as HTMLImageElement
                const meta = { width: img.naturalWidth, height: img.naturalHeight }
                setImgSize(meta)
                onReady?.(meta)
              }}
              className="block select-none"
              style={{ width: imgSize?.width, height: imgSize?.height, filter: adjust.brightness !== 100 || adjust.contrast !== 100 || adjust.saturate !== 100 ? filter : undefined }}
            />
            {showOverlay && (
              <svg
                ref={svgRef}
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full"
                onClick={handleSvgClick}
                onDoubleClick={() => {
                  if (polyDraft) closePolygon()
                  else if (keypointDraft) closeKeypoints()
                }}
              >
                {shapes.filter((s) => s.visible !== false).map(renderShape)}
                {renderDraft()}
                {renderSelection()}
              </svg>
            )}
          </div>
        </div>

        {/* Crosshair guides while bbox drawing */}
        {tool === 'bbox' && bboxDraft && showOverlay && (
          <div className="absolute inset-0 pointer-events-none">
            <div className="absolute top-1/2 left-0 right-0 h-px bg-indigo-400/40" />
            <div className="absolute left-1/2 top-0 bottom-0 w-px bg-indigo-400/40" />
          </div>
        )}

        {/* Adjustments popover */}
        {showAdjust && (
          <div className="absolute top-3 right-3 w-56 glass-strong rounded-xl p-4 space-y-3 shadow-2xl z-10">
            <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Contrast className="w-3.5 h-3.5 text-amber-400" /> Image Adjustments
            </p>
            {(
              [
                ['brightness', 'Brightness', Sun],
                ['contrast', 'Contrast', Contrast],
                ['saturate', 'Saturation', Droplets],
              ] as const
            ).map(([key, label, Icon]) => (
              <div key={key}>
                <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                  <span className="flex items-center gap-1"><Icon className="w-3 h-3" />{label}</span>
                  <span>{adjust[key]}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={200}
                  value={adjust[key]}
                  onChange={(e) => setAdjust((a) => ({ ...a, [key]: Number(e.target.value) }))}
                  className="w-full accent-amber-500"
                />
              </div>
            ))}
            <button
              onClick={() => setAdjust({ brightness: 100, contrast: 100, saturate: 100 })}
              className="text-[11px] text-slate-400 hover:text-white"
            >
              Reset
            </button>
          </div>
        )}

        {/* Tool hint */}
        <div className="absolute bottom-3 left-3 text-[11px] text-slate-300 bg-slate-900/80 backdrop-blur-md px-2.5 py-1.5 rounded-lg border border-white/10">
          {tool === 'select' && 'Click shape to select · drag to move · drag corner handles to resize'}
          {tool === 'bbox' && 'Drag to draw box · release to commit'}
          {tool === 'polygon' && 'Click points · double-click / Enter to close · Esc to cancel'}
          {tool === 'keypoint' && 'Click points · Enter / double-click to finish set · Esc to cancel'}
          {tool === 'point' && 'Click to place a point'}
          {' · Space+drag pan · wheel zoom'}
        </div>
      </div>

      {/* Right: objects / layers panel — bottom sheet on mobile, side rail on desktop */}
      <div className="w-full lg:w-60 shrink-0 bg-slate-900/60 backdrop-blur-xl border-t lg:border-t-0 lg:border-l border-white/10 flex flex-col max-h-[40vh] lg:max-h-none">
        <div className="px-3 py-2.5 border-b border-white/10 text-xs font-semibold text-slate-300">
          Objects ({shapes.length})
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {shapes.length === 0 && (
            <p className="text-[11px] text-slate-500 px-2 py-4 text-center">
              No shapes yet. Pick a tool and start drawing.
            </p>
          )}
          {shapes.map((s, idx) => {
            const color = labelColor(s.label)
            const isSel = s.id === selectedId
            return (
              <div
                key={s.id}
                onClick={() => setSelectedId(s.id)}
                className={`flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer text-xs border ${
                  isSel ? 'border-indigo-500/60 bg-indigo-500/10' : 'border-transparent hover:bg-white/5'
                } ${s.visible === false ? 'opacity-50' : ''}`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: color }}
                />
                <span className="text-slate-500 w-4">{TYPE_ICON[s.type]}</span>
                <span className="flex-1 truncate font-medium text-slate-200">
                  #{idx + 1} {s.label}
                </span>
                <button
                  type="button"
                  title={s.visible === false ? 'Show' : 'Hide'}
                  onClick={(e) => {
                    e.stopPropagation()
                    updateShape(s.id, (sh) => ({ ...sh, visible: sh.visible === false ? true : false }))
                  }}
                  className="text-slate-500 hover:text-white"
                >
                  {s.visible === false ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  title={s.locked ? 'Unlock' : 'Lock'}
                  onClick={(e) => {
                    e.stopPropagation()
                    updateShape(s.id, (sh) => ({ ...sh, locked: !sh.locked }))
                  }}
                  className={s.locked ? 'text-amber-400' : 'text-slate-500 hover:text-white'}
                >
                  {s.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  title="Delete"
                  onClick={(e) => {
                    e.stopPropagation()
                    deleteShape(s.id)
                  }}
                  className="text-slate-500 hover:text-red-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )
          })}
        </div>

        {/* Per-object attributes */}
        {selected && (
          <div className="border-t border-white/10 p-3 space-y-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Object #{shapes.indexOf(selected) + 1} Attributes
            </p>
            <div>
              <label className="block text-[10px] text-slate-500 mb-1">Class Label</label>
              <select
                value={selected.label}
                onChange={(e) => updateShape(selected.id, (s) => ({ ...s, label: e.target.value }))}
                className="w-full px-2 py-1.5 bg-white/5 border border-white/10 rounded text-xs focus:outline-none focus:border-indigo-500/60 transition"
              >
                {labels.map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </div>
            <div className="flex gap-3">
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(selected.occluded)}
                  onChange={(e) => updateShape(selected.id, (s) => ({ ...s, occluded: e.target.checked }))}
                  className="accent-indigo-500"
                />
                Occluded
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(selected.truncated)}
                  onChange={(e) => updateShape(selected.id, (s) => ({ ...s, truncated: e.target.checked }))}
                  className="accent-indigo-500"
                />
                Truncated
              </label>
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-1">Note</label>
              <input
                type="text"
                value={selected.note || ''}
                onChange={(e) => updateShape(selected.id, (s) => ({ ...s, note: e.target.value }))}
                placeholder="Optional note..."
                className="w-full px-2 py-1.5 bg-white/5 border border-white/10 rounded text-xs focus:outline-none focus:border-indigo-500/60 transition"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
