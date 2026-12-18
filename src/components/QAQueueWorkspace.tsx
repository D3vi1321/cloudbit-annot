'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Check, X, FileJson, Box, FolderDown } from 'lucide-react'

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
  }
  annotations: Annotation[]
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
  const supabase = createClient()
  const router = useRouter()

  const submittedTasks = tasks.filter((t) => t.status === 'submitted')
  const approvedTasks = tasks.filter((t) => t.status === 'approved')

  async function handleDecision(taskId: string, annotationId: string, decision: 'approved' | 'rejected') {
    setUpdatingId(taskId)

    await supabase
      .from('annotations')
      .update({ reviewer_id: reviewerId })
      .eq('id', annotationId)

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

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link href="/dashboard" className="text-slate-400 hover:text-white flex items-center gap-1 text-sm">
            <ArrowLeft className="w-4 h-4" /> Dashboard
          </Link>
          <span className="text-slate-700">|</span>
          <h1 className="font-bold text-base">CloudBit Annot — QA Review: {project.title}</h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={exportJSONL}
            disabled={approvedTasks.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-40 rounded-lg text-xs font-medium transition"
          >
            <FileJson className="w-4 h-4" />
            JSONL
          </button>
          <button
            onClick={exportCOCO}
            disabled={approvedTasks.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-40 rounded-lg text-xs font-medium transition"
          >
            <Box className="w-4 h-4" />
            COCO JSON
          </button>
          <button
            onClick={exportYOLO}
            disabled={approvedTasks.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 rounded-lg text-xs font-semibold transition"
          >
            <FolderDown className="w-4 h-4" />
            YOLO TXT ({approvedTasks.length})
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-6 space-y-6">
        <div className="flex gap-4 text-xs">
          <span className="px-3 py-1.5 rounded-lg bg-amber-950/50 border border-amber-800 text-amber-300">
            Pending QA Review: <strong>{submittedTasks.length}</strong>
          </span>
          <span className="px-3 py-1.5 rounded-lg bg-emerald-950/50 border border-emerald-800 text-emerald-300">
            Approved & Ready: <strong>{approvedTasks.length}</strong>
          </span>
        </div>

        {submittedTasks.length === 0 ? (
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-12 text-center text-slate-400 text-sm">
            No tasks waiting in the QA queue right now.
          </div>
        ) : (
          <div className="space-y-4">
            {submittedTasks.map((task) => {
              const latestAnnotation = task.annotations?.[task.annotations.length - 1]
              const res = latestAnnotation?.result

              return (
                <div key={task.id} className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
                  <div>
                    <span className="text-xs uppercase text-slate-400 font-semibold">Prompt</span>
                    <p className="text-sm text-white mt-1">{task.payload.prompt || task.payload.text}</p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="bg-slate-950 p-3 rounded-lg border border-slate-800">
                      <strong className="text-indigo-400 block mb-1">Response A</strong>
                      <p className="text-slate-300">{task.payload.response_a}</p>
                    </div>
                    <div className="bg-slate-950 p-3 rounded-lg border border-slate-800">
                      <strong className="text-emerald-400 block mb-1">Response B</strong>
                      <p className="text-slate-300">{task.payload.response_b}</p>
                    </div>
                  </div>

                  <div className="bg-slate-800/60 border border-slate-700 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1 text-xs">
                      <div>
                        <span className="text-slate-400">Annotator Pick: </span>
                        <strong className="text-indigo-300 uppercase">{res?.winner}</strong>
                        <span className="mx-2 text-slate-600">|</span>
                        <span className="text-slate-400">Score: </span>
                        <strong>{res?.quality_score}/5</strong>
                        <span className="mx-2 text-slate-600">|</span>
                        <span className="text-slate-400">Time: </span>
                        <strong>{res?.time_spent_seconds}s</strong>
                      </div>
                      <p className="text-slate-300 italic">&ldquo;{res?.notes}&rdquo;</p>
                    </div>

                    {latestAnnotation && (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleDecision(task.id, latestAnnotation.id, 'rejected')}
                          disabled={updatingId === task.id}
                          className="flex items-center gap-1 px-3 py-2 bg-red-950 hover:bg-red-900 border border-red-800 text-red-200 rounded-lg text-xs font-medium"
                        >
                          <X className="w-4 h-4" /> Reject
                        </button>
                        <button
                          onClick={() => handleDecision(task.id, latestAnnotation.id, 'approved')}
                          disabled={updatingId === task.id}
                          className="flex items-center gap-1 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold"
                        >
                          <Check className="w-4 h-4" /> Approve
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}