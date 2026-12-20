import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import AnnotationWorkspace from '@/components/AnnotationWorkspace'
import AppShell from '@/components/AppShell'
import { getProjectAnnotatorStats } from '@/lib/annotatorStats'

export default async function AnnotatePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')
    // Role Guard: Only annotators can access the labeling screen
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name, org_id, organizations(name)')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'annotator') {
    redirect('/dashboard')
  }

  const { data: project } = await supabase
    .from('projects')
    .select('*')
    .eq('id', id)
    .single()

  if (!project) redirect('/dashboard')

  // 1. Resume this annotator's own locked (in_progress) task, if any
  const { data: myActiveTasks } = await supabase
    .from('tasks')
    .select('*')
    .eq('project_id', id)
    .eq('status', 'in_progress')
    .eq('assigned_to', user.id)
    .order('created_at', { ascending: true })
    .limit(1)

  let currentTask = myActiveTasks?.[0] || null

  // 2. Otherwise atomically claim the oldest pending task via the
  // claim_task() RPC (FOR UPDATE SKIP LOCKED inside one transaction, so two
  // annotators can never lock the same task). Falls back to a conditional
  // UPDATE while the migration hasn't been applied yet.
  if (!currentTask) {
    const { data: claimed, error: claimError } = await supabase.rpc('claim_task', {
      p_project_id: id,
    })

    if (!claimError) {
      currentTask = (claimed as typeof currentTask) || null
    } else if (/not authorized|not assigned/i.test(claimError.message)) {
      // Assignment/RBAC denial — do NOT fall back to the unguarded update path
      currentTask = null
    } else {
      const { data: candidates } = await supabase
        .from('tasks')
        .select('id')
        .eq('project_id', id)
        .eq('status', 'pending')
        .order('created_at', { ascending: true })
        .limit(10)

      for (const candidate of candidates || []) {
        const { data: updated } = await supabase
          .from('tasks')
          .update({ status: 'in_progress', assigned_to: user.id })
          .eq('id', candidate.id)
          .eq('status', 'pending')
          .select()

        if (updated && updated.length > 0) {
          currentTask = updated[0]
          break
        }
      }
    }
  }

  // Skip corrupted/empty tasks (no media, prompt, or responses): release the
  // lock and claim the next pending task so bad rows never block the queue.
  const hasJobContent = (
    p: { media_url?: string; prompt?: string; text?: string; response_a?: string; response_b?: string } | null | undefined
  ) => Boolean(p && (p.media_url || p.prompt || p.text || p.response_a || p.response_b))

  for (let i = 0; i < 10 && currentTask && !hasJobContent(currentTask.payload); i++) {
    await supabase.rpc('release_task', { p_task_id: currentTask.id })
    currentTask = null
    const { data: next } = await supabase.rpc('claim_task', { p_project_id: id })
    currentTask = (next as typeof currentTask) || null
  }
  // Safety net: if the loop ended on another empty task, release it too
  if (currentTask && !hasJobContent(currentTask.payload)) {
    await supabase.rpc('release_task', { p_task_id: currentTask.id })
    currentTask = null
  }

  const teamStats = await getProjectAnnotatorStats(supabase, id)

  // Surface reviewer feedback from a previous rejected attempt
  let priorFeedback: string | null = null
  if (currentTask) {
    const { data: priorAnnotations } = await supabase
      .from('annotations')
      .select('result')
      .eq('task_id', currentTask.id)
      .order('created_at', { ascending: false })
      .limit(1)
    priorFeedback = priorAnnotations?.[0]?.result?.reviewer_notes || null
  }

  return (
    <AppShell
      workspaceName={(profile?.organizations as { name?: string }[] | null)?.[0]?.name}
      orgId={profile?.org_id}
      role="annotator"
      userName={profile?.full_name}
      userEmail={user.email}
      navItems={[
        { href: '/dashboard', label: 'My Tasks', icon: 'dashboard' },
      ]}
      searchPlaceholder="Search projects..."
    >
      <AnnotationWorkspace
        key={currentTask?.id ?? 'empty'}
        project={project}
        task={currentTask}
        annotatorId={user.id}
        priorFeedback={priorFeedback}
        // Annotators only ever see their OWN output — never teammates'.
        teamStats={teamStats.filter((s) => s.annotatorId === user.id)}
      />
    </AppShell>
  )
}