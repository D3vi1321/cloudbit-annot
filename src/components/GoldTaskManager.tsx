'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { Star, Check } from 'lucide-react'
import type { GoldAnswer } from '@/lib/gold'

interface GoldTask {
  id: string
  status: string
  is_gold: boolean | null
  gold_answer: GoldAnswer | null
  payload: Record<string, unknown>
}

const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-white/5 text-slate-300 border-white/10',
  in_progress: 'bg-blue-500/10 text-blue-300 border-blue-500/30',
  submitted: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
  approved: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  rejected: 'bg-red-500/10 text-red-300 border-red-500/30',
}

function taskPreview(payload: Record<string, unknown>): string {
  const p = payload as { file_name?: string; prompt?: string; text?: string; media_url?: string }
  return p.file_name || p.prompt || p.text || p.media_url || 'Untitled task'
}

function GoldTaskCard({
  task,
  labelOptions,
  isPairwise,
}: {
  task: GoldTask
  labelOptions: string[]
  isPairwise: boolean
}) {
  const supabase = createClient()
  const router = useRouter()
  const [isGold, setIsGold] = useState(Boolean(task.is_gold))
  const [labelsInput, setLabelsInput] = useState((task.gold_answer?.labels || []).join(', '))
  const [winner, setWinner] = useState(task.gold_answer?.winner || '')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSave() {
    setSaving(true)
    setError(null)
    setSaved(false)

    const goldAnswer: GoldAnswer = {
      labels: labelsInput.split(',').map((l) => l.trim()).filter(Boolean),
      ...(isPairwise && winner ? { winner } : {}),
    }

    const { error: updateError } = await supabase
      .from('tasks')
      .update({
        is_gold: isGold,
        gold_answer:
          isGold && ((goldAnswer.labels?.length ?? 0) > 0 || goldAnswer.winner)
            ? goldAnswer
            : null,
      })
      .eq('id', task.id)

    setSaving(false)
    if (updateError) {
      setError(updateError.message)
    } else {
      setSaved(true)
      router.refresh()
    }
  }

  return (
    <div className="bg-slate-900 border border-white/10 rounded-xl p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-slate-200 truncate">{taskPreview(task.payload)}</p>
          <span
            className={`inline-block mt-1.5 px-2 py-0.5 rounded text-[10px] font-semibold border uppercase ${
              STATUS_STYLES[task.status] || STATUS_STYLES.pending
            }`}
          >
            {task.status.replace('_', ' ')}
          </span>
        </div>
        <label className="flex items-center gap-2 cursor-pointer shrink-0">
          <input
            type="checkbox"
            checked={isGold}
            onChange={(e) => setIsGold(e.target.checked)}
            className="accent-amber-400 w-4 h-4"
          />
          <span className="flex items-center gap-1 text-xs font-medium text-amber-300">
            <Star className="w-3.5 h-3.5" /> Gold
          </span>
        </label>
      </div>

      {isGold && (
        <div className="space-y-3 pt-1 border-t border-white/10">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Expected Labels (comma separated){labelOptions.length > 0 ? ` — options: ${labelOptions.join(', ')}` : ''}
            </label>
            <input
              type="text"
              value={labelsInput}
              onChange={(e) => setLabelsInput(e.target.value)}
              placeholder="e.g., Approved"
              className="w-full px-3 py-1.5 bg-white/5 border border-white/10 rounded-lg text-xs focus:outline-none focus:border-indigo-500/60 transition"
            />
          </div>

          {isPairwise && (
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Expected Winner
              </label>
              <select
                value={winner}
                onChange={(e) => setWinner(e.target.value)}
                className="w-full px-3 py-1.5 bg-white/5 border border-white/10 rounded-lg text-xs focus:outline-none focus:border-indigo-500/60 transition"
              >
                <option value="">Any / not scored</option>
                <option value="response_a">Response A</option>
                <option value="response_b">Response B</option>
                <option value="tie">Tie</option>
              </select>
            </div>
          )}

          {error && <p className="text-xs text-red-400">{error}</p>}

          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 disabled:opacity-50 text-black rounded-lg text-xs font-semibold transition shadow-lg shadow-amber-500/20"
          >
            {saved ? <Check className="w-3.5 h-3.5" /> : null}
            {saving ? 'Saving...' : saved ? 'Saved' : 'Save Gold Answer'}
          </button>
        </div>
      )}
    </div>
  )
}

export default function GoldTaskManager({
  tasks,
  labelOptions,
  isPairwise,
}: {
  tasks: GoldTask[]
  labelOptions: string[]
  isPairwise: boolean
}) {
  const [showAll, setShowAll] = useState(false)
  const goldTasks = tasks.filter((t) => t.is_gold)
  const visible = showAll ? tasks : tasks.slice(0, 12)

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs text-slate-400">
          {goldTasks.length} of {tasks.length} tasks marked as gold
        </p>
        {tasks.length > 12 && (
          <button
            onClick={() => setShowAll(!showAll)}
            className="text-xs text-indigo-400 hover:underline"
          >
            {showAll ? 'Show fewer' : `Show all ${tasks.length} tasks`}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {visible.map((task) => (
          <GoldTaskCard
            key={task.id}
            task={task}
            labelOptions={labelOptions}
            isPairwise={isPairwise}
          />
        ))}
      </div>
    </div>
  )
}
