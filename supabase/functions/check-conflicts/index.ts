// Supabase Edge Function — check-conflicts
// On app open: reads Google Calendar events for the next 4 weeks,
// finds user events that overlap with scheduled Slotted workouts,
// and returns conflicts for the dashboard to display.
//
// If the user has auto-sync on, the dashboard also calls populate-calendar
// to reschedule the conflicted sessions automatically.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const SLOTTED_PREFIXES = ['RUN ', 'BIKE ', 'SWIM ', 'STRENGTH ', 'HYROX ', 'BRICK ']

function ok(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

async function getAccessToken(refresh: string): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: Deno.env.get('GOOGLE_CLIENT_ID') ?? '',
      client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET') ?? '',
      refresh_token: refresh,
    }).toString(),
  })
  const json = await res.json()
  if (!res.ok || !json.access_token) throw new Error(`Token refresh: ${JSON.stringify(json)}`)
  return json.access_token as string
}

interface CalEvent {
  id: string
  summary: string
  start: string   // ISO string
  end: string
  isSlotted: boolean
}

async function listEvents(token: string, timeMin: string, timeMax: string): Promise<CalEvent[]> {
  const events: CalEvent[] = []
  let pageToken: string | undefined

  do {
    const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events')
    url.searchParams.set('timeMin', timeMin)
    url.searchParams.set('timeMax', timeMax)
    url.searchParams.set('maxResults', '2500')
    url.searchParams.set('singleEvents', 'true')
    url.searchParams.set('orderBy', 'startTime')
    if (pageToken) url.searchParams.set('pageToken', pageToken)

    const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) break
    const json = await res.json()

    for (const e of (json.items ?? []) as { id: string; summary?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; status?: string }[]) {
      if (e.status === 'cancelled') continue
      const startStr = e.start?.dateTime ?? e.start?.date ?? ''
      const endStr   = e.end?.dateTime   ?? e.end?.date   ?? ''
      if (!startStr || !endStr) continue

      events.push({
        id: e.id,
        summary: e.summary ?? '(no title)',
        start: startStr,
        end: endStr,
        isSlotted: SLOTTED_PREFIXES.some(p => (e.summary ?? '').startsWith(p)),
      })
    }
    pageToken = json.nextPageToken
  } while (pageToken)

  return events
}

export interface Conflict {
  workoutEventId: string
  workoutTitle: string
  workoutStart: string
  workoutEnd: string
  conflictingTitle: string
  conflictingStart: string
  conflictingEnd: string
  date: string
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { userId, planEndDate } = await req.json() as { userId: string; planEndDate?: string }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )

    const { data: user } = await supabase
      .from('users')
      .select('google_calendar_refresh_token')
      .eq('id', userId)
      .single()

    if (!user?.google_calendar_refresh_token) {
      return ok({ ok: true, conflicts: [] })
    }

    let token: string
    try {
      token = await getAccessToken(user.google_calendar_refresh_token)
    } catch {
      return ok({ ok: true, conflicts: [], warning: 'Could not refresh token' })
    }

    // Look from today through the full plan duration (or race date)
    const now = new Date()
    const timeMin = now.toISOString()
    const timeMax = planEndDate
      ? new Date(planEndDate).toISOString()
      : new Date(now.getTime() + 28 * 24 * 60 * 60 * 1000).toISOString()

    // check-conflicts is now only called in manual mode (auto-sync OFF)
    // It does a full scan — populate-calendar handles incremental sync in auto mode
    const allEvents = await listEvents(token, timeMin, timeMax)
    const slottedEvents  = allEvents.filter(e => e.isSlotted)
    const userEvents     = allEvents.filter(e => !e.isSlotted)

    // Find overlaps between Slotted workouts and user events
    const conflicts: Conflict[] = []

    for (const workout of slottedEvents) {
      const wStart = new Date(workout.start).getTime()
      const wEnd   = new Date(workout.end).getTime()

      for (const userEv of userEvents) {
        const uStart = new Date(userEv.start).getTime()
        const uEnd   = new Date(userEv.end).getTime()

        if (wEnd > uStart && wStart < uEnd) {
          conflicts.push({
            workoutEventId:   workout.id,
            workoutTitle:     workout.summary,
            workoutStart:     workout.start,
            workoutEnd:       workout.end,
            conflictingTitle: userEv.summary,
            conflictingStart: userEv.start,
            conflictingEnd:   userEv.end,
            date:             workout.start.slice(0, 10),
          })
        }
      }
    }

    console.log(
      `[check-conflicts] user=${userId} total=${allEvents.length} slotted=${slottedEvents.length} user=${userEvents.length} conflicts=${conflicts.length}`
    )
    return ok({ ok: true, conflicts, _debug: { total: allEvents.length, slotted: slottedEvents.length, userEvents: userEvents.length } })
  } catch (e) {
    console.error('[check-conflicts] error:', e)
    return ok({ ok: true, conflicts: [], warning: String(e) })
  }
})
