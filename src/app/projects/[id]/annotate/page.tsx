import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import AnnotationWorkspace from '@/components/AnnotationWorkspace'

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
    .select('role')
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

  return (
    <AnnotationWorkspace
      key={currentTask?.id ?? 'empty'}
      project={project}
      task={currentTask}
      annotatorId={user.id}
    />
  )
}