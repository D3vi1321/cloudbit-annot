import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import AppShell, { type NavItem } from '@/components/AppShell'
import ProjectGrid from '@/components/ProjectGrid'
import CreateProjectModal from '@/components/CreateProjectModal'
import TeamManagementModal from '@/components/TeamManagementModal'
import { FolderKanban } from 'lucide-react'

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
