'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { ingestTaskPayloads, insertTasks } from '@/lib/dataset'
import { useRouter } from 'next/navigation'
import { Plus, Upload, X, FileImage, Film, FileText } from 'lucide-react'

type TaskType = 'image_labeling' | 'video_labeling' | 'audio_labeling' | 'llm_pairwise' | 'text_classification'

export default function CreateProjectModal({ orgId, userId }: { orgId?: string; userId: string }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [taskType, setTaskType] = useState<TaskType>('image_labeling')
  const [instructions, setInstructions] = useState('Inspect the media carefully and apply the correct labels.')
  const [labelsInput, setLabelsInput] = useState('Approved, Needs Fix, Blurry / Invalid')
  const [files, setFiles] = useState<FileList | null>(null)
  const [rawInput, setRawInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const supabase = createClient()
  const router = useRouter()

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)

    try {
      // 1. Ensure orgId exists
      let activeOrgId = orgId
      if (!activeOrgId) {
        const { data: existingProfile } = await supabase
          .from('profiles')
          .select('org_id')
          .eq('id', userId)
          .single()

        if (existingProfile?.org_id) {
          activeOrgId = existingProfile.org_id
        } else {
          const { data: newOrg, error: orgErr } = await supabase
            .from('organizations')
            .insert({ name: 'CloudBit Workspace' })
            .select()
            .single()
          if (orgErr) throw new Error(`Org creation failed: ${orgErr.message}`)
          activeOrgId = newOrg.id

          const { error: profErr } = await supabase
            .from('profiles')
            .upsert({ id: userId, org_id: activeOrgId, role: 'admin' })
          if (profErr) throw new Error(`Profile creation failed: ${profErr.message}`)
        }
      }

      const labelOptions = labelsInput
        .split(',')
        .map((l) => l.trim())
        .filter(Boolean)

      // 2. Create Project
      const { data: project, error: projectError } = await supabase
        .from('projects')
        .insert({
          org_id: activeOrgId,
          title,
          task_type: taskType,
          instructions,
          label_options: labelOptions,
        })
        .select()
        .single()

      if (projectError) throw new Error(`Project creation failed: ${projectError.message}`)

      // 3. Ingest files/URLs/prompts into task payloads, then insert tasks
      const taskPayloads = await ingestTaskPayloads(supabase, {
        projectId: project.id,
        files,
        rawInput,
      })
      await insertTasks(supabase, project.id, taskPayloads)

      setOpen(false)
      setTitle('')
      setFiles(null)
      setRawInput('')
      router.refresh()
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
          ? String((err as { message: unknown }).message)
          : JSON.stringify(err)
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-semibold shadow-lg shadow-indigo-950/50 transition cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        New Project
      </button>

      {open && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-800 rounded-xl w-full max-w-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5 pb-3 border-b border-slate-800">
              <h2 className="text-lg font-bold">Create New Project & Upload Dataset</h2>
              <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded bg-red-950/60 border border-red-800 text-red-300 text-sm break-words">
                {error}
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">Project Name *</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Street Object Detection Batch 1"
                    className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">Dataset / Labeling Type *</label>
                  <select
                    value={taskType}
                    onChange={(e) => setTaskType(e.target.value as TaskType)}
                    className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm"
                  >
                    <option value="image_labeling">Image Labeling & Bounding Box</option>
                    <option value="video_labeling">Video Classification & Tagging</option>
                    <option value="audio_labeling">Audio Evaluation & Tagging</option>
                    <option value="text_classification">Text Classification</option>
                    <option value="llm_pairwise">LLM Pairwise (Response A vs B)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Label Options (comma separated) *
                </label>
                <input
                  type="text"
                  required
                  value={labelsInput}
                  onChange={(e) => setLabelsInput(e.target.value)}
                  placeholder="e.g., Car, Pedestrian, Traffic Light, Other"
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Annotator Guidelines</label>
                <textarea
                  rows={2}
                  required
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm"
                />
              </div>

              {/* Direct Media Upload Box */}
              <div className="border-2 border-dashed border-slate-700 hover:border-indigo-500 rounded-xl p-5 text-center bg-slate-950/50 transition">
                <div className="flex justify-center gap-3 text-indigo-400 mb-2">
                  <FileImage className="w-5 h-5" />
                  <Film className="w-5 h-5" />
                  <FileText className="w-5 h-5" />
                </div>
                <label className="cursor-pointer block">
                  <span className="text-sm font-medium text-indigo-400 hover:underline">
                    Click to select Images, Videos, or Audio files
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,video/*,audio/*"
                    onChange={(e) => setFiles(e.target.files)}
                    className="hidden"
                  />
                </label>
                <p className="text-xs text-slate-400 mt-1">
                  {files && files.length > 0
                    ? `${files.length} file(s) selected ready to upload`
                    : 'Supports JPG, PNG, MP4, WebM, MP3, WAV (select multiple files at once)'}
                </p>
              </div>

              {/* Optional Text / JSON / URLs Input */}
              <div>
                <label className="text-xs font-medium text-slate-400 flex items-center gap-1 mb-1">
                  <Upload className="w-3.5 h-3.5" /> Or Paste Text Prompts / Media URLs (one per line) / JSON Array
                </label>
                <textarea
                  rows={4}
                  value={rawInput}
                  onChange={(e) => setRawInput(e.target.value)}
                  placeholder={`Paste image/video URLs one per line, text prompts, or JSON:\n[{"prompt": "Hello", "response_a": "Hi", "response_b": "Hey"}]`}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs font-mono text-slate-200"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="px-4 py-2 text-sm bg-slate-800 hover:bg-slate-700 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-5 py-2 text-sm bg-indigo-600 hover:bg-indigo-500 rounded-lg font-semibold disabled:opacity-50"
                >
                  {loading ? 'Uploading Dataset...' : 'Create Project & Upload'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  )
}