'use client'

import { useState, useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, CheckCircle2, Clock, Tag, ShieldAlert } from 'lucide-react'
import ImageAnnotatorCanvas, { type CanvasShape, type ImageMeta } from '@/components/ImageAnnotatorCanvas'
import { useActivityMonitor, type KickReason } from '@/hooks/useActivityMonitor'
import AnnotatorStatsBar from '@/components/AnnotatorStatsBar'
import type { AnnotatorStat } from '@/lib/annotatorStats'

interface Project {
  id: string
  title: string
  task_type: string
  instructions: string
  label_options?: string[]
}

interface Task {
  id: string
  payload: {
    media_url?: string
    file_name?: string
    mime_type?: string
    prompt?: string
    response_a?: string
    response_b?: string
    text?: string
  }
}

export default function AnnotationWorkspace({
  project,
  task,
  annotatorId,
  priorFeedback,
  teamStats = [],
}: {
  project: Project
  task: Task | null
  annotatorId: string
  priorFeedback?: string | null
  teamStats?: AnnotatorStat[]
}) {
  const labels =
    project.label_options && project.label_options.length > 0
      ? project.label_options
      : ['Approved', 'Needs Fix', 'Invalid']

  // Normalize payload — malformed/imported rows can have null payloads,
  // which previously crashed the workspace with a TypeError.
  const payload = task?.payload || {}

  const [selectedLabels, setSelectedLabels] = useState<string[]>([])
  const [winner, setWinner] = useState<string>('')
  const [qualityScore, setQualityScore] = useState<number>(4)
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [kick, setKick] = useState<{ reason: KickReason; details?: string } | null>(null)

  // Image annotation studio state (shapes are normalized 0..1 coords)
  const [imageShapes, setImageShapes] = useState<CanvasShape[]>([])
  const [imageMeta, setImageMeta] = useState<ImageMeta | null>(null)

  const supabase = createClient()
  const router = useRouter()

  // ---- Activity-monitored session (task_sessions) -------------------------
  const sessionIdRef = useRef<string | null>(null)
  const sessionDoneRef = useRef(false)

  async function finalizeSession(status: string, activeSeconds: number, flagReason?: string) {
    if (!sessionIdRef.current || sessionDoneRef.current) return
    sessionDoneRef.current = true
    await supabase
      .from('task_sessions')
      .update({
        status,
        flag_reason: flagReason || null,
        active_seconds: activeSeconds,
        ended_at: new Date().toISOString(),
      })
      .eq('id', sessionIdRef.current)
  }

  async function handleKick(reason: KickReason, details?: string) {
    const secs = Math.floor(getActiveMs() / 1000)
    if (task) {
      await supabase.rpc('release_task', { p_task_id: task.id })
    }
    await finalizeSession(reason, secs, details)
    setKick({ reason, details })
  }

  const { activeSeconds, getActiveMs } = useActivityMonitor({
    enabled: Boolean(task) && !kick,
    onInactivity: () => handleKick('timed_out'),
    onScriptFlag: (d) => handleKick('flagged_script', d),
  })

  // Empty queue: poll every 15s so a newly uploaded job is claimed
  // automatically — no timer/session runs until a task exists.
  useEffect(() => {
    if (task || kick) return
    const t = setInterval(() => router.refresh(), 15000)
    return () => clearInterval(t)
  }, [task, kick, router])

  // Open a task_sessions row when a task is claimed
  useEffect(() => {
    if (!task) return
    let cancelled = false
    sessionIdRef.current = null
    sessionDoneRef.current = false

    ;(async () => {
      const { data } = await supabase
        .from('task_sessions')
        .insert({ task_id: task.id, annotator_id: annotatorId, status: 'active' })
        .select('id')
        .single()
      if (!cancelled && data) sessionIdRef.current = data.id
    })()

    // Heartbeat: persist accumulated active seconds every 15s
    const sync = setInterval(async () => {
      if (sessionIdRef.current && !sessionDoneRef.current) {
        await supabase
          .from('task_sessions')
          .update({ active_seconds: Math.floor(getActiveMs() / 1000) })
          .eq('id', sessionIdRef.current)
      }
    }, 15000)

    return () => {
      cancelled = true
      clearInterval(sync)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id])

  // ---- Draft autosave (localStorage) ---------------------------------------
  useEffect(() => {
    if (!task) return
    // Deferred so the restore isn't a synchronous setState-in-effect
    const t = setTimeout(() => {
      try {
        const raw = localStorage.getItem(`cb-draft-${task.id}`)
        if (!raw) return
        const d = JSON.parse(raw)
        if (Array.isArray(d.selectedLabels)) setSelectedLabels(d.selectedLabels)
        if (typeof d.winner === 'string') setWinner(d.winner)
        if (typeof d.qualityScore === 'number') setQualityScore(d.qualityScore)
        if (typeof d.notes === 'string') setNotes(d.notes)
        if (Array.isArray(d.imageShapes)) setImageShapes(d.imageShapes)
      } catch {
        /* corrupted draft — ignore */
      }
    }, 0)
    return () => clearTimeout(t)
  }, [task])

  useEffect(() => {
    if (!task) return
    const t = setTimeout(() => {
      localStorage.setItem(
        `cb-draft-${task.id}`,
        JSON.stringify({ selectedLabels, winner, qualityScore, notes, imageShapes })
      )
    }, 500)
    return () => clearTimeout(t)
  }, [task, selectedLabels, winner, qualityScore, notes, imageShapes])

  function toggleLabel(label: string) {
    setSelectedLabels((prev) =>
      prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label]
    )
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!task) return
    setSubmitting(true)

    // Derive legacy bounding_boxes (0-100 percent) for backward compatibility
    const boundingBoxes = imageShapes
      .filter((s) => s.type === 'bbox' && s.bbox)
      .map((s) => ({
        x: Math.round(s.bbox!.x * 100),
        y: Math.round(s.bbox!.y * 100),
        w: Math.round(s.bbox!.w * 100),
        h: Math.round(s.bbox!.h * 100),
        label: s.label,
      }))

    const activeSecs = Math.floor(getActiveMs() / 1000)

    await supabase.from('annotations').insert({
      task_id: task.id,
      annotator_id: annotatorId,
      result: {
        labels: selectedLabels,
        shapes: imageShapes,
        bounding_boxes: boundingBoxes,
        image: imageMeta,
        winner: winner || selectedLabels.join(', '),
        quality_score: qualityScore,
        notes,
        time_spent_seconds: activeSecs,
        active_seconds: activeSecs,
      },
    })

    await supabase
      .from('tasks')
      .update({ status: 'submitted', assigned_to: annotatorId })
      .eq('id', task.id)

    await finalizeSession('submitted', activeSecs)
    localStorage.removeItem(`cb-draft-${task.id}`)

    setSubmitting(false)
    router.refresh()
  }

  const isVideo =
    project.task_type === 'video_labeling' ||
    payload.mime_type?.startsWith('video/') ||
    Boolean(payload.media_url?.match(/\.(mp4|webm|mov)$/i))

  const isAudio =
    project.task_type === 'audio_labeling' ||
    payload.mime_type?.startsWith('audio/') ||
    Boolean(payload.media_url?.match(/\.(mp3|wav|ogg)$/i))

  const isImage =
    project.task_type === 'image_labeling' ||
    payload.mime_type?.startsWith('image/') ||
    Boolean(payload.media_url?.match(/\.(jpg|jpeg|png|webp|gif)$/i))

  const canSubmit =
    selectedLabels.length > 0 || Boolean(winner) || imageShapes.length > 0

  return (
    <div className="text-slate-100">
      {/* Compact context bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/dashboard"
            className="text-slate-400 hover:text-white flex items-center gap-1.5 text-sm shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Dashboard</span>
          </Link>
          <span className="text-slate-700 hidden sm:inline">|</span>
          <h1 className="font-bold text-base truncate">{project.title}</h1>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono bg-white/5 border border-white/10 px-3 py-1.5 rounded-lg w-fit">
          <Clock className="w-3.5 h-3.5 text-cyan-400" />
          <span className="text-cyan-300">
            {String(Math.floor(activeSeconds / 60)).padStart(2, '0')}:{String(activeSeconds % 60).padStart(2, '0')}
          </span>
        </div>
      </div>

      {/* Reviewer feedback from a previous rejection */}
      {priorFeedback && (
        <div className="bg-slate-900 border border-amber-500/30 rounded-xl px-5 py-3 text-xs text-amber-200/90 mb-6 flex items-start gap-2.5">
          <span className="mt-0.5 w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
          <span>
            <strong className="uppercase tracking-wider text-amber-400 mr-1.5">Reviewer feedback:</strong>
            {priorFeedback}
          </span>
        </div>
      )}

      {/* Instructions Banner */}
      <div className="bg-slate-900 border border-indigo-500/20 rounded-xl px-5 py-3 text-xs text-indigo-200/90 mb-6">
        <strong className="uppercase tracking-wider mr-2 text-indigo-400">
          Guidelines:
        </strong>
        {project.instructions}
      </div>

      {/* Own output & quality only — annotators never see teammates' stats */}
      <AnnotatorStatsBar stats={teamStats} label="My Output" />

      {/* Main Content */}
      {!task ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mb-4">
            <CheckCircle2 className="w-8 h-8 text-emerald-400" />
          </div>
          <h2 className="text-xl font-bold mb-1">No Jobs Available</h2>
          <p className="text-sm text-slate-400 mb-2 max-w-sm">
            There are no pending tasks in this project right now.
          </p>
          <p className="text-[11px] text-slate-500 mb-6 flex items-center gap-1.5">
            <Clock className="w-3 h-3" />
            Checking for new jobs every 15s — timer starts only when a task is assigned.
          </p>
          <Link
            href="/dashboard"
            className="px-5 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 rounded-lg text-sm font-medium transition"
          >
            Back to Dashboard
          </Link>
        </div>
      ) : (
        <div className="flex-1 max-w-6xl w-full mx-auto p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* LEFT 2 COLUMNS: Media / Text Viewer */}
          <div className="bg-slate-900 border border-white/10 rounded-2xl p-5 flex flex-col justify-center">
            {isImage && payload.media_url && (
              <div className="h-[60vh] lg:h-[560px] rounded-xl overflow-hidden border border-white/10 bg-black">
                <ImageAnnotatorCanvas
                  mediaUrl={payload.media_url}
                  labels={labels}
                  shapes={imageShapes}
                  onShapesChange={setImageShapes}
                  onReady={setImageMeta}
                />
              </div>
            )}

            {isVideo && payload.media_url && (
              <div className="space-y-2">
                <p className="text-xs text-slate-400">{payload.file_name}</p>
                <video
                  src={payload.media_url}
                  controls
                  className="w-full max-h-[60vh] lg:max-h-[500px] rounded-xl bg-black border border-white/10"
                />
              </div>
            )}

            {isAudio && payload.media_url && (
              <div className="p-8 text-center space-y-4">
                <p className="text-sm text-slate-300 font-medium">
                  {payload.file_name}
                </p>
                <audio src={payload.media_url} controls className="w-full" />
              </div>
            )}

            {!payload.media_url && (
              <div className="space-y-4">
                <div className="bg-black/40 p-4 rounded-xl border border-white/10">
                  <span className="text-xs uppercase text-slate-400 font-semibold">
                    Prompt / Text
                  </span>
                  <p className="mt-1 text-base text-white whitespace-pre-wrap">
                    {payload.prompt || payload.text}
                  </p>
                </div>

                {payload.response_a && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div
                      onClick={() => setWinner('response_a')}
                      className={`cursor-pointer p-4 rounded-xl border-2 transition ${
                        winner === 'response_a'
                          ? 'border-indigo-500 bg-indigo-500/10 shadow-lg shadow-indigo-500/10'
                          : 'border-white/10 bg-black/30 hover:border-white/25'
                      }`}
                    >
                      <strong className="text-xs text-indigo-400 block mb-2">
                        Response A
                      </strong>
                      <p className="text-sm text-slate-200 whitespace-pre-wrap">
                        {payload.response_a}
                      </p>
                    </div>
                    <div
                      onClick={() => setWinner('response_b')}
                      className={`cursor-pointer p-4 rounded-xl border-2 transition ${
                        winner === 'response_b'
                          ? 'border-emerald-500 bg-emerald-500/10 shadow-lg shadow-emerald-500/10'
                          : 'border-white/10 bg-black/30 hover:border-white/25'
                      }`}
                    >
                      <strong className="text-xs text-emerald-400 block mb-2">
                        Response B
                      </strong>
                      <p className="text-sm text-slate-200 whitespace-pre-wrap">
                        {payload.response_b}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* RIGHT COLUMN: Labeling Controls & Submit */}
          <form
            onSubmit={handleSubmit}
            className="bg-slate-900 border border-white/10 rounded-2xl p-5 flex flex-col justify-between space-y-5"
          >
            <div className="space-y-5">
              {/* Pairwise Quick Pick (only shown when response_a exists) */}
              {payload.response_a && (
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                    Preferred Response *
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'response_a', label: 'Response A' },
                      { id: 'tie', label: 'Tie' },
                      { id: 'response_b', label: 'Response B' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setWinner(opt.id)}
                        className={`py-2 px-2 rounded-lg text-xs font-medium border transition ${
                          winner === opt.id
                            ? 'bg-gradient-to-r from-indigo-600 to-indigo-500 border-indigo-400 text-white shadow-lg shadow-indigo-600/20'
                            : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Custom Label Tags */}
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 mb-2.5">
                  <Tag className="w-3.5 h-3.5 text-indigo-400" />
                  {isImage ? 'Image Tags (whole image)' : 'Select Labels'}
                </label>
                <div className="flex flex-wrap gap-2">
                  {labels.map((label) => {
                    const active = selectedLabels.includes(label)
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => toggleLabel(label)}
                        className={`px-3 py-2 rounded-lg text-xs font-medium border transition ${
                          active
                            ? 'bg-gradient-to-r from-indigo-600 to-indigo-500 border-indigo-400 text-white shadow-lg shadow-indigo-600/20'
                            : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Quality Slider */}
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Quality / Confidence Score:{' '}
                  <strong className="text-white">{qualityScore} / 5</strong>
                </label>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={qualityScore}
                  onChange={(e) => setQualityScore(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Annotation Notes
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Add rationale, object details, or timestamps..."
                  className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition placeholder:text-slate-600"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !canSubmit}
              className="w-full py-3 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 disabled:opacity-40 rounded-lg text-sm font-semibold transition shadow-lg shadow-emerald-600/20"
            >
              {submitting ? 'Saving...' : 'Submit Annotation & Next →'}
            </button>
          </form>
        </div>
      )}

      {/* Inactivity / anti-script kick modal */}
      {kick && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-slate-900 border border-white/10 rounded-2xl p-6 max-w-sm w-full space-y-4">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                kick.reason === 'flagged_script' ? 'bg-red-500/15 text-red-400' : 'bg-amber-500/15 text-amber-400'
              }`}>
                <ShieldAlert className="w-5 h-5" />
              </div>
              <h2 className="font-bold text-base">
                {kick.reason === 'flagged_script' ? 'Automated Activity Detected' : 'Inactivity Detected'}
              </h2>
            </div>
            <p className="text-sm text-slate-400">
              {kick.reason === 'flagged_script'
                ? 'Repetitive mouse movement or scripted input was detected. Your timer has been stopped and you have been removed from this task.'
                : 'No mouse or keyboard activity for 2 minutes. Your timer has been stopped and you are being returned to your dashboard.'}
            </p>
            {kick.details && (
              <p className="text-[11px] font-mono text-slate-500 bg-black/40 rounded-lg p-2 break-all">{kick.details}</p>
            )}
            <button
              onClick={() => { router.push('/dashboard'); router.refresh() }}
              className="w-full py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 rounded-lg text-sm font-semibold transition"
            >
              Return to Dashboard
            </button>
          </div>
        </div>
      )}
    </div>
  )
}