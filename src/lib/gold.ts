export interface GoldAnswer {
  labels?: string[]
  winner?: string
}

export interface AnnotationResult {
  labels?: string[]
  winner?: string
  quality_score?: number
  notes?: string
  time_spent_seconds?: number
}

/**
 * Returns true when an annotator's result matches the gold answer.
 * - If gold_answer.labels is set, the annotator's label set must match exactly
 *   (order-insensitive).
 * - If gold_answer.winner is set (LLM pairwise), the annotator's winner must match.
 */
export function goldMatches(result: AnnotationResult | null | undefined, gold: GoldAnswer | null | undefined): boolean {
  if (!gold) return false

  const goldLabels = gold.labels || []
  if (goldLabels.length > 0) {
    const resLabels = result?.labels || []
    const same =
      resLabels.length === goldLabels.length &&
      goldLabels.every((l) => resLabels.includes(l))
    if (!same) return false
  }

  if (gold.winner && result?.winner !== gold.winner) return false

  return true
}
