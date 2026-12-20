'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Check, X, FileJson, Box, FolderDown, Video, Music, FileText, Tag, Flag, Pencil, Crown } from 'lucide-react'
import { goldMatches } from '@/lib/gold'
import AnnotatorStatsBar from '@/components/AnnotatorStatsBar'
import type { AnnotatorStat } from '@/lib/annotatorStats'

interface CanvasPoint {
  x: number
  y: number
}

interface CanvasShape {
  id?: string
  type?: 'bbox' | 'polygon' | 'keypoint' | 'point'
  label?: string
  bbox?: { x: number; y: number; w: number; h: number }
  points?: CanvasPoint[]
  occluded?: boolean
  truncated?: boolean
  note?: string
}

interface LegacyBox {
  x: number
  y: number
  w: number
  h: number
  label?: string
}

interface Annotation {
  id: string
  annotator_id?: string
  reviewer_id?: string | null
  result: {
    labels?: string[]
    winner?: string
    quality_score?: number
    notes?: string
    time_spent_seconds?: number
    shapes?: CanvasShape[]
    bounding_boxes?: LegacyBox[]
    image?: { width: number; height: number }
    reviewer_notes?: string
    qa_edit?: {
      original_result: Record<string, unknown>
      edited_by: string
      edited_at: string
    }
  }
}

interface TaskWithAnnotations {
  id: string
  status: string
  client_name?: string | null
  is_gold?: boolean | null
  gold_answer?: { labels?: string[]; winner?: string } | null
  payload: {
    prompt?: string
    response_a?: string
    response_b?: string
    text?: string
    file_name?: string
    media_url?: string
    mime_type?: string
  }
  annotations: Annotation[]
}

function detectMediaType(task: TaskWithAnnotations, taskType?: string): 'image' | 'video' | 'audio' | 'text' {
  // Project modality is the authoritative signal — pasted/signed URLs often
  // have no file extension or mime_type, which would misclassify as 'text'.
  if (taskType === 'image_labeling') return 'image'
  if (taskType === 'video_labeling') return 'video'
  if (taskType === 'audio_labeling') return 'audio'
  if (taskType === 'text_classification' || taskType === 'llm_pairwise') return 'text'

  const url = task.payload.media_url || ''
  const mime = task.payload.mime_type || ''
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url)) return 'video'
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac)(\?|#|$)/i.test(url)) return 'audio'
  if (mime.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif|svg)(\?|#|$)/i.test(url)) return 'image'
  return 'text'
}

// Normalized 0..1 shapes, falling back to legacy 0..100 bounding_boxes
function getShapes(task: TaskWithAnnotations): CanvasShape[] {
  const res = task.annotations?.[task.annotations.length - 1]?.result
  if (res?.shapes?.length) return res.shapes
  return (res?.bounding_boxes || []).map((b, i) => ({
    id: `legacy-${i}`,
    type: 'bbox' as const,
    label: b.label || 'object',
    bbox: { x: b.x / 100, y: b.y / 100, w: b.w / 100, h: b.h / 100 },
  }))
}

export interface TaskSessionInfo {
  activeSeconds: number
  flagged: boolean
  timedOut: boolean
  flagReason: string | null
}

export default function QAQueueWorkspace({
  project,
  tasks,
  reviewerId,
  sessionsByTask = {},
  teamStats = [],
}: {
  project: { id: string; title: string; task_type?: string; label_options?: string[] }
  tasks: TaskWithAnnotations[]
  reviewerId: string
  sessionsByTask?: Record<string, TaskSessionInfo>
  teamStats?: AnnotatorStat[]
}) {
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [rejectNotes, setRejectNotes] = useState<Record<string, string>>({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<Record<string, { labels: string[]; winner: string; score: number; notes: string }>>({})
  const [filterModality, setFilterModality] = useState<'all' | 'image' | 'video' | 'audio' | 'text'>('all')
  const [filterFlags, setFilterFlags] = useState<'all' | 'flagged' | 'gold'>('all')
  const [queueIdx, setQueueIdx] = useState(0)
  const supabase = createClient()
  const router = useRouter()

  function audit(action: string, entityType: string, entityId: string, metadata?: Record<string, unknown>) {
    void supabase.rpc('log_audit', {
      p_action: action,
      p_entity_type: entityType,
      p_entity_id: entityId,
      p_metadata: { project_id: project.id, ...metadata },
    })
  }

  const submittedTasks = tasks.filter((t) => t.status === 'submitted')
  const approvedTasks = tasks.filter((t) => t.status === 'approved')

  // Annotator quality lookup for reviewer context on each card
  const statByAnnotator = new Map(teamStats.map((s) => [s.annotatorId, s]))
  function annotatorQuality(s: AnnotatorStat): { pct: number; basis: string } | null {
    if (s.goldAttempted > 0) {
      return { pct: Math.round((s.goldCorrect / s.goldAttempted) * 100), basis: `gold ${s.goldCorrect}/${s.goldAttempted}` }
    }
    if (s.submissions > 0) {
      return { pct: Math.round((s.approved / s.submissions) * 100), basis: `${s.approved}/${s.submissions} approved` }
    }
    return null
  }

  const visibleSubmitted = submittedTasks.filter((t) => {
    if (filterModality !== 'all' && detectMediaType(t, project.task_type) !== filterModality) return false
    if (filterFlags === 'flagged') {
      const s = sessionsByTask[t.id]
      if (!s?.flagged && !s?.timedOut) return false
    }
    if (filterFlags === 'gold' && !t.is_gold) return false
    return true
  })

  // One-task-at-a-time review: clamp index when the queue shrinks
  const safeIdx = Math.min(queueIdx, Math.max(0, visibleSubmitted.length - 1))

  async function handleDecision(
    taskId: string,
    annotation: Annotation,
    decision: 'approved' | 'rejected',
    editedResult?: Annotation['result']
  ) {
    setUpdatingId(taskId)

    const feedback = rejectNotes[taskId]?.trim() || ''
    let result = decision === 'rejected' && feedback
      ? { ...(annotation.result || {}), reviewer_notes: feedback }
      : annotation.result

    // Edit & Approve: store the reviewer's corrected result plus an audit
    // snapshot of the annotator's original submission.
    if (editedResult) {
      result = {
        ...editedResult,
        qa_edit: {
          original_result: annotation.result || {},
          edited_by: reviewerId,
          edited_at: new Date().toISOString(),
        },
      }
    }

    await supabase
      .from('annotations')
      .update({ reviewer_id: reviewerId, result })
      .eq('id', annotation.id)

    // If rejected, send back to pending so another annotator can redo it
    const nextTaskStatus = decision === 'approved' ? 'approved' : 'pending'
    await supabase
      .from('tasks')
      .update({ status: nextTaskStatus })
      .eq('id', taskId)

    audit(decision === 'approved' ? 'qa_approve' : 'qa_reject', 'task', taskId, {
      edited: Boolean(editedResult),
      has_feedback: Boolean(feedback),
    })

    setEditingId(null)
    setUpdatingId(null)
    router.refresh()
  }

  function startEditing(task: TaskWithAnnotations) {
    const res = task.annotations?.[task.annotations.length - 1]?.result || {}
    setEditDraft((prev) => ({
      ...prev,
      [task.id]: {
        labels: res.labels || [],
        winner: res.winner || '',
        score: res.quality_score ?? 3,
        notes: res.notes || '',
      },
    }))
    setEditingId(task.id)
  }

  function approveEdited(taskId: string, annotation: Annotation) {
    const d = editDraft[taskId]
    if (!d) return
    const base = { ...(annotation.result || {}) }
    delete base.reviewer_notes
    const edited: Annotation['result'] = {
      ...base,
      labels: d.labels,
      winner: d.winner || undefined,
      quality_score: d.score,
      notes: d.notes,
    }
    void handleDecision(taskId, annotation, 'approved', edited)
  }

  const slug = project.title.toLowerCase().replace(/\s+/g, '-')
  const labelOptions = project.label_options?.length ? project.label_options : ['object']
  const classId = (label?: string) => Math.max(0, labelOptions.indexOf(label || ''))

  function downloadBlob(content: string, filename: string, type = 'application/octet-stream') {
    const blob = new Blob([content], { type })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  // 1. CloudBit JSONL — full metadata + provenance (client, annotator,
  //    reviewer, verified active seconds) for billing/export auditing
  function exportJSONL() {
    const lines = approvedTasks.map((t) => {
      const ann = t.annotations?.[t.annotations.length - 1]
      const res = ann?.result || {}
      const session = sessionsByTask[t.id]
      return JSON.stringify({
        task_id: t.id,
        client_name: t.client_name || null,
        is_gold: Boolean(t.is_gold),
        input: t.payload,
        annotation: res,
        provenance: {
          annotator_id: ann?.annotator_id || null,
          reviewer_id: ann?.reviewer_id || null,
          active_seconds: session?.activeSeconds ?? res.time_spent_seconds ?? null,
          qa_edited: Boolean(res.qa_edit),
        },
      })
    })
    downloadBlob(lines.join('\n'), `${slug}-approved.jsonl`, 'application/jsonl')
    audit('export_jsonl', 'project', project.id, { rows: approvedTasks.length, format: 'jsonl' })
  }

  // 2. COCO JSON — standard detection/segmentation schema
  function exportCOCO() {
    const coco = {
      info: { description: `${project.title} — CloudBit Annot export`, version: '1.0' },
      images: [] as Record<string, unknown>[],
      annotations: [] as Record<string, unknown>[],
      categories: labelOptions.map((name, i) => ({ id: i + 1, name })),
    }
    let annId = 1

    approvedTasks.forEach((t, imgIdx) => {
      const res = t.annotations?.[t.annotations.length - 1]?.result
      const imgW = res?.image?.width || 1
      const imgH = res?.image?.height || 1
      const fileName = t.payload.file_name || `${t.id}.jpg`

      coco.images.push({
        id: imgIdx + 1,
        file_name: fileName,
        width: imgW,
        height: imgH,
      })

      getShapes(t).forEach((s) => {
        const catId = classId(s.label) + 1
        let bbox: [number, number, number, number] = [0, 0, 0, 0]
        let segmentation: number[][] | undefined
        let area = 0

        if (s.type === 'bbox' && s.bbox) {
          bbox = [s.bbox.x * imgW, s.bbox.y * imgH, s.bbox.w * imgW, s.bbox.h * imgH]
          area = bbox[2] * bbox[3]
        } else if (s.type === 'polygon' && s.points?.length) {
          const flat = s.points.flatMap((p) => [p.x * imgW, p.y * imgH])
          segmentation = [flat]
          const xs = s.points.map((p) => p.x * imgW)
          const ys = s.points.map((p) => p.y * imgH)
          const x0 = Math.min(...xs), y0 = Math.min(...ys)
          bbox = [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0]
          area = bbox[2] * bbox[3] / 2
        } else if (s.points?.length) {
          // keypoint / point → degenerate bbox at the point location
          const p = s.points[0]
          bbox = [p.x * imgW, p.y * imgH, 0, 0]
        } else {
          return
        }

        coco.annotations.push({
          id: annId++,
          image_id: imgIdx + 1,
          category_id: catId,
          bbox,
          area,
          iscrowd: s.occluded ? 1 : 0,
          ...(segmentation ? { segmentation } : {}),
          attributes: {
            shape_type: s.type || 'bbox',
            truncated: Boolean(s.truncated),
            note: s.note || null,
          },
        })
      })
    })

    downloadBlob(JSON.stringify(coco, null, 2), `${slug}-coco.json`, 'application/json')
    audit('export_coco', 'project', project.id, { images: coco.images.length, format: 'coco' })
  }

  // 3. YOLO TXT — one file per image: `class_id cx cy w h` (bbox),
  //    `class_id x1 y1 ...` polygon-seg, `class_id x y` points
  async function exportYOLO() {
    for (let i = 0; i < approvedTasks.length; i++) {
      const t = approvedTasks[i]
      const fileName = (t.payload.file_name || `${t.id}.jpg`).replace(/\.[^.]+$/, '')
      const lines = getShapes(t)
        .map((s) => {
          const cls = classId(s.label)
          if (s.type === 'bbox' && s.bbox) {
            const { x, y, w, h } = s.bbox
            return `${cls} ${(x + w / 2).toFixed(6)} ${(y + h / 2).toFixed(6)} ${w.toFixed(6)} ${h.toFixed(6)}`
          }
          if (s.type === 'polygon' && s.points?.length) {
            return `${cls} ${s.points.map((p) => `${p.x.toFixed(6)} ${p.y.toFixed(6)}`).join(' ')}`
          }
          if (s.points?.length) {
            const p = s.points[0]
            return `${cls} ${p.x.toFixed(6)} ${p.y.toFixed(6)}`
          }
          return null
        })
        .filter(Boolean)
        .join('\n')

      downloadBlob(lines, `${slug}-${fileName}.txt`, 'text/plain')
      await new Promise((r) => setTimeout(r, 300)) // avoid browser blocking multi-download
    }
    audit('export_yolo', 'project', project.id, { rows: approvedTasks.length, format: 'yolo' })
  }

  const SHAPE_COLORS = ['#818cf8', '#34d399', '#fbbf24', '#f87171', '#22d3ee', '#a78bfa', '#fb923c', '#f472b6', '#94a3b8']
  const shapeColor = (label?: string) => SHAPE_COLORS[Math.max(0, labelOptions.indexOf(label || '')) % SHAPE_COLORS.length]

  // Media preview with normalized shape overlays (0..1 coords → %)
  function MediaPreview({ task }: { task: TaskWithAnnotations }) {
    const type = detectMediaType(task, project.task_type)
    const url = task.payload.media_url
    if (!url) return null

    if (type === 'image') {
      const shapes = getShapes(task)
      return (
        <div className="relative rounded-xl overflow-hidden border border-white/10 bg-black max-h-[420px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={task.payload.file_name || 'task media'} className="w-full h-auto max-h-[420px] object-contain" />
          <div className="absolute inset-0 pointer-events-none">
            <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
              {shapes.map((s, i) => {
                const color = shapeColor(s.label)
                if (s.type === 'polygon' && s.points?.length) {
                  return (
                    <polygon
                      key={s.id || i}
                      points={s.points.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                      fill={color} fillOpacity="0.15" stroke={color} strokeWidth="0.4"
                      vectorEffect="non-scaling-stroke"
                    />
                  )
                }
                if (s.points?.length) {
                  return s.points.map((p, j) => (
                    <circle key={`${i}-${j}`} cx={p.x * 100} cy={p.y * 100} r="1.2" fill={color} />
                  ))
                }
                return null
              })}
            </svg>
            {shapes.filter((s) => s.type === 'bbox' && s.bbox).map((s, i) => (
              <div
                key={s.id || `bb-${i}`}
                className="absolute border-2"
                style={{
                  left: `${s.bbox!.x * 100}%`,
                  top: `${s.bbox!.y * 100}%`,
                  width: `${s.bbox!.w * 100}%`,
                  height: `${s.bbox!.h * 100}%`,
                  borderColor: shapeColor(s.label),
                }}
              >
                <span
                  className="absolute -top-5 left-0 text-[10px] font-bold px-1 rounded"
                  style={{ backgroundColor: shapeColor(s.label), color: '#000' }}
                >
                  {s.label || 'object'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )
    }

    if (type === 'video') {
      return (
        <div className="space-y-1.5">
          {task.payload.file_name && (
            <p className="text-xs text-slate-400 flex items-center gap-1.5">
              <Video className="w-3.5 h-3.5 text-cyan-400" /> {task.payload.file_name}
            </p>
          )}
          <video src={url} controls className="w-full max-h-[380px] rounded-xl bg-black border border-white/10" />
        </div>
      )
    }

    if (type === 'audio') {
      return (
        <div className="p-5 text-center space-y-3 rounded-xl bg-black/30 border border-white/10">
          <Music className="w-8 h-8 text-amber-400 mx-auto" />
          <p className="text-sm text-slate-300 font-medium">{task.payload.file_name || 'Audio clip'}</p>
          <audio src={url} controls className="w-full" />
        </div>
      )
    }
    return null
  }

  return (
    <div className="text-slate-100">
      {/* Compact header + export actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3 min-w-0">
          <Link href="/dashboard" className="text-slate-400 hover:text-white flex items-center gap-1.5 text-sm shrink-0">
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Dashboard</span>
          </Link>
          <span className="text-slate-700 hidden sm:inline">|</span>
          <h1 className="font-bold text-base truncate">QA Review: {project.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={exportJSONL}
            disabled={approvedTasks.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 bg-white/5 hover:bg-white/10 border border-white/10 disabled:opacity-40 rounded-lg text-xs font-medium transition"
          >
            <FileJson className="w-4 h-4" /> JSONL
          </button>
          <button
            onClick={exportCOCO}
            disabled={approvedTasks.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 bg-white/5 hover:bg-white/10 border border-white/10 disabled:opacity-40 rounded-lg text-xs font-medium transition"
          >
            <Box className="w-4 h-4" /> COCO JSON
          </button>
          <button
            onClick={exportYOLO}
            disabled={approvedTasks.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 disabled:opacity-40 rounded-lg text-xs font-semibold transition shadow-lg shadow-indigo-600/20"
          >
            <FolderDown className="w-4 h-4" />
            YOLO TXT ({approvedTasks.length})
          </button>
        </div>
      </div>

      <div className="max-w-6xl mx-auto space-y-6">
        <AnnotatorStatsBar stats={teamStats} />

        <div className="flex flex-wrap gap-3 text-xs">
          <span className="px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
            Pending QA: <strong>{submittedTasks.length}</strong>
          </span>
          <span className="px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            Approved: <strong>{approvedTasks.length}</strong>
          </span>
        </div>

        {/* Queue filters */}
        {submittedTasks.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold">Filters:</span>
            {(['all', 'image', 'video', 'audio', 'text'] as const).map((m) => (
              <button
                key={m}
                onClick={() => { setFilterModality(m); setQueueIdx(0) }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition capitalize ${
                  filterModality === m
                    ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-200'
                    : 'bg-white/5 border-white/10 text-slate-400 hover:border-white/20'
                }`}
              >
                {m}
              </button>
            ))}
            <span className="w-px h-4 bg-white/10 mx-1" />
            {([
              { k: 'all', label: 'All' },
              { k: 'flagged', label: 'Flagged' },
              { k: 'gold', label: 'Gold' },
            ] as const).map((f) => (
              <button
                key={f.k}
                onClick={() => { setFilterFlags(f.k); setQueueIdx(0) }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                  filterFlags === f.k
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                    : 'bg-white/5 border-white/10 text-slate-400 hover:border-white/20'
                }`}
              >
                {f.label}
              </button>
            ))}
            <span className="text-[11px] text-slate-500 ml-auto">
              Showing {visibleSubmitted.length} of {submittedTasks.length}
            </span>
          </div>
        )}

        {visibleSubmitted.length === 0 ? (
          <div className="bg-slate-900 border border-white/10 rounded-2xl p-12 text-center text-slate-400 text-sm">
            {submittedTasks.length === 0
              ? 'No tasks waiting in the QA queue right now.'
              : 'No tasks match the current filters.'}
          </div>
        ) : (
          <div className="space-y-4">
            {/* One-at-a-time reviewer navigation */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setQueueIdx((i) => Math.max(0, i - 1))}
                  disabled={safeIdx === 0}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 disabled:opacity-40 transition"
                >
                  ← Prev
                </button>
                <span className="text-xs font-mono text-slate-400 px-2">
                  Task {safeIdx + 1} of {visibleSubmitted.length}
                </span>
                <button
                  onClick={() => setQueueIdx((i) => Math.min(visibleSubmitted.length - 1, i + 1))}
                  disabled={safeIdx >= visibleSubmitted.length - 1}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 disabled:opacity-40 transition"
                >
                  Next →
                </button>
              </div>
              <div className="flex items-center gap-2 flex-1 sm:max-w-xs">
                <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-all duration-300"
                    style={{ width: `${visibleSubmitted.length ? ((safeIdx + 1) / visibleSubmitted.length) * 100 : 0}%` }}
                  />
                </div>
                <span className="text-[10px] text-slate-500 font-mono whitespace-nowrap">
                  {approvedTasks.length} approved
                </span>
              </div>
            </div>

            {visibleSubmitted.slice(safeIdx, safeIdx + 1).map((task) => {
              const latestAnnotation = task.annotations?.[task.annotations.length - 1]
              const res = latestAnnotation?.result
              const mediaType = detectMediaType(task, project.task_type)
              const shapes = getShapes(task)
              const session = sessionsByTask[task.id]
              const annStat = latestAnnotation?.annotator_id
                ? statByAnnotator.get(latestAnnotation.annotator_id)
                : undefined
              const annQuality = annStat ? annotatorQuality(annStat) : null
              const isPairwise = project.task_type === 'llm_pairwise'
              const goldPass = task.is_gold && task.gold_answer ? goldMatches(res, task.gold_answer) : null
              const draft = editDraft[task.id]

              return (
                <div key={task.id} className="bg-slate-900 border border-white/10 rounded-2xl p-5 lg:p-6 space-y-4">
                  {/* Integrity + quality badges */}
                  <div className="flex flex-wrap items-center gap-2">
                    {task.is_gold && (
                      <span className={`px-2 py-1 rounded-full text-[10px] font-bold border flex items-center gap-1 ${goldPass ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-red-500/10 border-red-500/30 text-red-300'}`}>
                        <Crown className="w-3 h-3" />
                        GOLD {goldPass ? 'PASS' : 'FAIL'}
                      </span>
                    )}
                    {session?.flagged && (
                      <span className="px-2 py-1 rounded-full text-[10px] font-bold border bg-red-500/10 border-red-500/30 text-red-300 flex items-center gap-1">
                        <Flag className="w-3 h-3" /> SCRIPT FLAG{session.flagReason ? `: ${session.flagReason.slice(0, 40)}` : ''}
                      </span>
                    )}
                    {session?.timedOut && !session.flagged && (
                      <span className="px-2 py-1 rounded-full text-[10px] font-bold border bg-amber-500/10 border-amber-500/30 text-amber-300 flex items-center gap-1">
                        <Flag className="w-3 h-3" /> INACTIVITY KICK
                      </span>
                    )}
                    {(task.annotations?.length || 0) > 1 && (
                      <span className="px-2 py-1 rounded-full text-[10px] font-semibold border bg-cyan-500/10 border-cyan-500/30 text-cyan-300">
                        IAA: {task.annotations!.length} submissions
                      </span>
                    )}
                    {session && session.activeSeconds > 0 && (
                      <span className="px-2 py-1 rounded-full text-[10px] font-semibold border bg-white/5 border-white/10 text-slate-400 font-mono">
                        {Math.floor(session.activeSeconds / 60)}m {session.activeSeconds % 60}s active
                      </span>
                    )}
                  </div>
                  {/* Media / prompt */}
                  {task.payload.media_url ? (
                    <MediaPreview task={task} />
                  ) : (
                    <div>
                      <span className="text-xs uppercase text-slate-400 font-semibold flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-indigo-400" /> Prompt
                      </span>
                      <p className="text-sm text-white mt-1">{task.payload.prompt || task.payload.text}</p>
                    </div>
                  )}

                  {/* Pairwise responses */}
                  {(task.payload.response_a || task.payload.response_b) && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="bg-black/30 p-3 rounded-xl border border-white/10">
                        <strong className="text-indigo-400 block mb-1">Response A</strong>
                        <p className="text-slate-300 whitespace-pre-wrap">{task.payload.response_a}</p>
                      </div>
                      <div className="bg-black/30 p-3 rounded-xl border border-white/10">
                        <strong className="text-emerald-400 block mb-1">Response B</strong>
                        <p className="text-slate-300 whitespace-pre-wrap">{task.payload.response_b}</p>
                      </div>
                    </div>
                  )}

                  {/* Annotation summary */}
                  <div className="bg-white/[0.03] border border-white/10 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                      {res?.winner && (
                        <span>
                          <span className="text-slate-400">Pick: </span>
                          <strong className="text-indigo-300 uppercase">{res.winner}</strong>
                        </span>
                      )}
                      <span>
                        <span className="text-slate-400">Score: </span>
                        <strong className="text-cyan-300">{res?.quality_score}/5</strong>
                      </span>
                      <span>
                        <span className="text-slate-400">Time: </span>
                        <strong className="font-mono text-slate-300">{res?.time_spent_seconds}s</strong>
                      </span>
                      {mediaType !== 'text' && shapes.length > 0 && (
                        <span className="flex items-center gap-1 text-slate-400">
                          <Tag className="w-3 h-3" /> {shapes.length} shape{shapes.length > 1 ? 's' : ''}
                        </span>
                      )}
                      {annStat && annQuality && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            annQuality.pct >= 80
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                              : annQuality.pct >= 50
                              ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                              : 'bg-red-500/10 border-red-500/30 text-red-300'
                          }`}
                          title={`${annStat.name} — ${annQuality.basis}`}
                        >
                          {annStat.name}: {annQuality.pct}% quality
                        </span>
                      )}
                    </div>

                    {(res?.labels?.length || 0) > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {res!.labels!.map((l) => (
                          <span key={l} className="px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[10px] font-semibold">
                            {l}
                          </span>
                        ))}
                      </div>
                    )}

                    {res?.notes && (
                      <p className="text-xs text-slate-400 italic">&ldquo;{res.notes}&rdquo;</p>
                    )}

                    {res?.reviewer_notes && (
                      <div className="text-xs bg-red-500/10 border border-red-500/30 rounded-lg p-2.5 text-red-300">
                        <strong>Previous feedback: </strong>{res.reviewer_notes}
                      </div>
                    )}
                  </div>

                  {/* Reject feedback + actions */}
                  {latestAnnotation && (
                    <div className="space-y-3">
                      <textarea
                        rows={2}
                        value={rejectNotes[task.id] || ''}
                        onChange={(e) => setRejectNotes((prev) => ({ ...prev, [task.id]: e.target.value }))}
                        placeholder="Reviewer feedback for annotator (sent back if rejected)..."
                        className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition placeholder:text-slate-600"
                      />
                      {/* Edit & Approve panel */}
                      {editingId === task.id && draft && latestAnnotation && (
                        <div className="bg-indigo-500/[0.06] border border-indigo-500/25 rounded-xl p-4 space-y-3">
                          <p className="text-xs font-semibold text-indigo-300 flex items-center gap-1.5">
                            <Pencil className="w-3.5 h-3.5" /> QA Override — fix mistakes before approving
                          </p>

                          {!isPairwise && (
                            <div>
                              <p className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold mb-1.5">Labels</p>
                              <div className="flex flex-wrap gap-1.5">
                                {labelOptions.map((l) => {
                                  const active = draft.labels.includes(l)
                                  return (
                                    <button
                                      key={l}
                                      type="button"
                                      onClick={() =>
                                        setEditDraft((prev) => ({
                                          ...prev,
                                          [task.id]: {
                                            ...prev[task.id],
                                            labels: active
                                              ? prev[task.id].labels.filter((x) => x !== l)
                                              : [...prev[task.id].labels, l],
                                          },
                                        }))
                                      }
                                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                                        active
                                          ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-200'
                                          : 'bg-white/5 border-white/10 text-slate-400 hover:border-white/20'
                                      }`}
                                    >
                                      {l}
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          )}

                          {isPairwise && (
                            <div>
                              <p className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold mb-1.5">Winner</p>
                              <div className="flex gap-1.5">
                                {['A', 'B', 'tie'].map((w) => (
                                  <button
                                    key={w}
                                    type="button"
                                    onClick={() =>
                                      setEditDraft((prev) => ({ ...prev, [task.id]: { ...prev[task.id], winner: w } }))
                                    }
                                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                                      draft.winner === w
                                        ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-200'
                                        : 'bg-white/5 border-white/10 text-slate-400 hover:border-white/20'
                                    }`}
                                  >
                                    {w === 'tie' ? 'Tie' : `Response ${w}`}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <p className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold mb-1.5">Quality Score</p>
                              <select
                                value={draft.score}
                                onChange={(e) =>
                                  setEditDraft((prev) => ({ ...prev, [task.id]: { ...prev[task.id], score: Number(e.target.value) } }))
                                }
                                className="w-full px-2.5 py-1.5 bg-black/40 border border-white/10 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500/50"
                              >
                                {[1, 2, 3, 4, 5].map((n) => (
                                  <option key={n} value={n}>{n}/5</option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <p className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold mb-1.5">Notes</p>
                              <input
                                type="text"
                                value={draft.notes}
                                onChange={(e) =>
                                  setEditDraft((prev) => ({ ...prev, [task.id]: { ...prev[task.id], notes: e.target.value } }))
                                }
                                className="w-full px-2.5 py-1.5 bg-black/40 border border-white/10 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500/50"
                                placeholder="Annotator notes..."
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2">
                        {latestAnnotation && editingId !== task.id && (
                          <button
                            onClick={() => startEditing(task)}
                            disabled={updatingId === task.id}
                            className="flex items-center gap-1.5 px-3 py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 rounded-lg text-xs font-semibold transition disabled:opacity-50"
                          >
                            <Pencil className="w-3.5 h-3.5" /> Edit
                          </button>
                        )}
                        <button
                          onClick={() => handleDecision(task.id, latestAnnotation, 'rejected')}
                          disabled={updatingId === task.id}
                          className="flex items-center gap-1.5 px-4 py-2.5 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 rounded-lg text-xs font-semibold transition disabled:opacity-50"
                        >
                          <X className="w-4 h-4" /> Reject
                        </button>
                        {editingId === task.id && draft && latestAnnotation ? (
                          <button
                            onClick={() => approveEdited(task.id, latestAnnotation)}
                            disabled={updatingId === task.id}
                            className="flex items-center gap-1.5 px-5 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 text-white rounded-lg text-xs font-semibold transition shadow-lg shadow-indigo-600/20 disabled:opacity-50"
                          >
                            <Check className="w-4 h-4" /> Approve Edited
                          </button>
                        ) : (
                          <button
                            onClick={() => handleDecision(task.id, latestAnnotation, 'approved')}
                            disabled={updatingId === task.id}
                            className="flex items-center gap-1.5 px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white rounded-lg text-xs font-semibold transition shadow-lg shadow-emerald-600/20 disabled:opacity-50"
                          >
                            <Check className="w-4 h-4" /> Approve
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}