import { supabase } from './supabase'
import { generateId } from './utils'

export interface SyncLogEntry {
  id: string
  timestamp: string
  trigger: 'auto_open' | 'preference_change' | 'manual' | 'session_edit'
  reason?: string      // human-readable description of what triggered the sync
  created: number
  moved: number
  changes: string[]
  undoable?: boolean   // true only on the most recent entry while snapshot exists
}

export async function appendSyncLog(
  userId: string,
  entry: Omit<SyncLogEntry, 'id' | 'timestamp'>
) {
  const { data: existing } = await supabase
    .from('user_preferences')
    .select('preference_value')
    .eq('user_id', userId)
    .eq('preference_key', 'sync_log')
    .single()

  const log = (existing?.preference_value as SyncLogEntry[] | null) ?? []

  // If this new entry is undoable, mark all prior entries as not undoable
  // (the snapshot is overwritten, so only the latest sync can be undone)
  const prior = entry.undoable
    ? log.map(e => ({ ...e, undoable: false }))
    : log

  const newEntry: SyncLogEntry = { id: generateId(), timestamp: new Date().toISOString(), ...entry }
  const updated = [newEntry, ...prior].slice(0, 30) // keep last 30 entries

  await supabase.from('user_preferences').upsert(
    { user_id: userId, preference_type: 'system', preference_key: 'sync_log', preference_value: updated, source: 'explicit' },
    { onConflict: 'user_id,preference_key' }
  )

  return newEntry
}

/**
 * Saves a snapshot of the current workouts table state so the last sync can be undone.
 * Called immediately before any populate-calendar invocation that might move events.
 */
export async function snapshotWorkoutsForUndo(userId: string, planId: string): Promise<void> {
  const { data: workouts } = await supabase
    .from('workouts')
    .select('plan_id, week_number, day_of_week, calendar_event_id, scheduled_date, actual_start_time, duration_minutes')
    .eq('plan_id', planId)

  await supabase.from('user_preferences').upsert(
    {
      user_id: userId,
      preference_type: 'system',
      preference_key: 'sync_undo_snapshot',
      preference_value: workouts ?? [],
      source: 'explicit',
    },
    { onConflict: 'user_id,preference_key' }
  )
}

/**
 * Builds a short, user-facing alert body from a populate-calendar response.
 * Returns null when there is nothing to surface (no changes made).
 * Up to 3 specific change lines are shown; excess is summarised as "+ N more".
 */
export function buildSyncAlertBody(data: {
  created?: number; moved?: number; removed?: number; changes?: string[]
}): string | null {
  const created = data.created ?? 0
  const moved   = data.moved   ?? 0
  const removed = data.removed ?? 0
  const changes = (data.changes ?? []).filter(Boolean)

  if (created === 0 && moved === 0 && removed === 0 && changes.length === 0) return null

  if (changes.length > 0) {
    const shown    = changes.slice(0, 3).map(c => `· ${c}`)
    const overflow = changes.length - 3
    if (overflow > 0) shown.push(`+ ${overflow} more`)
    return shown.join('\n')
  }

  // Fallback: no descriptive changes array, just counts
  const parts: string[] = []
  if (created > 0) parts.push(`${created} workout${created !== 1 ? 's' : ''} added`)
  if (moved   > 0) parts.push(`${moved} rescheduled`)
  if (removed > 0) parts.push(`${removed} removed`)
  return parts.join(', ')
}

export async function getSyncLog(userId: string): Promise<SyncLogEntry[]> {
  const { data } = await supabase
    .from('user_preferences')
    .select('preference_value')
    .eq('user_id', userId)
    .eq('preference_key', 'sync_log')
    .single()
  return (data?.preference_value as SyncLogEntry[] | null) ?? []
}
