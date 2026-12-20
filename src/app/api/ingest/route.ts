import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const FIELD_KEYS = ['prompt_field', 'media_url_field', 'response_a_field', 'response_b_field', 'text_field'] as const

/**
 * Server-side ingestion endpoint for the External Connector flow.
 * Fetches a remote JSON dataset (REST API) and maps its fields into
 * CloudBit task payloads. Runs only for authenticated admins — any
 * upstream credentials stay on the server, never in the client bundle.
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin') {
    return NextResponse.json({ error: 'Admin role required' }, { status: 403 })
  }

  let body: { url?: string; mapping?: Record<string, string>; limit?: number }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const url = body.url?.trim()
  if (!url || !/^https?:\/\//i.test(url)) {
    return NextResponse.json({ error: 'A valid http(s) endpoint URL is required' }, { status: 400 })
  }

  const mapping = body.mapping || {}
  for (const k of FIELD_KEYS) {
    if (mapping[k] !== undefined && typeof mapping[k] !== 'string') {
      return NextResponse.json({ error: `Mapping field ${k} must be a string` }, { status: 400 })
    }
  }

  const limit = Math.min(Math.max(body.limit ?? 500, 1), 2000)

  let rows: unknown
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
      cache: 'no-store',
    })
    if (!res.ok) {
      return NextResponse.json({ error: `Upstream returned HTTP ${res.status}` }, { status: 502 })
    }
    rows = await res.json()
  } catch (err) {
    return NextResponse.json(
      { error: `Fetch failed: ${err instanceof Error ? err.message : 'unknown error'}` },
      { status: 502 }
    )
  }

  // Accept a bare array or common envelope shapes ({data:[]}, {items:[]}, {results:[]})
  let list: unknown[] = []
  if (Array.isArray(rows)) list = rows
  else if (rows && typeof rows === 'object') {
    const obj = rows as Record<string, unknown>
    for (const key of ['data', 'items', 'results', 'rows', 'tasks']) {
      if (Array.isArray(obj[key])) {
        list = obj[key] as unknown[]
        break
      }
    }
  }
  if (list.length === 0) {
    return NextResponse.json({ error: 'Endpoint did not return a JSON array of records' }, { status: 422 })
  }

  const pick = (row: Record<string, unknown>, field?: string) =>
    field ? row[field] : undefined

  const payloads = list.slice(0, limit).map((row) => {
    const r = (row && typeof row === 'object' ? row : { value: row }) as Record<string, unknown>
    const payload: Record<string, unknown> = {}
    const prompt = pick(r, mapping.prompt_field) ?? pick(r, mapping.text_field)
    const media = pick(r, mapping.media_url_field)
    const text = pick(r, mapping.text_field)
    const ra = pick(r, mapping.response_a_field)
    const rb = pick(r, mapping.response_b_field)

    if (prompt !== undefined) payload.prompt = prompt
    if (text !== undefined) payload.text = text
    if (media !== undefined) payload.media_url = media
    if (ra !== undefined) payload.response_a = ra
    if (rb !== undefined) payload.response_b = rb

    // Preserve unmapped fields under `extra` for debugging/future use
    const mapped = new Set(Object.values(mapping).filter(Boolean))
    const extra = Object.fromEntries(
      Object.entries(r).filter(([k]) => !mapped.has(k))
    )
    if (Object.keys(extra).length > 0) payload.extra = extra

    return payload
  })

  return NextResponse.json({ payloads, fetched: list.length, ingested: payloads.length })
}
