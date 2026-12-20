'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

export type KickReason = 'timed_out' | 'flagged_script'

interface UseActivityMonitorOptions {
  /** Master switch — only track while the annotator is inside a task. */
  enabled: boolean
  /** Called once when 120s of no user interaction elapses (visible tab). */
  onInactivity?: () => void
  /** Called once when automated/repetitive input is detected. */
  onScriptFlag?: (details: string) => void
}

interface MouseSample {
  x: number
  y: number
  t: number
}

const INACTIVITY_LIMIT_MS = 120_000 // 2 minutes
const SAMPLE_WINDOW = 14
const IDENTICAL_RUN = 10 // >10 identical patterns => flag

/**
 * Tracks *active* annotation time and detects abuse:
 *  - pauses while the tab is hidden (visibilitychange)
 *  - kicks after 120s without real interaction on a visible tab
 *  - flags >10 identical mouse deltas / A<->B coordinate oscillation /
 *    metronomic keypresses typical of mouse jigglers and scripts
 *
 * Returns accumulated active milliseconds. Callers persist it to
 * `task_sessions` periodically — the hook itself is DB-agnostic.
 */
export function useActivityMonitor({ enabled, onInactivity, onScriptFlag }: UseActivityMonitorOptions) {
  const [activeMs, setActiveMs] = useState(0)

  // bankedMs = time accumulated in finished visible segments;
  // segmentStart = start timestamp of the current visible segment.
  const bankedMsRef = useRef(0)
  const segmentStartRef = useRef<number | null>(null)
  const lastInteractionRef = useRef<number>(0)
  const visibleRef = useRef(true)
  const kickedRef = useRef(false)

  const mouseSamplesRef = useRef<MouseSample[]>([])
  const keySamplesRef = useRef<{ key: string; t: number }[]>([])

  const onInactivityRef = useRef(onInactivity)
  const onScriptFlagRef = useRef(onScriptFlag)
  useEffect(() => {
    onInactivityRef.current = onInactivity
    onScriptFlagRef.current = onScriptFlag
  }, [onInactivity, onScriptFlag])

  const totalMs = useCallback(() => {
    let total = bankedMsRef.current
    if (segmentStartRef.current !== null && visibleRef.current) {
      total += Date.now() - segmentStartRef.current
    }
    return total
  }, [])

  const freeze = useCallback(() => {
    if (segmentStartRef.current !== null) {
      bankedMsRef.current += Date.now() - segmentStartRef.current
      segmentStartRef.current = null
    }
    setActiveMs(totalMs())
  }, [totalMs])

  const kickOnce = useCallback((kind: KickReason, details?: string) => {
    if (kickedRef.current) return
    kickedRef.current = true
    if (segmentStartRef.current !== null) {
      bankedMsRef.current += Date.now() - segmentStartRef.current
      segmentStartRef.current = null
    }
    setActiveMs(totalMs())
    if (kind === 'timed_out') onInactivityRef.current?.()
    else onScriptFlagRef.current?.(details || 'automated activity detected')
  }, [totalMs])

  // -------------------------------------------------------------------------
  // Interaction + visibility listeners
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (!enabled) return

    const markInteraction = () => {
      lastInteractionRef.current = Date.now()
    }

    const onMouseMove = (e: MouseEvent) => {
      markInteraction()
      const samples = mouseSamplesRef.current
      samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp })
      if (samples.length > SAMPLE_WINDOW * 2) samples.splice(0, samples.length - SAMPLE_WINDOW * 2)
      analyzeMouse(samples, kickOnce)
    }

    const onKeyDown = (e: KeyboardEvent) => {
      markInteraction()
      const samples = keySamplesRef.current
      samples.push({ key: e.key, t: e.timeStamp })
      if (samples.length > SAMPLE_WINDOW * 2) samples.splice(0, samples.length - SAMPLE_WINDOW * 2)
      analyzeKeys(samples, kickOnce)
    }

    const onVisibility = () => {
      const visible = document.visibilityState === 'visible'
      visibleRef.current = visible
      if (!visible) {
        // Bank the current segment and freeze the idle clock so a hidden
        // tab can neither inflate time nor trigger a false kick.
        freeze()
        lastInteractionRef.current = Date.now()
      } else {
        segmentStartRef.current = Date.now()
        lastInteractionRef.current = Date.now()
      }
    }

    window.addEventListener('mousemove', onMouseMove, { passive: true })
    window.addEventListener('mousedown', markInteraction, { passive: true })
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('wheel', markInteraction, { passive: true })
    window.addEventListener('touchstart', markInteraction, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mousedown', markInteraction)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('wheel', markInteraction)
      window.removeEventListener('touchstart', markInteraction)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [enabled, freeze, kickOnce])

  // -------------------------------------------------------------------------
  // 1s heartbeat: accumulate display time + idle check
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (!enabled) return

    kickedRef.current = false
    bankedMsRef.current = 0
    segmentStartRef.current = document.visibilityState === 'visible' ? Date.now() : null
    lastInteractionRef.current = Date.now()
    mouseSamplesRef.current = []
    keySamplesRef.current = []

    const timer = setInterval(() => {
      if (kickedRef.current) return

      // Idle check only applies while the tab is visible
      if (visibleRef.current && Date.now() - lastInteractionRef.current > INACTIVITY_LIMIT_MS) {
        kickOnce('timed_out')
        return
      }

      setActiveMs(totalMs())
    }, 1000)

    return () => {
      clearInterval(timer)
      freeze()
    }
  }, [enabled, freeze, kickOnce, totalMs])

  return {
    /** Total accumulated active milliseconds (excludes hidden-tab time). */
    activeMs,
    /** Convenience: active seconds rounded down. */
    activeSeconds: Math.floor(activeMs / 1000),
    /** Freeze accumulation now and return the total in ms. */
    getActiveMs: useCallback(() => totalMs(), [totalMs]),
    /** Whether a kick (idle/script) has already fired this session. */
    wasKicked: kickedRef,
  }
}

// ---------------------------------------------------------------------------
// Bot-pattern analyzers (module scope — pure functions)
// ---------------------------------------------------------------------------

function analyzeMouse(samples: MouseSample[], kick: (k: KickReason, d?: string) => void) {
  if (samples.length < IDENTICAL_RUN + 1) return
  const tail = samples.slice(-(IDENTICAL_RUN + 1))

  // Pattern A: >10 consecutive identical (dx, dy) step vectors
  const deltas = tail.slice(1).map((p, i) => ({
    dx: Math.round(p.x - tail[i].x),
    dy: Math.round(p.y - tail[i].y),
  }))
  const first = deltas[0]
  const nonZero = first.dx !== 0 || first.dy !== 0
  const allSame = deltas.every((d) => d.dx === first.dx && d.dy === first.dy)

  if (nonZero && allSame) {
    kick('flagged_script', `identical mouse delta (${first.dx},${first.dy}) x${deltas.length}`)
    return
  }

  // Pattern B: oscillation between two exact coordinates A -> B -> A -> B
  const pts = tail.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)
  const a = pts[0]
  const b = pts[1]
  if (a !== b && pts.every((p, i) => p === (i % 2 === 0 ? a : b))) {
    kick('flagged_script', `coordinate oscillation (${a}) <-> (${b})`)
    return
  }

  // Pattern C: identical deltas AND metronome timing (dt variance ~ 0)
  const dts = tail.slice(1).map((p, i) => p.t - tail[i].t)
  const dtMean = dts.reduce((s, v) => s + v, 0) / dts.length
  const dtVar = dts.reduce((s, v) => s + (v - dtMean) ** 2, 0) / dts.length
  if (nonZero && allSame && dtVar < 0.5) {
    kick('flagged_script', `metronome movement dt≈${dtMean.toFixed(1)}ms delta (${first.dx},${first.dy})`)
  }
}

function analyzeKeys(samples: { key: string; t: number }[], kick: (k: KickReason, d?: string) => void) {
  if (samples.length < IDENTICAL_RUN + 1) return
  const tail = samples.slice(-(IDENTICAL_RUN + 1))
  const first = tail[0]
  if (!tail.every((s) => s.key === first.key)) return

  const dts = tail.slice(1).map((s, i) => s.t - tail[i].t)
  const dtMean = dts.reduce((s, v) => s + v, 0) / dts.length
  const dtVar = dts.reduce((s, v) => s + (v - dtMean) ** 2, 0) / dts.length
  // Same key + near-zero interval variance = macro/script, not typing
  if (dtVar < 1 && dtMean < 500) {
    kick('flagged_script', `identical keypress '${first.key}' dt≈${dtMean.toFixed(1)}ms x${dts.length}`)
  }
}
