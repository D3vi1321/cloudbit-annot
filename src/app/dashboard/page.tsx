import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import CreateProjectModal from '@/components/CreateProjectModal'
import UploadTasksModal from '@/components/UploadTasksModal'
import SwitchAccount from '@/components/SwitchAccount'
import { FolderKanban, ListChecks, ShieldCheck, LogOut, Sparkles, Copy, BarChart3 } from 'lucide-react'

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

  const firstProjectId = projects?.[0]?.id

  async function signOut() {
    'use server'
    const supabase = await createClient()
    await supabase.auth.signOut()
    redirect('/login')
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      {/* LEFT SIDEBAR (Role-Based Navigation) */}
      <aside className="w-64 bg-slate-900 border-r border-slate-800 flex flex-col justify-between p-5 shrink-0">
        <div className="space-y-6">
          {/* Brand Header */}
          <div className="flex items-center gap-2.5 pb-4 border-b border-slate-800">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center font-bold text-sm">
              CB
            </div>
            <div>
              <span className="font-bold text-sm block leading-tight">CloudBit Annot</span>
              <span className="text-[11px] text-indigo-400">
                {profile?.organizations?.name || 'Workspace'}
              </span>
            </div>
          </div>

          {/* User Profile & Role Badge */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-3 space-y-2">
            <div>
              <p className="text-xs text-slate-400">Signed in as</p>
              <p className="text-sm font-semibold truncate mt-0.5">
                {profile?.full_name || user.email}
              </p>
            </div>
            <span
              className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold border capitalize ${
                role === 'admin'
                  ? 'bg-indigo-950 text-indigo-300 border-indigo-700'
                  : role === 'reviewer'
                  ? 'bg-amber-950 text-amber-300 border-amber-700'
                  : 'bg-emerald-950 text-emerald-300 border-emerald-700'
              }`}
            >
              Role: {role}
            </span>

            {/* Show Workspace ID to Admin so they can share it with Annotators & Reviewers */}
            {role === 'admin' && profile?.org_id && (
              <div className="pt-2 border-t border-slate-800">
                <p className="text-[10px] text-slate-400 flex items-center gap-1">
                  <Copy className="w-3 h-3" /> Team Invite Workspace ID:
                </p>
                <code className="block text-[10px] text-slate-300 bg-slate-900 p-1.5 rounded mt-1 select-all break-all">
                  {profile.org_id}
                </code>
              </div>
            )}

            <SwitchAccount />
          </div>

          {/* Role-Specific Sidebar Links */}
          <nav className="space-y-1.5 text-sm">
            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-slate-800 text-white font-medium"
            >
              <FolderKanban className="w-4 h-4 text-indigo-400" />
              {role === 'annotator' ? 'My Tasks' : role === 'reviewer' ? 'Review Projects' : 'All Projects'}
            </Link>

            {role === 'annotator' && firstProjectId && (
              <Link
                href={`/projects/${firstProjectId}/annotate`}
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800/60 hover:text-white transition"
              >
                <ListChecks className="w-4 h-4 text-emerald-400" />
                Active Task Queue
              </Link>
            )}

            {(role === 'reviewer' || role === 'admin') && firstProjectId && (
              <Link
                href={`/projects/${firstProjectId}/review`}
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800/60 hover:text-white transition"
              >
                <ShieldCheck className="w-4 h-4 text-amber-400" />
                QA Review Queue
              </Link>
            )}
          </nav>
        </div>

        {/* Sign Out */}
        <form action={signOut} className="pt-4 border-t border-slate-800">
          <button className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-red-950/60 hover:text-red-300 border border-slate-700 rounded-lg transition cursor-pointer">
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </form>
      </aside>

      {/* MAIN WORKSPACE AREA */}
      <main className="flex-1 p-8 overflow-y-auto">
        <div className="max-w-5xl mx-auto">
          <div className="flex items-center justify-between mb-8">
            <div>
              <h1 className="text-2xl font-bold">
                {role === 'admin' && 'Admin Control Center — Projects'}
                {role === 'annotator' && 'Annotator Workspace — Assigned Tasks'}
                {role === 'reviewer' && 'QA Reviewer Hub — Submitted Tasks'}
              </h1>
              <p className="text-sm text-slate-400 mt-1">
                {role === 'admin' && 'Create projects, upload datasets, and export approved data.'}
                {role === 'annotator' && 'Pick a project below to label pending tasks accurately.'}
                {role === 'reviewer' && 'Inspect annotator submissions and approve or reject quality.'}
              </p>
            </div>

            {/* ONLY ADMIN CAN CREATE NEW PROJECTS */}
            {role === 'admin' && <CreateProjectModal orgId={profile?.org_id} userId={user.id} />}
          </div>

          {!projects || projects.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-12 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-indigo-950 border border-indigo-800 flex items-center justify-center mx-auto">
                <Sparkles className="w-6 h-6 text-indigo-400" />
              </div>
              <h2 className="text-lg font-semibold">
                {role === 'admin' ? 'No projects created yet' : 'No tasks assigned yet'}
              </h2>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                {role === 'admin'
                  ? 'Click + New Project to upload your first dataset for your annotators.'
                  : 'Ask your Admin to upload a dataset to this workspace.'}
              </p>
              {role === 'admin' && (
                <div className="pt-2 flex justify-center">
                  <CreateProjectModal orgId={profile?.org_id} userId={user.id} />
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {projects.map((project) => {
                const totalTasks = project.tasks?.length || 0
                const pendingTasks =
                  project.tasks?.filter(
                    (t: { status: string; assigned_to?: string | null }) =>
                      t.status === 'pending' ||
                      (role === 'annotator' && t.status === 'in_progress' && t.assigned_to === user.id)
                  ).length || 0
                const submittedTasks =
                  project.tasks?.filter((t: { status: string }) => t.status === 'submitted').length || 0
                const approvedTasks =
                  project.tasks?.filter((t: { status: string }) => t.status === 'approved').length || 0

                return (
                  <div
                    key={project.id}
                    className="bg-slate-900 border border-slate-800 rounded-xl p-6 flex flex-col justify-between hover:border-slate-700 transition"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <span className="text-xs px-2.5 py-0.5 rounded bg-indigo-950 text-indigo-300 border border-indigo-800">
                          {project.task_type}
                        </span>
                        <span className="text-xs text-slate-400">
                          {role === 'annotator' && `${pendingTasks} pending`}
                          {role === 'reviewer' && `${submittedTasks} waiting for review`}
                          {role === 'admin' && `${approvedTasks} / ${totalTasks} approved`}
                        </span>
                      </div>
                      <h3 className="text-lg font-bold mb-2">{project.title}</h3>
                      <p className="text-sm text-slate-400 line-clamp-2 mb-6">
                        {project.instructions}
                      </p>
                    </div>

                    {/* STRICT ROLE-BASED ACTION BUTTONS */}
                    <div className="flex items-center gap-3 pt-4 border-t border-slate-800">
                      {role === 'annotator' && (
                        <Link
                          href={`/projects/${project.id}/annotate`}
                          className="flex-1 text-center py-2.5 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-sm font-semibold transition"
                        >
                          Start Annotating ({pendingTasks}) →
                        </Link>
                      )}

                      {role === 'reviewer' && (
                        <Link
                          href={`/projects/${project.id}/review`}
                          className="flex-1 text-center py-2.5 bg-amber-600 hover:bg-amber-500 text-black rounded-lg text-sm font-semibold transition"
                        >
                          Review Submissions ({submittedTasks}) →
                        </Link>
                      )}

                      {role === 'admin' && (
                        <>
                          <Link
                            href={`/projects/${project.id}/review`}
                            className="flex-1 text-center py-2.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-sm font-semibold transition"
                          >
                            Manage & Export Data ({approvedTasks}/{totalTasks})
                          </Link>
                          <UploadTasksModal projectId={project.id} projectTitle={project.title} />
                          <Link
                            href={`/projects/${project.id}/analytics`}
                            className="px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition flex items-center gap-1.5"
                          >
                            <BarChart3 className="w-3.5 h-3.5" />
                            Analytics
                          </Link>
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}