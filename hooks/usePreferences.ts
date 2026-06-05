import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import type { UserPreference } from '../types'

export function usePreferences(userId: string | undefined) {
  const [preferences, setPreferences] = useState<UserPreference[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!userId) return
    fetchPreferences()
  }, [userId])

  async function fetchPreferences() {
    const { data, error } = await supabase
      .from('user_preferences')
      .select('*')
      .eq('user_id', userId)
    if (!error && data) setPreferences(data)
    setLoading(false)
  }

  const upsertPreference = useCallback(
    async (key: string, value: unknown, type: string, source: 'explicit' | 'implicit' = 'explicit') => {
      if (!userId) return
      const { data, error } = await supabase
        .from('user_preferences')
        .upsert(
          { user_id: userId, preference_type: type, preference_key: key, preference_value: value, source },
          { onConflict: 'user_id,preference_key' }
        )
        .select()
        .single()
      if (!error && data) {
        setPreferences((prev) => {
          const idx = prev.findIndex((p) => p.preference_key === key)
          if (idx >= 0) { const next = [...prev]; next[idx] = data; return next }
          return [...prev, data]
        })
      }
      return { error }
    },
    [userId]
  )

  function getPreference<T>(key: string, fallback: T): T {
    const pref = preferences.find((p) => p.preference_key === key)
    return pref ? (pref.preference_value as T) : fallback
  }

  return { preferences, loading, upsertPreference, getPreference }
}
