'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import CreateProjectModal from '@/components/CreateProjectModal'
import UploadTasksModal from '@/components/UploadTasksModal'
import TeamAssignmentModal from '@/components/TeamAssignmentModal'
import { BarChart3, Sparkles } from 'lucide-react'

export interface GridProject {
  id: string
  title: string
  task_type: string
  instructions: string
  tasks?: { id: string; status: string; assigned_to?: string | null }[]
}

function statusCounts(tasks: GridProject['tasks'], role: string, userId: string) {
  const t = tasks || []
  return {
    total: t.length,
    pending: t.filter((x) => x.status === 'pending').length,
    inProgress: t.filter((x) => x.status === 'in_progress').length,
    submitted: t.filter((x) => x.status === 'submitted').length,
    approved: t.filter((x) => x.status === 'approved').length,
    workable:
      role === 'annotator'
        ? t.filter(
            (x) =>
              x.status === 'pending' ||
              (x.status === 'in_progress' && x.assigned_to === userId)
          ).length
        : 0,
  }
}

function ProgressBar({ counts }: { counts: ReturnType<typeof statusCounts> }) {
  const { total, pending, inProgress, submitted, approved } = counts
  if (total === 0) return null
  const seg = (n: number, cls: string) =>
    n > 0 ? (
      <div
        className={`h-full ${cls} transition-all duration-500`}
        style={{ width: `${(n / total) * 100}%` }}
      />
    ) : null
  return (
    <div className="mt-4">
      <div className="h-1.5 rounded-full bg-white/5 overflow-hidden flex">
        {seg(pending, 'bg-slate-500/70')}
        {seg(inProgress, 'bg-blue-400/80')}
        {seg(submitted, 'bg-amber-400/80')}
        {seg(approved, 'bg-emerald-400/80')}
      </div>
      <div className="flex justify-between mt-1.5 text-[10px] text-slate-500">
        <span>{pending} pending</span>
        <span>{submitted} review</span>
        <span className="text-emerald-400/80">{approved} approved</span>
      </div>
    </div>
  )
}

export default function ProjectGrid({
  projects,
  role,
  userId,
  orgId,
}: {
  projects: GridProject[]
  role: 'admin' | 'reviewer' | 'annotator'
  userId: string
  orgId?: string
}) {
  const [query, setQuery] = useState('')

  useEffect(() => {
    const handler = (e: Event) => setQuery((e as CustomEvent<string>).detail || '')
    window.addEventListener('cb:search', handler)
    return () => window.removeEventListener('cb:search', handler)
  }, [])

  const q = query.trim().toLowerCase()
  const filtered = q
    ? projects.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.task_type.toLowerCase().includes(q) ||
          (p.instructions || '').toLowerCase().includes(q)
      )
    : projects

  if (projects.length === 0) {
    return (
      <div className="bg-slate-900 border border-white/10 rounded-2xl p-12 text-center space-y-4 fade-up">
        <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center mx-auto">
          <Sparkles className="w-7 h-7 text-indigo-400" />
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
            <CreateProjectModal orgId={orgId} userId={userId} />
          </div>
        )}
      </div>
    )
  }

  if (filtered.length === 0) {
    return (
      <div className="bg-slate-900 border border-white/10 rounded-2xl p-10 text-center text-sm text-slate-400 fade-up">
        No projects match &ldquo;{query}&rdquo;
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
      {filtered.map((project, i) => {
        const c = statusCounts(project.tasks, role, userId)
        return (
          <div
            key={project.id}
            className="bg-slate-900 border border-white/10 rounded-2xl p-5 flex flex-col justify-between fade-up transition-all duration-300 hover:border-indigo-500/40 hover:shadow-lg hover:shadow-indigo-500/5 hover:-translate-y-0.5"
            style={{ animationDelay: `${i * 40}ms` }}
          >
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-[11px] px-2.5 py-1 rounded-md bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 font-medium capitalize">
                  {project.task_type.replace(/_/g, ' ')}
                </span>
                <span
                  className={`flex items-center gap-1.5 text-[11px] font-medium ${
                    role === 'annotator' && c.workable > 0
                      ? 'text-emerald-300'
                      : role === 'reviewer' && c.submitted > 0
                      ? 'text-amber-300'
                      : 'text-slate-400'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      role === 'annotator' && c.workable > 0
                        ? 'bg-emerald-400 pulse-dot'
                        : role === 'reviewer' && c.submitted > 0
                        ? 'bg-amber-400 pulse-dot'
                        : 'bg-slate-500'
                    }`}
                  />
                  {role === 'annotator' &&
                    (c.workable > 0 ? `${c.workable} in queue` : 'Queue empty')}
                  {role === 'reviewer' &&
                    (c.submitted > 0 ? `${c.submitted} awaiting QA` : 'QA clear')}
                  {role === 'admin' && `${c.approved}/${c.total} approved`}
                </span>
              </div>
              <h3 className="text-base font-bold mb-1.5 truncate">{project.title}</h3>
              <p className="text-xs text-slate-400 line-clamp-2 mb-4 min-h-[2rem]">
                {project.instructions}
              </p>
              <ProgressBar counts={c} />
            </div>

            <div className="flex items-center gap-2 pt-4 mt-4 border-t border-white/10">
              {role === 'annotator' && (
                <Link
                  href={`/projects/${project.id}/annotate`}
                  className="flex-1 text-center py-2.5 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 rounded-lg text-xs font-semibold transition shadow-lg shadow-emerald-950/40"
                >
                  Start Annotating ({c.workable}) →
                </Link>
              )}

              {role === 'reviewer' && (
                <Link
                  href={`/projects/${project.id}/review`}
                  className="flex-1 text-center py-2.5 bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-black rounded-lg text-xs font-semibold transition shadow-lg shadow-amber-950/40"
                >
                  Review Queue ({c.submitted}) →
                </Link>
              )}

              {role === 'admin' && (
                <>
                  <Link
                    href={`/projects/${project.id}/review`}
                    className="flex-1 text-center py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 rounded-lg text-xs font-semibold transition shadow-lg shadow-indigo-950/50"
                  >
                    Manage & Export
                  </Link>
                  <UploadTasksModal projectId={project.id} projectTitle={project.title} />
                  <TeamAssignmentModal projectId={project.id} projectTitle={project.title} orgId={orgId} />
                  <Link
                    href={`/projects/${project.id}/analytics`}
                    title="Team Analytics"
                    className="px-2.5 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition"
                  >
                    <BarChart3 className="w-4 h-4 text-cyan-400" />
                  </Link>
                </>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}