'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Check, X, FileJson, Box, FolderDown, Video, Music, FileText, Tag } from 'lucide-react'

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
  }
}

interface TaskWithAnnotations {
  id: string
  status: string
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

function detectMediaType(task: TaskWithAnnotations): 'image' | 'video' | 'audio' | 'text' {
  const url = task.payload.media_url || ''
  const mime = task.payload.mime_type || ''
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(url)) return 'video'
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac)$/i.test(url)) return 'audio'
  if (mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(url)) return 'image'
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

export default function QAQueueWorkspace({
  project,
  tasks,
  reviewerId,
}: {
  project: { id: string; title: string; task_type?: string; label_options?: string[] }
  tasks: TaskWithAnnotations[]
  reviewerId: string
}) {
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [rejectNotes, setRejectNotes] = useState<Record<string, string>>({})
  const supabase = createClient()
  const router = useRouter()

  const submittedTasks = tasks.filter((t) => t.status === 'submitted')
  const approvedTasks = tasks.filter((t) => t.status === 'approved')

  async function handleDecision(taskId: string, annotation: Annotation, decision: 'approved' | 'rejected') {
    setUpdatingId(taskId)

    const feedback = rejectNotes[taskId]?.trim() || ''
    const result = decision === 'rejected' && feedback
      ? { ...(annotation.result || {}), reviewer_notes: feedback }
      : annotation.result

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

    setUpdatingId(null)
    router.refresh()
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

  // 1. CloudBit JSONL — full metadata, attributes, normalized shapes
  function exportJSONL() {
    const lines = approvedTasks.map((t) =>
      JSON.stringify({
        task_id: t.id,
        input: t.payload,
        annotation: t.annotations?.[0]?.result || {},
      })
    )
    downloadBlob(lines.join('\n'), `${slug}-approved.jsonl`, 'application/jsonl')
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
  }

  const SHAPE_COLORS = ['#818cf8', '#34d399', '#fbbf24', '#f87171', '#22d3ee', '#a78bfa', '#fb923c', '#f472b6', '#94a3b8']
  const shapeColor = (label?: string) => SHAPE_COLORS[Math.max(0, labelOptions.indexOf(label || '')) % SHAPE_COLORS.length]

  // Media preview with normalized shape overlays (0..1 coords → %)
  function MediaPreview({ task }: { task: TaskWithAnnotations }) {
    const type = detectMediaType(task)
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

        {submittedTasks.length === 0 ? (
          <div className="bg-slate-900 border border-white/10 rounded-2xl p-12 text-center text-slate-400 text-sm">
            No tasks waiting in the QA queue right now.
          </div>
        ) : (
          <div className="space-y-5">
            {submittedTasks.map((task) => {
              const latestAnnotation = task.annotations?.[task.annotations.length - 1]
              const res = latestAnnotation?.result
              const mediaType = detectMediaType(task)
              const shapes = getShapes(task)

              return (
                <div key={task.id} className="bg-slate-900 border border-white/10 rounded-2xl p-5 lg:p-6 space-y-4">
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
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => handleDecision(task.id, latestAnnotation, 'rejected')}
                          disabled={updatingId === task.id}
                          className="flex items-center gap-1.5 px-4 py-2.5 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 rounded-lg text-xs font-semibold transition disabled:opacity-50"
                        >
                          <X className="w-4 h-4" /> Reject
                        </button>
                        <button
                          onClick={() => handleDecision(task.id, latestAnnotation, 'approved')}
                          disabled={updatingId === task.id}
                          className="flex items-center gap-1.5 px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white rounded-lg text-xs font-semibold transition shadow-lg shadow-emerald-600/20 disabled:opacity-50"
                        >
                          <Check className="w-4 h-4" /> Approve
                        </button>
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