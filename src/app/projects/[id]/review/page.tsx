import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import QAQueueWorkspace from '@/components/QAQueueWorkspace'
import AppShell from '@/components/AppShell'
import { getProjectAnnotatorStats } from '@/lib/annotatorStats'

export default async function ReviewPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  // Role Guard: Only reviewers and admins can access the QA queue
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name, org_id, organizations(name)')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'reviewer' && profile?.role !== 'admin') {
    redirect('/dashboard')
  }

  const { data: project } = await supabase
    .from('projects')
    .select('*')
    .eq('id', id)
    .single()

  if (!project) redirect('/dashboard')

  // Fetch all tasks along with their annotations
  const { data: tasks } = await supabase
    .from('tasks')
    .select('*, annotations(*)')
    .eq('project_id', id)
    .order('created_at', { ascending: true })

  // Activity sessions per task — flags + verified active time for reviewers
  const taskIds = (tasks || []).map((t) => t.id)
  const { data: sessions } = taskIds.length
    ? await supabase
        .from('task_sessions')
        .select('task_id, annotator_id, active_seconds, status, flag_reason')
        .in('task_id', taskIds)
    : { data: [] }

  const teamStats = await getProjectAnnotatorStats(supabase, id)

  const sessionsByTask = new Map<
    string,
    { activeSeconds: number; flagged: boolean; timedOut: boolean; flagReason: string | null }
  >()
  for (const s of sessions || []) {
    const cur = sessionsByTask.get(s.task_id) || {
      activeSeconds: 0,
      flagged: false,
      timedOut: false,
      flagReason: null,
    }
    cur.activeSeconds += s.active_seconds || 0
    if (s.status === 'flagged_script') {
      cur.flagged = true
      cur.flagReason = s.flag_reason
    }
    if (s.status === 'timed_out') cur.timedOut = true
    sessionsByTask.set(s.task_id, cur)
  }

  return (
    <AppShell
      workspaceName={(profile?.organizations as { name?: string }[] | null)?.[0]?.name}
      orgId={profile?.org_id}
      role={profile?.role === 'admin' ? 'admin' : 'reviewer'}
      userName={profile?.full_name}
      userEmail={user.email}
      navItems={[
        { href: '/dashboard', label: 'All Projects', icon: 'dashboard' },
      ]}
      searchPlaceholder="Search projects..."
    >
      <QAQueueWorkspace
        project={project}
        tasks={tasks || []}
        reviewerId={user.id}
        sessionsByTask={Object.fromEntries(sessionsByTask)}
        teamStats={teamStats}
      />
    </AppShell>
  )
}