'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { createClient } from '@/lib/supabase/client'
import { ingestTaskPayloads, insertTasks } from '@/lib/dataset'
import { useRouter } from 'next/navigation'
import { Upload, X, FileImage, Film, FileText, Plus } from 'lucide-react'

export default function UploadTasksModal({ projectId, projectTitle }: { projectId: string; projectTitle: string }) {
  const [open, setOpen] = useState(false)
  const [files, setFiles] = useState<FileList | null>(null)
  const [rawInput, setRawInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [clientName, setClientName] = useState('')

  const supabase = createClient()
  const router = useRouter()

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setSuccess(null)
    setLoading(true)

    try {
      const taskPayloads = await ingestTaskPayloads(supabase, { projectId, files, rawInput })
      await insertTasks(supabase, projectId, taskPayloads, clientName.trim() || null)

      await supabase.rpc('log_audit', {
        p_action: 'tasks.appended',
        p_entity_type: 'project',
        p_entity_id: projectId,
        p_metadata: { count: taskPayloads.length, client_name: clientName.trim() || null },
      })

      setSuccess(`${taskPayloads.length} new task(s) added to "${projectTitle}".`)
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
        onClick={() => {
          setOpen(true)
          setError(null)
          setSuccess(null)
        }}
        className="px-3 py-1.5 text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          <Plus className="w-3.5 h-3.5" />
          Upload More Tasks
        </span>
      </button>

      {open && createPortal(
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-white/10 rounded-2xl w-full max-w-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5 pb-3 border-b border-white/10">
              <div>
                <h2 className="text-lg font-bold">Upload More Tasks</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Adding tasks to <span className="text-indigo-300">{projectTitle}</span>
                </p>
              </div>
              <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded bg-red-500/10 border border-red-500/30 text-red-300 text-sm break-words">
                {error}
              </div>
            )}
            {success && (
              <div className="mb-4 p-3 rounded bg-emerald-950/60 border border-emerald-800 text-emerald-300 text-sm">
                {success}
              </div>
            )}

            <form onSubmit={handleUpload} className="space-y-4">
              {/* Optional client provenance */}
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Client Name <span className="text-slate-600">(optional — stamped on these tasks for billing/audit)</span>
                </label>
                <input
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="e.g., Acme Corp"
                  className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 transition placeholder:text-slate-600"
                />
              </div>

              {/* Direct Media Upload Box */}
              <div className="border-2 border-dashed border-white/20 hover:border-indigo-500/60 rounded-xl p-5 text-center bg-black/30 transition">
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
                  rows={5}
                  value={rawInput}
                  onChange={(e) => setRawInput(e.target.value)}
                  placeholder={`Paste image/video URLs one per line, text prompts, or JSON:\n[{"prompt": "Hello", "response_a": "Hi", "response_b": "Hey"}]`}
                  className="w-full px-3 py-2 bg-black/30 border border-white/10 rounded-lg text-xs font-mono text-slate-200 focus:outline-none focus:border-indigo-500/60 transition"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="px-4 py-2 text-sm bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition"
                >
                  {success ? 'Done' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-5 py-2 text-sm bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 rounded-lg font-semibold disabled:opacity-50 shadow-lg shadow-indigo-600/20 transition"
                >
                  {loading ? 'Uploading Tasks...' : 'Add Tasks to Project'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
