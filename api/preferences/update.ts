// Vercel API route — POST /api/preferences/update
// Saves a preference change and triggers background calendar re-sync.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createClient } from '@supabase/supabase-js'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const authHeader = req.headers.authorization
  if (!authHeader) return res.status(401).json({ error: 'Unauthorized' })

  const supabase = createClient(
    process.env.VITE_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )

  const { data: { user }, error: authError } = await supabase.auth.getUser(
    authHeader.replace('Bearer ', '')
  )
  if (authError || !user) return res.status(401).json({ error: 'Unauthorized' })

  const { preferenceKey, preferenceValue, preferenceType } = req.body as {
    preferenceKey: string
    preferenceValue: unknown
    preferenceType: string
  }

  // 1. Update preference
  const { error: prefError } = await supabase
    .from('user_preferences')
    .upsert(
      {
        user_id: user.id,
        preference_type: preferenceType,
        preference_key: preferenceKey,
        preference_value: preferenceValue,
        source: 'explicit',
      },
      { onConflict: 'user_id,preference_key' }
    )

  if (prefError) return res.status(500).json({ error: prefError.message })

  // 2. Trigger background calendar re-sync (non-blocking)
  const supabaseUrl = process.env.VITE_SUPABASE_URL!
  fetch(`${supabaseUrl}/functions/v1/update-calendar-events`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({ userId: user.id, changedPreferenceKey: preferenceKey }),
  }).catch((err) => console.error('[preferences/update] edge fn trigger failed:', err))

  return res.status(200).json({ ok: true })
}
