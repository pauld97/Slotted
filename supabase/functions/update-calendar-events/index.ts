// Supabase Edge Function — update-calendar-events
// Triggered when a preference changes; recalculates and updates all future
// unstarted Google Calendar events for the affected user.
//
// Deploy with: supabase functions deploy update-calendar-events
//
// Runtime: Deno (Supabase Edge Functions)

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

interface UpdateRequest {
  userId: string
  changedPreferenceKey: string
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { userId, changedPreferenceKey }: UpdateRequest = await req.json()

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )

    // 1. Fetch user's Google Calendar tokens
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('google_calendar_token, google_calendar_refresh_token')
      .eq('id', userId)
      .single()

    if (userError || !user?.google_calendar_token) {
      return new Response(
        JSON.stringify({ error: 'No calendar token found for user' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // 2. Fetch all future unstarted workouts with calendar event IDs
    const today = new Date().toISOString().split('T')[0]
    const { data: workouts, error: workoutsError } = await supabase
      .from('workouts')
      .select('id, calendar_event_id, discipline, workout_type, duration_minutes, distance, scheduled_date, day_of_week')
      .eq('completed', false)
      .not('calendar_event_id', 'is', null)
      .gte('scheduled_date', today)
      .in('plan_id', supabase.from('training_plans').select('id').eq('user_id', userId))

    if (workoutsError) throw workoutsError

    // 3. Fetch updated preferences
    const { data: prefs } = await supabase
      .from('user_preferences')
      .select('preference_key, preference_value')
      .eq('user_id', userId)

    console.log(`[update-calendar-events] user=${userId} key=${changedPreferenceKey} affected=${workouts?.length ?? 0} workouts`)

    // TODO (Phase 2): For each affected workout:
    //   a. Delete old Google Calendar event via Calendar API
    //   b. Recalculate optimal time slot using updated prefs + existing calendar events
    //   c. Create new Google Calendar event
    //   d. Update workouts row with new calendar_event_id and scheduled_date
    //
    // This is a placeholder returning the count of workouts that will be updated.

    return new Response(
      JSON.stringify({
        ok: true,
        affectedWorkouts: workouts?.length ?? 0,
        changedPreferenceKey,
        message: 'Calendar sync queued — Phase 2 implementation',
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err) {
    console.error('[update-calendar-events] error:', err)
    return new Response(
      JSON.stringify({ error: String(err) }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
