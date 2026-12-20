'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { ingestTaskPayloads, insertTasks } from '@/lib/dataset'
import { useRouter } from 'next/navigation'
import { Plus, Upload, X, FileImage, Film, FileText, Sparkles, Database, Building2 } from 'lucide-react'

type TaskType = 'image_labeling' | 'video_labeling' | 'audio_labeling' | 'llm_pairwise' | 'text_classification'
type SourceTab = 'upload' | 'client' | 'connector' | 'sample'

const SOURCE_TABS: { id: SourceTab; label: string; icon: typeof Upload; desc: string }[] = [
  { id: 'upload', label: 'Direct Upload', icon: Upload, desc: 'Files or pasted URLs/JSON' },
  { id: 'client', label: 'Client-Provided', icon: Building2, desc: 'NDA data via signed URL / webhook' },
  { id: 'connector', label: 'DB / Cloud Connector', icon: Database, desc: 'REST, Postgres, Mongo, S3' },
  { id: 'sample', label: 'Sample Data', icon: Sparkles, desc: 'One-click test batches' },
]

const SAMPLES: Record<TaskType, { title: string; labels: string; instructions: string; raw: string }> = {
  image_labeling: {
    title: 'Sample Image Labeling',
    labels: 'Approved, Needs Fix, Blurry / Invalid',
    instructions: 'Draw bounding boxes around every visible object, then tag the image quality.',
    raw: [
      'https://picsum.photos/seed/cb1/640/480',
      'https://picsum.photos/seed/cb2/640/480',
      'https://picsum.photos/seed/cb3/640/480',
      'https://picsum.photos/seed/cb4/640/480',
      'https://picsum.photos/seed/cb5/640/480',
    ].join('\n'),
  },
  video_labeling: {
    title: 'Sample Video Tagging',
    labels: 'Approved, Needs Fix, Invalid',
    instructions: 'Watch the clip and apply the correct tags for content and quality.',
    raw: [
      'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
      'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4',
      'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
      'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
    ].join('\n'),
  },
  audio_labeling: {
    title: 'Sample Audio Evaluation',
    labels: 'Clear, Noisy, Music, Speech',
    instructions: 'Listen to each clip and tag audio quality and content type.',
    raw: [
      'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3',
      'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3',
      'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3',
    ].join('\n'),
  },
  text_classification: {
    title: 'Sample Text Classification',
    labels: 'Positive, Negative, Neutral',
    instructions: 'Classify the sentiment of each text snippet.',
    raw: [
      'The product arrived on time and works perfectly!',
      'Worst purchase ever, it broke after one day.',
      'It is okay, nothing special but does the job.',
      'Absolutely loved it, exceeded all expectations.',
      'Meh, average quality for the price.',
    ].join('\n'),
  },
  llm_pairwise: {
    title: 'Sample LLM Pairwise',
    labels: 'Response A, Tie, Response B',
    instructions: 'Compare the two responses and pick the better one.',
    raw: JSON.stringify(
      [
        {
          prompt: 'Explain what a neural network is in one sentence.',
          response_a: 'A neural network is a machine learning model inspired by the human brain that learns patterns from data.',
          response_b: 'It is a computer thing that does AI stuff.',
        },
        {
          prompt: 'Write a haiku about rain.',
          response_a: 'Soft rain on rooftops\nWhispers through the evening air\nCity sleeps in blue',
          response_b: 'Rain rain rain go away, come again some other day.',
        },
      ],
      null,
      2
    ),
  },
}

export default function CreateProjectModal({ orgId, userId }: { orgId?: string; userId: string }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [taskType, setTaskType] = useState<TaskType>('image_labeling')
  const [instructions, setInstructions] = useState('Inspect the media carefully and apply the correct labels.')
  const [labelsInput, setLabelsInput] = useState('Approved, Needs Fix, Blurry / Invalid')
  const [files, setFiles] = useState<FileList | null>(null)
  const [rawInput, setRawInput] = useState('')
  const [sourceTab, setSourceTab] = useState<SourceTab>('upload')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Client-provided provenance
  const [clientName, setClientName] = useState('')
  const [ndaTag, setNdaTag] = useState('')
  const [sourceRef, setSourceRef] = useState('')

  // External connector
  const [connectorType, setConnectorType] = useState('rest_api')
  const [connectorEndpoint, setConnectorEndpoint] = useState('')
  const [fieldMapping, setFieldMapping] = useState('{\n  "prompt_field": "prompt",\n  "media_url_field": "media_url",\n  "response_a_field": "response_a",\n  "response_b_field": "response_b"\n}')

  const supabase = createClient()
  const router = useRouter()

  function loadSampleDataset() {
    const s = SAMPLES[taskType]
    setTitle(s.title)
    setLabelsInput(s.labels)
    setInstructions(s.instructions)
    setRawInput(s.raw)
    setFiles(null)
    setSourceTab('sample')
  }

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

      // Provenance metadata
      const dataSource =
        sourceTab === 'sample' ? 'sample' : sourceTab === 'client' ? 'client_provided' : sourceTab === 'connector' ? 'connector' : 'upload'
      const projectClientName = sourceTab === 'client' ? clientName.trim() || null : null
      const projectSourceRef =
        sourceTab === 'client'
          ? JSON.stringify({ signed_url: sourceRef.trim() || null, nda_tag: ndaTag.trim() || null })
          : sourceTab === 'connector'
          ? JSON.stringify({ type: connectorType, endpoint: connectorEndpoint.trim() || null, mapping: safeJson(fieldMapping) })
          : null

      // 2. Create Project
      const { data: project, error: projectError } = await supabase
        .from('projects')
        .insert({
          org_id: activeOrgId,
          title,
          task_type: taskType,
          instructions,
          label_options: labelOptions,
          client_name: projectClientName,
          data_source: dataSource,
          source_ref: projectSourceRef,
        })
        .select()
        .single()

      if (projectError) throw new Error(`Project creation failed: ${projectError.message}`)

      // 3. Ingest tasks
      let taskPayloads: Record<string, unknown>[] = []

      if (sourceTab === 'connector' && connectorType === 'rest_api' && connectorEndpoint.trim()) {
        // Server-side fetch keeps any auth headers off the client bundle
        const res = await fetch('/api/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: connectorEndpoint.trim(), mapping: safeJson(fieldMapping) }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Connector fetch failed')
        taskPayloads = data.payloads || []
      } else if (files?.length || rawInput.trim()) {
        taskPayloads = await ingestTaskPayloads(supabase, { projectId: project.id, files, rawInput })
      }

      if (taskPayloads.length > 0) {
        await insertTasks(supabase, project.id, taskPayloads, projectClientName)
      }

      // 4. Audit event
      await supabase.rpc('log_audit', {
        p_action: 'project.created',
        p_entity_type: 'project',
        p_entity_id: project.id,
        p_metadata: { title, task_type: taskType, data_source: dataSource, tasks: taskPayloads.length },
      })

      setOpen(false)
      resetForm()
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

  function safeJson(s: string): Record<string, string> {
    try {
      const p = JSON.parse(s)
      return typeof p === 'object' && p !== null ? p : {}
    } catch {
      return {}
    }
  }

  function resetForm() {
    setTitle('')
    setFiles(null)
    setRawInput('')
    setClientName('')
    setNdaTag('')
    setSourceRef('')
    setConnectorEndpoint('')
    setSourceTab('upload')
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 text-white rounded-lg text-sm font-semibold shadow-lg shadow-indigo-600/20 transition cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        New Project
      </button>

      {open && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-white/10 rounded-2xl w-full max-w-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5 pb-3 border-b border-white/10">
              <h2 className="text-lg font-bold">Create New Project & Ingest Dataset</h2>
              <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-sm break-words">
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
                    className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition placeholder:text-slate-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">Dataset / Labeling Type *</label>
                  <select
                    value={taskType}
                    onChange={(e) => setTaskType(e.target.value as TaskType)}
                    className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 transition"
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
                  className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 transition placeholder:text-slate-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Annotator Guidelines</label>
                <textarea
                  rows={2}
                  required
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-indigo-500/60 transition"
                />
              </div>

              {/* ---- Data Source selector ---- */}
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-2">Data Source</label>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                  {SOURCE_TABS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSourceTab(t.id)}
                      className={`p-3 rounded-xl border text-left transition ${
                        sourceTab === t.id
                          ? 'border-indigo-500/60 bg-indigo-500/10'
                          : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
                      }`}
                    >
                      <t.icon className={`w-4 h-4 mb-1.5 ${sourceTab === t.id ? 'text-indigo-400' : 'text-slate-500'}`} />
                      <span className="block text-xs font-semibold">{t.label}</span>
                      <span className="block text-[10px] text-slate-500 mt-0.5">{t.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* ---- Client-provided fields ---- */}
              {sourceTab === 'client' && (
                <div className="rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-4 space-y-3">
                  <p className="text-xs font-semibold text-cyan-300">Client-Provided Dataset</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Client Name *</label>
                      <input
                        type="text"
                        required={sourceTab === 'client'}
                        value={clientName}
                        onChange={(e) => setClientName(e.target.value)}
                        placeholder="e.g., Acme Corp"
                        className="w-full px-3 py-2 bg-black/30 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-cyan-500/60 transition placeholder:text-slate-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">NDA / Confidentiality Tag</label>
                      <input
                        type="text"
                        value={ndaTag}
                        onChange={(e) => setNdaTag(e.target.value)}
                        placeholder="e.g., NDA-2026-014, Confidential"
                        className="w-full px-3 py-2 bg-black/30 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-cyan-500/60 transition placeholder:text-slate-600"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Signed URL / Webhook / API Payload Ref</label>
                    <input
                      type="text"
                      value={sourceRef}
                      onChange={(e) => setSourceRef(e.target.value)}
                      placeholder="https://client-bucket.s3.../signed or webhook endpoint"
                      className="w-full px-3 py-2 bg-black/30 border border-white/10 rounded-lg text-xs font-mono focus:outline-none focus:border-cyan-500/60 transition placeholder:text-slate-600"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Provenance is stored on the project and stamped onto every task for billing & export audits.
                  </p>
                </div>
              )}

              {/* ---- Connector fields ---- */}
              {sourceTab === 'connector' && (
                <div className="rounded-xl border border-violet-500/20 bg-violet-500/5 p-4 space-y-3">
                  <p className="text-xs font-semibold text-violet-300">External Database / Cloud Connector</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Connector Type</label>
                      <select
                        value={connectorType}
                        onChange={(e) => setConnectorType(e.target.value)}
                        className="w-full px-3 py-2 bg-black/30 border border-white/10 rounded-lg text-sm focus:outline-none transition"
                      >
                        <option value="rest_api">REST API Endpoint</option>
                        <option value="postgres">PostgreSQL URI</option>
                        <option value="mongodb">MongoDB URI</option>
                        <option value="s3">AWS S3 / GCS Bucket</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        {connectorType === 'rest_api' ? 'API Endpoint URL' : 'Connection URI / Bucket Prefix'}
                      </label>
                      <input
                        type="text"
                        value={connectorEndpoint}
                        onChange={(e) => setConnectorEndpoint(e.target.value)}
                        placeholder={connectorType === 'rest_api' ? 'https://api.client.com/dataset-batch' : 'postgresql://... or s3://bucket/prefix'}
                        className="w-full px-3 py-2 bg-black/30 border border-white/10 rounded-lg text-xs font-mono focus:outline-none focus:border-violet-500/60 transition placeholder:text-slate-600"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Field Mapping (JSON)</label>
                    <textarea
                      rows={4}
                      value={fieldMapping}
                      onChange={(e) => setFieldMapping(e.target.value)}
                      className="w-full px-3 py-2 bg-black/30 border border-white/10 rounded-lg text-xs font-mono focus:outline-none focus:border-violet-500/60 transition"
                    />
                  </div>
                  {connectorType !== 'rest_api' && (
                    <p className="text-[10px] text-amber-300/80">
                      Connector config is stored securely server-side. Live pulls for {connectorType} run via scheduled ingestion — REST endpoints pull immediately on create.
                    </p>
                  )}
                </div>
              )}

              {/* ---- Sample loader ---- */}
              {sourceTab === 'sample' && (
                <button
                  type="button"
                  onClick={loadSampleDataset}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-dashed border-cyan-500/40 bg-cyan-500/5 hover:bg-cyan-500/10 text-cyan-300 text-xs font-semibold transition"
                >
                  <Sparkles className="w-4 h-4" />
                  Load Sample Dataset for {taskType.replace(/_/g, ' ')}
                </button>
              )}

              {/* ---- Direct upload + paste (upload/client/sample) ---- */}
              {(sourceTab === 'upload' || sourceTab === 'sample' || sourceTab === 'client') && (
                <>
                  <div className="border-2 border-dashed border-white/15 hover:border-indigo-500/50 rounded-xl p-5 text-center bg-black/20 transition">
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

                  <div>
                    <label className="text-xs font-medium text-slate-400 flex items-center gap-1 mb-1">
                      <Upload className="w-3.5 h-3.5" /> Or Paste Text Prompts / Media URLs (one per line) / JSON Array
                      {(sourceTab === 'client' || sourceTab === 'sample') && (
                        <span className="text-slate-600">(optional — can ingest later)</span>
                      )}
                    </label>
                    <textarea
                      rows={4}
                      value={rawInput}
                      onChange={(e) => setRawInput(e.target.value)}
                      placeholder={`Paste image/video URLs one per line, text prompts, or JSON:\n[{"prompt": "Hello", "response_a": "Hi", "response_b": "Hey"}]`}
                      className="w-full px-3 py-2 bg-black/30 border border-white/10 rounded-lg text-xs font-mono text-slate-200 focus:outline-none focus:border-indigo-500/60 transition"
                    />
                  </div>
                </>
              )}

              <div className="flex justify-end gap-3 pt-2 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="px-4 py-2 text-sm bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-5 py-2 text-sm bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 rounded-lg font-semibold disabled:opacity-50 shadow-lg shadow-indigo-600/20 transition"
                >
                  {loading ? 'Creating Project...' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
