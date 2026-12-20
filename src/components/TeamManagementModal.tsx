'use client'

import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { X, Users, Copy, Check, ShieldOff } from 'lucide-react'

interface Member {
  id: string
  full_name: string | null
  role: string
  is_active: boolean | null
  created_at?: string
}

const ROLE_STYLES: Record<string, string> = {
  admin: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  annotator: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  reviewer: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
}

export default function TeamManagementModal({ orgId }: { orgId?: string }) {
  const [open, setOpen] = useState(false)
  const [members, setMembers] = useState<Member[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const supabase = createClient()
  const router = useRouter()

  useEffect(() => {
    if (!open || !orgId) return
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      const { data, error: err } = await supabase
        .from('profiles')
        .select('id, full_name, role, is_active, created_at')
        .eq('org_id', orgId)
        .order('created_at', { ascending: true })
      if (cancelled) return
      if (err) setError(err.message)
      else setMembers((data as Member[]) || [])
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [open, orgId, supabase])

  async function updateMember(id: string, patch: { role?: string; is_active?: boolean }) {
    setBusyId(id)
    setError(null)
    const { error: err } = await supabase.from('profiles').update(patch).eq('id', id)
    setBusyId(null)
    if (err) {
      setError(err.message)
      return
    }
    setMembers((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)))
    router.refresh()
  }

  function copyInviteId() {
    if (!orgId) return
    navigator.clipboard.writeText(orgId)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 px-4 py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 rounded-lg text-sm font-medium transition"
      >
        <Users className="w-4 h-4 text-violet-400" />
        Team
      </button>

      {open && createPortal(
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-white/10 rounded-2xl w-full max-w-lg p-6 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/10">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Users className="w-4 h-4 text-violet-400" /> Team Management
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">{members.length} member(s) in this workspace</p>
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

            {/* Invite ID */}
            <div className="mb-4 p-3 rounded-xl bg-white/[0.03] border border-white/10">
              <p className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold mb-1.5">
                Workspace Invite ID — share with new members
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 text-[11px] text-slate-300 bg-black/40 rounded-lg px-2.5 py-2 break-all select-all">
                  {orgId}
                </code>
                <button
                  onClick={copyInviteId}
                  className="px-3 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-xs font-medium transition flex items-center gap-1.5 shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            {loading ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => <div key={i} className="skeleton h-14 rounded-lg" />)}
              </div>
            ) : (
              <div className="space-y-2">
                {members.map((m) => (
                  <div
                    key={m.id}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border ${
                      m.is_active === false ? 'border-white/5 bg-white/[0.02] opacity-60' : 'border-white/10 bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{m.full_name || 'Unnamed member'}</p>
                      <p className="text-[10px] text-slate-500 font-mono truncate">{m.id.slice(0, 13)}…</p>
                    </div>

                    <select
                      value={m.role}
                      disabled={busyId === m.id}
                      onChange={(e) => updateMember(m.id, { role: e.target.value })}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border bg-black/40 focus:outline-none disabled:opacity-50 ${ROLE_STYLES[m.role] || ROLE_STYLES.annotator}`}
                    >
                      <option value="admin">Admin</option>
                      <option value="annotator">Annotator</option>
                      <option value="reviewer">Reviewer</option>
                    </select>

                    <button
                      onClick={() => updateMember(m.id, { is_active: !(m.is_active ?? true) })}
                      disabled={busyId === m.id}
                      title={m.is_active === false ? 'Reactivate' : 'Deactivate'}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition disabled:opacity-50 ${
                        m.is_active === false
                          ? 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-400'
                          : 'bg-red-500/10 hover:bg-red-500/20 border-red-500/30 text-red-300'
                      }`}
                    >
                      {m.is_active === false ? 'Inactive' : 'Active'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            <p className="text-[10px] text-slate-500 mt-4 flex items-center gap-1.5">
              <ShieldOff className="w-3 h-3" />
              Deactivated members cannot claim tasks. New members join via signup with the Workspace Invite ID.
            </p>
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
