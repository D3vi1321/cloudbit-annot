import type { SupabaseClient } from '@supabase/supabase-js'
import { goldMatches, type AnnotationResult, type GoldAnswer } from '@/lib/gold'

export interface AnnotatorStat {
  annotatorId: string
  name: string
  submissions: number
  approved: number
  rework: number
  avgScore: number | null
  goldAttempted: number
  goldCorrect: number
}

/**
 * Per-annotator quality stats for one project:
 * submissions, QA approvals, rework count, avg self-score, gold accuracy.
 */
export async function getProjectAnnotatorStats(
  supabase: SupabaseClient,
  projectId: string
): Promise<AnnotatorStat[]> {
  const { data: tasks } = await supabase
    .from('tasks')
    .select('id, status, is_gold, gold_answer, assigned_to')
    .eq('project_id', projectId)

  const taskRows = tasks || []
  const taskIds = taskRows.map((t) => t.id)
  if (taskIds.length === 0) return []

  const { data: annotations } = await supabase
    .from('annotations')
    .select('task_id, annotator_id, result')
    .in('task_id', taskIds)

  const annRows = (annotations || []) as {
    task_id: string
    annotator_id: string
    result: AnnotationResult & { reviewer_notes?: string }
  }[]
  if (annRows.length === 0) return []

  const annotatorIds = [...new Set(annRows.map((a) => a.annotator_id))]
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, full_name')
    .in('id', annotatorIds)

  const nameById = new Map((profiles || []).map((p) => [p.id, p.full_name]))
  const taskById = new Map(taskRows.map((t) => [t.id, t]))

  const stats = new Map<
    string,
    { submissions: number; scoreSum: number; scoreN: number; goldA: number; goldC: number }
  >()

  for (const ann of annRows) {
    const s = stats.get(ann.annotator_id) || {
      submissions: 0, scoreSum: 0, scoreN: 0, goldA: 0, goldC: 0,
    }
    s.submissions += 1
    const score = ann.result?.quality_score
    if (typeof score === 'number' && score > 0) {
      s.scoreSum += score
      s.scoreN += 1
    }
    const task = taskById.get(ann.task_id) as
      | { is_gold?: boolean | null; gold_answer?: GoldAnswer | null }
      | undefined
    if (task?.is_gold && task.gold_answer) {
      s.goldA += 1
      if (goldMatches(ann.result, task.gold_answer)) s.goldC += 1
    }
    stats.set(ann.annotator_id, s)
  }

  return [...stats.entries()]
    .map(([annotatorId, s]) => {
      const myTasks = taskRows.filter((t) => t.assigned_to === annotatorId)
      return {
        annotatorId,
        name: nameById.get(annotatorId) || 'Annotator',
        submissions: s.submissions,
        approved: myTasks.filter((t) => t.status === 'approved').length,
        rework: annRows.filter(
          (a) => a.annotator_id === annotatorId && a.result?.reviewer_notes
        ).length,
        avgScore: s.scoreN > 0 ? Math.round((s.scoreSum / s.scoreN) * 10) / 10 : null,
        goldAttempted: s.goldA,
        goldCorrect: s.goldC,
      }
    })
    .sort((a, b) => b.submissions - a.submissions)
}
