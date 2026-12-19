import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import QAQueueWorkspace from '@/components/QAQueueWorkspace'
import AppShell from '@/components/AppShell'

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
      />
    </AppShell>
  )
}