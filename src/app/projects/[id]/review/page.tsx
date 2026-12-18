import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import QAQueueWorkspace from '@/components/QAQueueWorkspace'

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
    .select('role')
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

  return (
    <QAQueueWorkspace
      project={project}
      tasks={tasks || []}
      reviewerId={user.id}
    />
  )
}