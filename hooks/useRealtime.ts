import { useEffect } from 'react'
import { supabase } from '../lib/supabase'
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import type { Workout, PreferenceSuggestion } from '../types'

export function useWorkoutRealtime(
  userId: string | undefined,
  onUpdate: (payload: RealtimePostgresChangesPayload<Workout>) => void
) {
  useEffect(() => {
    if (!userId) return
    const channel = supabase
      .channel(`workouts:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'workouts' },
        (p) => onUpdate(p as RealtimePostgresChangesPayload<Workout>))
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [userId, onUpdate])
}

export function useSuggestionRealtime(
  userId: string | undefined,
  onNew: (s: PreferenceSuggestion) => void
) {
  useEffect(() => {
    if (!userId) return
    const channel = supabase
      .channel(`suggestions:${userId}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'preference_suggestions', filter: `user_id=eq.${userId}` },
        (p) => onNew(p.new as PreferenceSuggestion))
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [userId, onNew])
}
