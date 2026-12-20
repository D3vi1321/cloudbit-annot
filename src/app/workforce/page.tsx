import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import AppShell from '@/components/AppShell'
import { BarChart3, Clock, Flag, CheckCircle2, AlertTriangle } from 'lucide-react'
import { goldMatches, type AnnotationResult, type GoldAnswer } from '@/lib/gold'

interface SessionRow {
  task_id: string
  annotator_id: string
  active_seconds: number
  status: string
}

interface AnnotationRow {
  task_id: string
  annotator_id: string
  result: AnnotationResult & { reviewer_notes?: string }
}

interface TaskRow {
  id: string
  status: string
  is_gold: boolean | null
  gold_answer: GoldAnswer | null
  assigned_to: string | null
}

function fmt(seconds: number): string {
  if (seconds <= 0) return '—'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (h > 0) return `${h}h ${m}m`
  return `${m}m ${Math.round(seconds % 60)}s`
}

export default async function WorkforcePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name, org_id, organizations(name)')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin') redirect('/dashboard')

  // Org projects → tasks
  const { data: projects } = await supabase
    .from('projects')
    .select('id')
    .eq('org_id', profile.org_id)

  const projectIds = (projects || []).map((p) => p.id)
  const { data: taskRows } = projectIds.length
    ? await supabase
        .from('tasks')
        .select('id, status, is_gold, gold_answer, assigned_to')
        .in('project_id', projectIds)
    : { data: [] }

  const tasks = (taskRows || []) as TaskRow[]
  const taskIds = tasks.map((t) => t.id)

  const [sessionsRes, annotationsRes, membersRes] = await Promise.all([
    taskIds.length
      ? supabase.from('task_sessions').select('task_id, annotator_id, active_seconds, status').in('task_id', taskIds)
      : Promise.resolve({ data: [] as SessionRow[] }),
    taskIds.length
      ? supabase.from('annotations').select('task_id, annotator_id, result').in('task_id', taskIds)
      : Promise.resolve({ data: [] as AnnotationRow[] }),
    supabase
      .from('profiles')
      .select('id, full_name, role, is_active')
      .eq('org_id', profile.org_id)
      .in('role', ['annotator', 'reviewer']),
  ])

  const sessions = (sessionsRes.data || []) as SessionRow[]
  const annotations = (annotationsRes.data || []) as AnnotationRow[]
  const members = membersRes.data || []

  const taskById = new Map(tasks.map((t) => [t.id, t]))

  interface Agg {
    activeSeconds: number
    approvedSeconds: number
    otherSeconds: number
    flagged: number
    timedOut: number
    submissions: number
    rework: number
    goldAttempted: number
    goldCorrect: number
    approved: number
    ahtTotal: number
    ahtSamples: number
  }

  const agg = new Map<string, Agg>()
  const blank = (): Agg => ({
    activeSeconds: 0, approvedSeconds: 0, otherSeconds: 0,
    flagged: 0, timedOut: 0, submissions: 0, rework: 0,
    goldAttempted: 0, goldCorrect: 0, approved: 0, ahtTotal: 0, ahtSamples: 0,
  })

  for (const s of sessions) {
    const a = agg.get(s.annotator_id) || blank()
    const secs = s.active_seconds || 0
    a.activeSeconds += secs
    // Billable time = sessions on tasks that reached 'approved'.
    // Rejected/rework/pending time is tracked separately and never paid.
    if (taskById.get(s.task_id)?.status === 'approved') a.approvedSeconds += secs
    else a.otherSeconds += secs
    if (s.status === 'flagged_script') a.flagged += 1
    if (s.status === 'timed_out') a.timedOut += 1
    agg.set(s.annotator_id, a)
  }

  for (const ann of annotations) {
    const a = agg.get(ann.annotator_id) || blank()
    a.submissions += 1
    if (ann.result?.reviewer_notes) a.rework += 1
    const task = taskById.get(ann.task_id)
    if (task?.is_gold && task.gold_answer) {
      a.goldAttempted += 1
      if (goldMatches(ann.result, task.gold_answer)) a.goldCorrect += 1
    }
    const secs = ann.result?.time_spent_seconds
    if (typeof secs === 'number' && secs > 0) {
      a.ahtTotal += secs
      a.ahtSamples += 1
    }
    agg.set(ann.annotator_id, a)
  }

  for (const t of tasks) {
    if (t.status === 'approved' && t.assigned_to) {
      const a = agg.get(t.assigned_to) || blank()
      a.approved += 1
      agg.set(t.assigned_to, a)
    }
  }

  const rows = members
    .filter((m) => m.role === 'annotator')
    .map((m) => {
      const a = agg.get(m.id) || blank()
      return {
        id: m.id,
        name: m.full_name || 'Unnamed',
        active: m.is_active !== false,
        ...a,
        accuracy: a.goldAttempted > 0 ? a.goldCorrect / a.goldAttempted : null,
        approvalRate: a.submissions > 0 ? a.approved / a.submissions : null,
        aht: a.ahtSamples > 0 ? Math.round(a.ahtTotal / a.ahtSamples) : null,
      }
    })
    .sort((x, y) => y.submissions - x.submissions)

  const totals = rows.reduce(
    (acc, r) => ({
      active: acc.active + r.activeSeconds,
      approvedTime: acc.approvedTime + r.approvedSeconds,
      otherTime: acc.otherTime + r.otherSeconds,
      submissions: acc.submissions + r.submissions,
      approved: acc.approved + r.approved,
      flagged: acc.flagged + r.flagged,
      timedOut: acc.timedOut + r.timedOut,
      rework: acc.rework + r.rework,
    }),
    { active: 0, approvedTime: 0, otherTime: 0, submissions: 0, approved: 0, flagged: 0, timedOut: 0, rework: 0 }
  )

  const taskStatusCounts = tasks.reduce<Record<string, number>>((acc, t) => {
    acc[t.status] = (acc[t.status] || 0) + 1
    return acc
  }, {})

  return (
    <AppShell
      workspaceName={(profile?.organizations as { name?: string }[] | null)?.[0]?.name}
      orgId={profile?.org_id}
      role="admin"
      userName={profile?.full_name}
      userEmail={user.email}
      navItems={[
        { href: '/dashboard', label: 'All Projects', icon: 'dashboard' },
        { href: '/workforce', label: 'Workforce Analytics', icon: 'analytics' },
      ]}
      searchPlaceholder="Search projects..."
    >
      <div className="max-w-6xl mx-auto text-slate-100">
        <div className="mb-6 fade-up">
          <h1 className="text-2xl font-bold flex items-center gap-2.5">
            <BarChart3 className="w-5 h-5 text-indigo-400" />
            Workforce Analytics
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Org-wide annotator activity, quality, and integrity signals across all projects.
          </p>
        </div>

        {/* Org totals */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 mb-8">
          {[
            { label: 'Billable (Approved)', value: fmt(totals.approvedTime), icon: Clock, tone: 'text-emerald-300' },
            { label: 'Non-Billable', value: fmt(totals.otherTime), icon: Clock, tone: 'text-slate-400' },
            { label: 'Submissions', value: totals.submissions, icon: CheckCircle2, tone: 'text-cyan-300' },
            { label: 'Approved', value: totals.approved, icon: CheckCircle2, tone: 'text-indigo-300' },
            { label: 'Rework', value: totals.rework, icon: AlertTriangle, tone: 'text-amber-300' },
            { label: 'Script Flags', value: totals.flagged, icon: Flag, tone: 'text-red-300' },
          ].map((k) => (
            <div key={k.label} className="bg-slate-900 border border-white/10 rounded-2xl p-4">
              <k.icon className={`w-4 h-4 ${k.tone} mb-2`} />
              <p className="text-xl font-bold font-mono">{k.value}</p>
              <p className="text-[11px] text-slate-400 mt-0.5">{k.label}</p>
            </div>
          ))}
        </div>

        {/* Task pipeline */}
        <div className="flex flex-wrap gap-2 mb-8">
          {['pending', 'in_progress', 'submitted', 'approved', 'rejected'].map((s) => (
            <span key={s} className="px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs text-slate-300">
              {s.replace('_', ' ')}: <strong>{taskStatusCounts[s] || 0}</strong>
            </span>
          ))}
        </div>

        {/* Per-annotator table */}
        <section className="bg-slate-900 border border-white/10 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-white/10">
            <h2 className="font-semibold">Annotator Breakdown</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Active time comes from verified task_sessions (visible-tab only). <strong>Billable Time</strong> counts
              only sessions on QA-approved tasks — rejected/rework time is non-billable. Flags come from the
              inactivity and anti-script detectors.
            </p>
          </div>
          {rows.length === 0 ? (
            <p className="px-6 py-10 text-sm text-slate-400 text-center">No annotators in this workspace yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[860px]">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wider text-slate-400 border-b border-white/10">
                    <th className="px-6 py-3">Annotator</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3">Billable Time</th>
                    <th className="px-6 py-3">Other Time</th>
                    <th className="px-6 py-3">Submissions</th>
                    <th className="px-6 py-3">Approved</th>
                    <th className="px-6 py-3">Rework</th>
                    <th className="px-6 py-3">Approval Rate</th>
                    <th className="px-6 py-3">Gold Accuracy</th>
                    <th className="px-6 py-3">AHT</th>
                    <th className="px-6 py-3">Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className={`border-b border-white/5 last:border-0 hover:bg-white/[0.02] ${!r.active ? 'opacity-50' : ''}`}>
                      <td className="px-6 py-3 font-medium">{r.name}</td>
                      <td className="px-6 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${r.active ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-white/5 border-white/10 text-slate-400'}`}>
                          {r.active ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="px-6 py-3 font-mono text-emerald-300">{fmt(r.approvedSeconds)}</td>
                      <td className="px-6 py-3 font-mono text-slate-400">{fmt(r.otherSeconds)}</td>
                      <td className="px-6 py-3">{r.submissions}</td>
                      <td className="px-6 py-3">{r.approved}</td>
                      <td className="px-6 py-3">
                        {r.rework > 0 ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-semibold">
                            {r.rework}
                          </span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                      <td className="px-6 py-3">
                        {r.approvalRate === null ? '—' : `${Math.round(r.approvalRate * 100)}%`}
                      </td>
                      <td className="px-6 py-3">
                        {r.accuracy === null ? (
                          <span className="text-slate-500">—</span>
                        ) : (
                          <span className={`font-semibold ${r.accuracy >= 0.8 ? 'text-emerald-400' : r.accuracy >= 0.5 ? 'text-amber-400' : 'text-red-400'}`}>
                            {Math.round(r.accuracy * 100)}%
                            <span className="text-slate-500 font-normal text-xs ml-1">({r.goldCorrect}/{r.goldAttempted})</span>
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-slate-300">{r.aht === null ? '—' : fmt(r.aht)}</td>
                      <td className="px-6 py-3">
                        {r.flagged + r.timedOut > 0 ? (
                          <span className="flex items-center gap-1.5 text-xs">
                            {r.flagged > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/30 text-red-300 font-semibold">
                                {r.flagged} script
                              </span>
                            )}
                            {r.timedOut > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-semibold">
                                {r.timedOut} idle
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  )
}
