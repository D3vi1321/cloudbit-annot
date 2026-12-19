import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, BarChart3 } from 'lucide-react'
import GoldTaskManager from '@/components/GoldTaskManager'
import AppShell from '@/components/AppShell'
import { goldMatches, type AnnotationResult, type GoldAnswer } from '@/lib/gold'

interface TaskRow {
  id: string
  status: string
  is_gold: boolean | null
  gold_answer: GoldAnswer | null
  assigned_to: string | null
  payload: Record<string, unknown>
}

interface AnnotationRow {
  id: string
  task_id: string
  annotator_id: string
  result: AnnotationResult
}

export default async function AnalyticsPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  // Admin-only: annotator accuracy metrics and gold-task management
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name, org_id, organizations(name)')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin') redirect('/dashboard')

  const { data: project } = await supabase
    .from('projects')
    .select('*')
    .eq('id', id)
    .single()

  if (!project) redirect('/dashboard')

  const { data: tasks } = await supabase
    .from('tasks')
    .select('id, status, is_gold, gold_answer, assigned_to, payload')
    .eq('project_id', id)
    .order('created_at', { ascending: true })

  const taskRows = (tasks || []) as TaskRow[]
  const taskIds = taskRows.map((t) => t.id)

  const { data: annotations } = taskIds.length
    ? await supabase
        .from('annotations')
        .select('id, task_id, annotator_id, result')
        .in('task_id', taskIds)
    : { data: [] }

  const annotationRows = (annotations || []) as AnnotationRow[]

  // Resolve annotator display names
  const annotatorIds = [...new Set(annotationRows.map((a) => a.annotator_id))]
  const { data: profiles } = annotatorIds.length
    ? await supabase.from('profiles').select('id, full_name').in('id', annotatorIds)
    : { data: [] }
  const nameById = new Map((profiles || []).map((p) => [p.id, p.full_name]))

  const taskById = new Map(taskRows.map((t) => [t.id, t]))

  // Aggregate per-annotator stats
  const stats = new Map<
    string,
    { submissions: number; goldAttempted: number; goldCorrect: number; totalSeconds: number; timeSamples: number }
  >()

  for (const ann of annotationRows) {
    const s = stats.get(ann.annotator_id) || {
      submissions: 0,
      goldAttempted: 0,
      goldCorrect: 0,
      totalSeconds: 0,
      timeSamples: 0,
    }
    s.submissions += 1

    const task = taskById.get(ann.task_id)
    if (task?.is_gold && task.gold_answer) {
      s.goldAttempted += 1
      if (goldMatches(ann.result, task.gold_answer)) s.goldCorrect += 1
    }

    const secs = ann.result?.time_spent_seconds
    if (typeof secs === 'number' && secs > 0) {
      s.totalSeconds += secs
      s.timeSamples += 1
    }
    stats.set(ann.annotator_id, s)
  }

  const rows = [...stats.entries()]
    .map(([annotatorId, s]) => ({
      annotatorId,
      name: nameById.get(annotatorId) || 'Unknown annotator',
      submissions: s.submissions,
      goldAttempted: s.goldAttempted,
      goldCorrect: s.goldCorrect,
      accuracy: s.goldAttempted > 0 ? s.goldCorrect / s.goldAttempted : null,
      ahtSeconds: s.timeSamples > 0 ? Math.round(s.totalSeconds / s.timeSamples) : null,
      approved: taskRows.filter((t) => t.assigned_to === annotatorId && t.status === 'approved').length,
    }))
    .sort((a, b) => b.submissions - a.submissions)

  const goldCount = taskRows.filter((t) => t.is_gold).length

  return (
    <AppShell
      workspaceName={(profile?.organizations as { name?: string }[] | null)?.[0]?.name}
      orgId={profile?.org_id}
      role="admin"
      userName={profile?.full_name}
      userEmail={user.email}
      navItems={[{ href: '/dashboard', label: 'All Projects', icon: 'dashboard' }]}
      searchPlaceholder="Search projects..."
    >
      <div className="text-slate-100">
      {/* Compact header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3 min-w-0">
          <Link href="/dashboard" className="text-slate-400 hover:text-white flex items-center gap-1.5 text-sm shrink-0">
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Dashboard</span>
          </Link>
          <span className="text-slate-700 hidden sm:inline">|</span>
          <h1 className="font-bold text-base truncate flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-indigo-400" />
            Team Analytics — {project.title}
          </h1>
        </div>
        <span className="text-xs px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 w-fit">
          {goldCount} gold task{goldCount === 1 ? '' : 's'} configured
        </span>
      </div>

      <div className="max-w-6xl mx-auto space-y-8">
        {/* Annotator Performance Table */}
        <section className="bg-slate-900 border border-white/10 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-white/10">
            <h2 className="font-semibold">Annotator Performance</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Accuracy is measured against gold-standard tasks only.
            </p>
          </div>
          {rows.length === 0 ? (
            <p className="px-6 py-8 text-sm text-slate-400 text-center">
              No annotations submitted yet.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wider text-slate-400 border-b border-white/10">
                  <th className="px-6 py-3">Annotator</th>
                  <th className="px-6 py-3">Submissions</th>
                  <th className="px-6 py-3">Approved</th>
                  <th className="px-6 py-3">Gold Accuracy</th>
                  <th className="px-6 py-3">Avg Handle Time</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.annotatorId} className="border-b border-white/5 last:border-0 hover:bg-white/[0.02]">
                    <td className="px-6 py-3 font-medium">{r.name}</td>
                    <td className="px-6 py-3">{r.submissions}</td>
                    <td className="px-6 py-3">{r.approved}</td>
                    <td className="px-6 py-3">
                      {r.accuracy === null ? (
                        <span className="text-slate-500">—</span>
                      ) : (
                        <span
                          className={`font-semibold ${
                            r.accuracy >= 0.8
                              ? 'text-emerald-400'
                              : r.accuracy >= 0.5
                              ? 'text-amber-400'
                              : 'text-red-400'
                          }`}
                        >
                          {Math.round(r.accuracy * 100)}%
                          <span className="text-slate-500 font-normal text-xs ml-1">
                            ({r.goldCorrect}/{r.goldAttempted})
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-3 text-slate-300">
                      {r.ahtSeconds === null ? '—' : `${Math.floor(r.ahtSeconds / 60)}m ${r.ahtSeconds % 60}s`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {/* Gold Standard Manager */}
        <section>
          <div className="mb-4">
            <h2 className="font-semibold">Gold Standard Tasks</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Flag tasks as gold and set the expected answer. Annotator accuracy on this page is
              computed automatically from these answers.
            </p>
          </div>
          <GoldTaskManager
            tasks={taskRows}
            labelOptions={project.label_options || []}
            isPairwise={project.task_type === 'llm_pairwise'}
          />
        </section>
      </div>
      </div>
    </AppShell>
  )
}
