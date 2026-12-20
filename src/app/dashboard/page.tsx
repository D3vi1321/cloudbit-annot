import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import AppShell, { type NavItem } from '@/components/AppShell'
import ProjectGrid from '@/components/ProjectGrid'
import CreateProjectModal from '@/components/CreateProjectModal'
import TeamManagementModal from '@/components/TeamManagementModal'
import { FolderKanban, Clock, CheckCircle2, RotateCcw, Target, AlertCircle, ShieldCheck, Flag } from 'lucide-react'
import Link from 'next/link'

function totalPendingCount(list: { tasks?: { status: string }[] | null }[]) {
  return list.reduce(
    (acc, p) => acc + (p.tasks?.filter((t) => t.status === 'pending').length || 0),
    0
  )
}

function fmtDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return h > 0 ? `${h}h ${m}m` : `${m}m ${seconds % 60}s`
}

export default async function DashboardPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  // 1. Fetch user profile
  let { data: profile } = await supabase
    .from('profiles')
    .select('*, organizations(id, name)')
    .eq('id', user.id)
    .single()

  // 2. Fallback if profile was missing
  if (!profile) {
    const { data: newOrg } = await supabase
      .from('organizations')
      .insert({ name: user.user_metadata?.org_name || 'CloudBit Workspace' })
      .select()
      .single()

    if (newOrg) {
      const { data: createdProfile } = await supabase
        .from('profiles')
        .insert({
          id: user.id,
          org_id: newOrg.id,
          full_name: user.user_metadata?.full_name || user.email?.split('@')[0],
          role: user.user_metadata?.role || 'admin',
        })
        .select('*, organizations(id, name)')
        .single()

      profile = createdProfile
    }
  }

  const role: 'admin' | 'reviewer' | 'annotator' = profile?.role || 'annotator'

  // 3. Fetch projects for this organization
  const { data: projects } = profile?.org_id
    ? await supabase
        .from('projects')
        .select('*, tasks(id, status, assigned_to)')
        .eq('org_id', profile.org_id)
        .order('created_at', { ascending: false })
    : { data: [] }

  let projectList = projects || []

  // Annotators only see projects they're assigned to. A project with zero
  // assignment rows is unrestricted (open to the whole workspace).
  if (role === 'annotator' && projectList.length > 0) {
    const projectIds = projectList.map((p) => p.id)
    const [{ data: myAssignments }, { data: allAssignments }] = await Promise.all([
      supabase.from('project_assignments').select('project_id').eq('user_id', user.id),
      supabase.from('project_assignments').select('project_id').in('project_id', projectIds),
    ])
    const mine = new Set((myAssignments || []).map((a) => a.project_id))
    const restricted = new Set((allAssignments || []).map((a) => a.project_id))
    projectList = projectList.filter((p) => !restricted.has(p.id) || mine.has(p.id))
  }

  const firstProjectId = projectList[0]?.id

  // ---- Annotator KPIs + Rework Queue -------------------------------------
  let annotatorStats: {
    pending: number
    submittedToday: number
    approved: number
    rejected: number
    activeSecondsToday: number
    qualityPct: number | null
  } | null = null
  let reviewerStats: {
    pendingQA: number
    reviewedToday: number
    approvalRate: number | null
    flaggedItems: number
  } | null = null
  let reworkItems: { taskId: string; projectId: string; projectTitle: string; feedback: string }[] = []

  if (role === 'annotator') {
    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)

    const myTasks = projectList.flatMap((p) =>
      (p.tasks || []).filter((t: { assigned_to?: string | null }) => t.assigned_to === user.id)
    ) as { id: string; status: string }[]

    const [myAnnotationsRes, mySessionsRes] = await Promise.all([
      supabase
        .from('annotations')
        .select('task_id, result, created_at')
        .eq('annotator_id', user.id),
      supabase
        .from('task_sessions')
        .select('active_seconds, status')
        .eq('annotator_id', user.id)
        .gte('started_at', todayStart.toISOString()),
    ])

    const myAnnotations = myAnnotationsRes.data || []
    const submittedToday = myAnnotations.filter(
      (a) => a.created_at && new Date(a.created_at) >= todayStart
    ).length
    const approved = myTasks.filter((t) => t.status === 'approved').length

    // Rework queue: my annotations carrying reviewer feedback whose task is
    // back in the pending pool.
    const withFeedback = myAnnotations.filter(
      (a) => (a.result as { reviewer_notes?: string } | null)?.reviewer_notes
    )
    const feedbackTaskIds = [...new Set(withFeedback.map((a) => a.task_id))]
    if (feedbackTaskIds.length > 0) {
      const { data: reworkTasks } = await supabase
        .from('tasks')
        .select('id, status, project_id, projects(title)')
        .in('id', feedbackTaskIds)
        .eq('status', 'pending')
      const projectTitleById = new Map(projectList.map((p) => [p.id, p.title]))
      const latestFeedbackByTask = new Map<string, string>()
      for (const a of withFeedback) {
        const note = (a.result as { reviewer_notes?: string }).reviewer_notes
        if (note && !latestFeedbackByTask.has(a.task_id)) latestFeedbackByTask.set(a.task_id, note)
      }
      reworkItems = (reworkTasks || []).map((t) => ({
        taskId: t.id,
        projectId: t.project_id,
        projectTitle:
          (t.projects as { title?: string } | null)?.title || projectTitleById.get(t.project_id) || 'Project',
        feedback: latestFeedbackByTask.get(t.id) || '',
      }))
    }

    const activeSecondsToday = (mySessionsRes.data || []).reduce(
      (sum, s) => sum + (s.active_seconds || 0), 0
    )
    const decided = approved + reworkItems.length
    annotatorStats = {
      pending: totalPendingCount(projectList),
      submittedToday,
      approved,
      rejected: reworkItems.length,
      activeSecondsToday,
      qualityPct: decided > 0 ? Math.round((approved / decided) * 100) : null,
    }
  }

  // ---- Reviewer KPIs ------------------------------------------------------
  if (role === 'reviewer') {
    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)

    const orgTaskIds = projectList.flatMap((p) => (p.tasks || []).map((t: { id: string }) => t.id))

    const [auditRes, flaggedRes] = await Promise.all([
      supabase
        .from('audit_logs')
        .select('action')
        .eq('actor_id', user.id)
        .in('action', ['qa_approve', 'qa_reject'])
        .gte('created_at', todayStart.toISOString()),
      orgTaskIds.length
        ? supabase
            .from('task_sessions')
            .select('id', { count: 'exact', head: true })
            .in('task_id', orgTaskIds)
            .in('status', ['flagged_script', 'timed_out'])
        : Promise.resolve({ count: 0 }),
    ])

    const actions = (auditRes.data || []).map((a) => a.action)
    const approvedToday = actions.filter((a) => a === 'qa_approve').length
    const rejectedToday = actions.filter((a) => a === 'qa_reject').length
    const decided = approvedToday + rejectedToday

    const pendingQA = projectList.reduce(
      (acc, p) => acc + (p.tasks?.filter((t: { status: string }) => t.status === 'submitted').length || 0),
      0
    )

    reviewerStats = {
      pendingQA,
      reviewedToday: decided,
      approvalRate: decided > 0 ? Math.round((approvedToday / decided) * 100) : null,
      flaggedItems: flaggedRes.count || 0,
    }
  }

  // Badges for nav
  const totalPending = projectList.reduce(
    (acc, p) => acc + (p.tasks?.filter((t: { status: string }) => t.status === 'pending').length || 0),
    0
  )
  const totalSubmitted = projectList.reduce(
    (acc, p) => acc + (p.tasks?.filter((t: { status: string }) => t.status === 'submitted').length || 0),
    0
  )

  const navItems: NavItem[] = [
    {
      href: '/dashboard',
      label: role === 'annotator' ? 'My Tasks' : role === 'reviewer' ? 'Review Projects' : 'All Projects',
      icon: 'dashboard',
    },
    ...(role === 'annotator' && firstProjectId
      ? [{ href: `/projects/${firstProjectId}/annotate`, label: 'Active Task Queue', icon: 'queue' as const, badge: totalPending }]
      : []),
    ...((role === 'reviewer' || role === 'admin') && firstProjectId
      ? [{ href: `/projects/${firstProjectId}/review`, label: 'QA Review Queue', icon: 'review' as const, badge: totalSubmitted }]
      : []),
    ...(role === 'admin'
      ? [{ href: '/workforce', label: 'Workforce Analytics', icon: 'analytics' as const }]
      : []),
  ]

  const heading =
    role === 'admin'
      ? 'Admin Control Center'
      : role === 'annotator'
      ? 'Annotator Workspace'
      : 'QA Reviewer Hub'
  const subheading =
    role === 'admin'
      ? 'Create projects, upload datasets, and export approved data.'
      : role === 'annotator'
      ? 'Pick a project below to label pending tasks accurately.'
      : 'Inspect annotator submissions and approve or reject quality.'

  return (
    <AppShell
      workspaceName={profile?.organizations?.name}
      orgId={profile?.org_id}
      role={role}
      userName={profile?.full_name}
      userEmail={user.email}
      navItems={navItems}
      searchPlaceholder="Search projects..."
    >
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 fade-up">
          <div>
            <div className="flex items-center gap-2.5 mb-1">
              <FolderKanban className="w-5 h-5 text-indigo-400" />
              <h1 className="text-2xl font-bold">{heading}</h1>
            </div>
            <p className="text-sm text-slate-400">{subheading}</p>
          </div>
          {role === 'admin' && (
            <div className="flex items-center gap-2">
              <TeamManagementModal orgId={profile?.org_id} />
              <CreateProjectModal orgId={profile?.org_id} userId={user.id} />
            </div>
          )}
        </div>

        {annotatorStats && (
          <>
            {/* KPI cards */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
              {[
                { label: 'Pending Tasks', value: annotatorStats.pending, icon: FolderKanban, tone: 'text-indigo-300' },
                { label: 'Submitted Today', value: annotatorStats.submittedToday, icon: CheckCircle2, tone: 'text-emerald-300' },
                { label: 'Approved', value: annotatorStats.approved, icon: Target, tone: 'text-cyan-300' },
                { label: 'Active Time Today', value: fmtDuration(annotatorStats.activeSecondsToday), icon: Clock, tone: 'text-violet-300' },
                {
                  label: 'Quality Score',
                  value: annotatorStats.qualityPct === null ? '—' : `${annotatorStats.qualityPct}%`,
                  icon: AlertCircle,
                  tone: annotatorStats.qualityPct === null ? 'text-slate-400' : annotatorStats.qualityPct >= 80 ? 'text-emerald-300' : 'text-amber-300',
                },
              ].map((k) => (
                <div key={k.label} className="bg-slate-900 border border-white/10 rounded-2xl p-4 fade-up">
                  <k.icon className={`w-4 h-4 ${k.tone} mb-2`} />
                  <p className="text-xl font-bold font-mono">{k.value}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{k.label}</p>
                </div>
              ))}
            </div>

            {/* Rework Queue */}
            {reworkItems.length > 0 && (
              <section className="mb-8 fade-up">
                <div className="flex items-center gap-2 mb-3">
                  <RotateCcw className="w-4 h-4 text-amber-400" />
                  <h2 className="font-semibold text-sm">Rework Queue — {reworkItems.length} task{reworkItems.length === 1 ? '' : 's'} need fixes</h2>
                </div>
                <div className="space-y-2">
                  {reworkItems.map((item) => (
                    <Link
                      key={item.taskId}
                      href={`/projects/${item.projectId}/annotate`}
                      className="flex items-start gap-3 bg-slate-900 border border-amber-500/20 hover:border-amber-500/40 rounded-xl px-4 py-3 transition group"
                    >
                      <AlertCircle className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium group-hover:text-indigo-300 transition truncate">
                          {item.projectTitle}
                        </p>
                        {item.feedback && (
                          <p className="text-xs text-slate-400 mt-0.5 line-clamp-2">
                            Reviewer: &ldquo;{item.feedback}&rdquo;
                          </p>
                        )}
                      </div>
                      <span className="text-[11px] font-semibold text-amber-300 border border-amber-500/30 bg-amber-500/10 px-2 py-1 rounded-lg shrink-0">
                        Fix →
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {reviewerStats && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8 fade-up">
            {[
              { label: 'Pending QA Queue', value: reviewerStats.pendingQA, icon: ShieldCheck, tone: 'text-amber-300' },
              { label: 'Reviewed Today', value: reviewerStats.reviewedToday, icon: CheckCircle2, tone: 'text-emerald-300' },
              {
                label: 'Approval Rate',
                value: reviewerStats.approvalRate === null ? '—' : `${reviewerStats.approvalRate}%`,
                icon: Target,
                tone: reviewerStats.approvalRate === null ? 'text-slate-400' : reviewerStats.approvalRate >= 80 ? 'text-emerald-300' : 'text-amber-300',
              },
              { label: 'Flagged / Escalated', value: reviewerStats.flaggedItems, icon: Flag, tone: 'text-red-300' },
            ].map((k) => (
              <div key={k.label} className="bg-slate-900 border border-white/10 rounded-2xl p-4">
                <k.icon className={`w-4 h-4 ${k.tone} mb-2`} />
                <p className="text-xl font-bold font-mono">{k.value}</p>
                <p className="text-[11px] text-slate-400 mt-0.5">{k.label}</p>
              </div>
            ))}
          </div>
        )}

        <ProjectGrid
          projects={projectList}
          role={role}
          userId={user.id}
          orgId={profile?.org_id}
        />
      </div>
    </AppShell>
  )
}
