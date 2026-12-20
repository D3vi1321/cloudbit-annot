import { createClient } from '@/lib/supabase/client'

type SupabaseClient = ReturnType<typeof createClient>

/**
 * Uploads files to the `datasets` storage bucket and/or parses pasted
 * JSON/URLs/prompts into task payloads. Shared by project creation and
 * appending tasks to an existing project.
 */
export async function ingestTaskPayloads(
  supabase: SupabaseClient,
  options: {
    projectId: string
    files?: FileList | null
    rawInput?: string
  }
): Promise<Record<string, unknown>[]> {
  const { projectId, files, rawInput = '' } = options
  const taskPayloads: Record<string, unknown>[] = []

  // 1. Handle Uploaded Media Files (Images / Videos / Audio)
  if (files && files.length > 0) {
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      const cleanName = `${projectId}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`

      const { error: uploadError } = await supabase.storage
        .from('datasets')
        .upload(cleanName, file, { upsert: true })

      if (uploadError) throw new Error(`File upload failed (${file.name}): ${uploadError.message}`)

      const { data: publicUrlData } = supabase.storage
        .from('datasets')
        .getPublicUrl(cleanName)

      taskPayloads.push({
        media_url: publicUrlData.publicUrl,
        file_name: file.name,
        mime_type: file.type,
      })
    }
  }

  // 2. Handle Pasted JSON or Line-by-Line Prompts/URLs
  if (rawInput.trim()) {
    try {
      const parsed = JSON.parse(rawInput)
      if (Array.isArray(parsed)) {
        taskPayloads.push(...parsed)
      }
    } catch {
      const lines = rawInput
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)

      lines.forEach((line) => {
        if (line.startsWith('http')) {
          taskPayloads.push({ media_url: line, file_name: line.split('/').pop() })
        } else {
          taskPayloads.push({ prompt: line, text: line })
        }
      })
    }
  }

  if (taskPayloads.length === 0) {
    throw new Error('Please upload at least one image/video/audio file or enter text/JSON tasks.')
  }

  return taskPayloads
}

/** Inserts pending task rows for a project. Returns the number of tasks created. */
export async function insertTasks(
  supabase: SupabaseClient,
  projectId: string,
  taskPayloads: Record<string, unknown>[],
  clientName?: string | null
): Promise<void> {
  const taskRows = taskPayloads.map((payload) => ({
    project_id: projectId,
    payload,
    status: 'pending',
    client_name: clientName || null,
  }))

  const { error: tasksError } = await supabase.from('tasks').insert(taskRows)
  if (tasksError) throw new Error(`Tasks insert failed: ${tasksError.message}`)
}
