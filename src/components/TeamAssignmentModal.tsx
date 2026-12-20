'use client'

import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { X, Users, Check } from 'lucide-react'

interface Member {
  id: string
  full_name: string | null
  email?: string
  role: string
}

const ROLE_STYLES: Record<string, string> = {
  annotator: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  reviewer: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
}

export default function TeamAssignmentModal({
  projectId,
  projectTitle,
  orgId,
}: {
  projectId: string
  projectTitle: string
  orgId?: string
}) {
  const [open, setOpen] = useState(false)
  const [members, setMembers] = useState<Member[]>([])
  const [assignedIds, setAssignedIds] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const supabase = createClient()
  const router = useRouter()

  useEffect(() => {
    if (!open || !orgId) return
    let cancelled = false

    ;(async () => {
      setLoading(true)
      setError(null)
      const [{ data: profiles }, { data: assignments }] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, full_name, role')
          .eq('org_id', orgId)
          .in('role', ['annotator', 'reviewer']),
        supabase
          .from('project_assignments')
          .select('user_id')
          .eq('project_id', projectId),
      ])

      if (cancelled) return
      setMembers((profiles as Member[]) || [])
      setAssignedIds(new Set((assignments || []).map((a) => a.user_id)))
      setLoading(false)
    })()

    return () => {
      cancelled = true
    }
  }, [open, orgId, projectId, supabase])

  function toggle(id: string) {
    setAssignedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setSaved(false)
  }

  async function handleSave() {
    setSaving(true)
    setError(null)

    // Replace the project's assignment set with the selected one
    const { error: delErr } = await supabase
      .from('project_assignments')
      .delete()
      .eq('project_id', projectId)
    if (delErr) {
      setError(delErr.message)
      setSaving(false)
      return
    }

    if (assignedIds.size > 0) {
      const rows = [...assignedIds].map((user_id) => ({
        project_id: projectId,
        user_id,
        assigned_by: null,
      }))
      const { error: insErr } = await supabase.from('project_assignments').insert(rows)
      if (insErr) {
        setError(insErr.message)
        setSaving(false)
        return
      }
    }

    await supabase.rpc('log_audit', {
      p_action: 'project.assignments_updated',
      p_entity_type: 'project',
      p_entity_id: projectId,
      p_metadata: { assigned_count: assignedIds.size },
    })

    setSaving(false)
    setSaved(true)
    router.refresh()
    setTimeout(() => setOpen(false), 800)
  }

  const annotators = members.filter((m) => m.role === 'annotator')
  const reviewers = members.filter((m) => m.role === 'reviewer')

  return (
    <>
      <button
        onClick={() => { setOpen(true); setSaved(false) }}
        title="Assign Team"
        className="px-2.5 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition"
      >
        <Users className="w-4 h-4 text-violet-400" />
      </button>

      {open && createPortal(
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-white/10 rounded-2xl w-full max-w-md p-6 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/10">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Users className="w-4 h-4 text-violet-400" /> Assign Team
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 truncate max-w-[280px]">{projectTitle}</p>
              </div>
              <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="mb-3 p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-xs">
                {error}
              </div>
            )}

            {loading ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => <div key={i} className="skeleton h-12 rounded-lg" />)}
              </div>
            ) : members.length === 0 ? (
              <p className="text-sm text-slate-400 text-center py-6">
                No annotators or reviewers in this workspace yet.
              </p>
            ) : (
              <div className="space-y-4">
                {[
                  { label: 'Annotators', list: annotators },
                  { label: 'Reviewers', list: reviewers },
                ].map(({ label, list }) =>
                  list.length === 0 ? null : (
                    <div key={label}>
                      <p className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold mb-2">{label}</p>
                      <div className="space-y-1.5">
                        {list.map((m) => {
                          const checked = assignedIds.has(m.id)
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => toggle(m.id)}
                              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border text-left transition ${
                                checked
                                  ? 'border-indigo-500/50 bg-indigo-500/10'
                                  : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
                              }`}
                            >
                              <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                checked ? 'bg-indigo-500 border-indigo-500' : 'border-white/20'
                              }`}>
                                {checked && <Check className="w-3 h-3 text-white" />}
                              </span>
                              <span className="flex-1 min-w-0">
                                <span className="block text-sm font-medium truncate">{m.full_name || 'Unnamed'}</span>
                                <span className="block text-[10px] text-slate-500 truncate">{m.id.slice(0, 8)}…</span>
                              </span>
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border capitalize ${ROLE_STYLES[m.role]}`}>
                                {m.role}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                )}
                <p className="text-[10px] text-slate-500">
                  No selections = project is open to all annotators in the workspace.
                </p>
              </div>
            )}

            <div className="flex justify-end gap-2 mt-5 pt-3 border-t border-white/10">
              <button
                onClick={() => setOpen(false)}
                className="px-4 py-2 text-sm bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition"
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={saving || loading}
                className="px-5 py-2 text-sm bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 rounded-lg font-semibold disabled:opacity-50 transition"
              >
                {saving ? 'Saving...' : saved ? 'Saved!' : 'Save Assignments'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
