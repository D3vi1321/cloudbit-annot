import { Users, Star, CheckCircle2, RotateCcw, Crown } from 'lucide-react'
import type { AnnotatorStat } from '@/lib/annotatorStats'

/** Compact per-annotator quality strip shown at the top of project workspaces. */
export default function AnnotatorStatsBar({ stats, label = 'Annotator Output' }: { stats: AnnotatorStat[]; label?: string }) {
  if (!stats.length) return null

  return (
    <div className="bg-slate-900 border border-white/10 rounded-2xl px-4 py-3 mb-5">
      <div className="flex items-center gap-2 mb-2.5">
        <Users className="w-3.5 h-3.5 text-indigo-400" />
        <span className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold">
          {label} — {stats.length} member{stats.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {stats.map((s) => {
          const goldPct =
            s.goldAttempted > 0 ? Math.round((s.goldCorrect / s.goldAttempted) * 100) : null
          return (
            <div
              key={s.annotatorId}
              className="shrink-0 min-w-[170px] px-3 py-2 rounded-xl bg-white/[0.03] border border-white/10"
            >
              <p className="text-xs font-semibold truncate mb-1.5">{s.name}</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-400">
                <span className="flex items-center gap-1" title="Submissions">
                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  {s.submissions} jobs
                </span>
                <span className="flex items-center gap-1" title="Approved by QA">
                  <Star className="w-3 h-3 text-indigo-400" />
                  {s.approved} approved
                </span>
                {s.rework > 0 && (
                  <span className="flex items-center gap-1 text-amber-300" title="Rework items">
                    <RotateCcw className="w-3 h-3" />
                    {s.rework}
                  </span>
                )}
                {s.avgScore !== null && (
                  <span title="Avg quality score">★ {s.avgScore}</span>
                )}
                {goldPct !== null && (
                  <span
                    className={`flex items-center gap-1 font-semibold ${goldPct >= 80 ? 'text-emerald-300' : goldPct >= 50 ? 'text-amber-300' : 'text-red-300'}`}
                    title={`Gold accuracy ${s.goldCorrect}/${s.goldAttempted}`}
                  >
                    <Crown className="w-3 h-3" />
                    {goldPct}%
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
