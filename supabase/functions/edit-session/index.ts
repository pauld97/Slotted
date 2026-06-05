// Supabase Edge Function — edit-session
// Updates a single session in the plan and patches its Google Calendar event.
// Handles: time change, description change, day change (delete old + create new).

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const DISCIPLINE_COLOR: Record<string, string> = {
  RUN: '10', BIKE: '1', SWIM: '7', STRENGTH: '6', HYROX: '11', BRICK: '3', REST: '8',
}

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

interface EditRequest {
  userId: string
  planId: string
  weekNumber: number
  dayOfWeek: number
  newDayOfWeek?: number
  newStartTime?: string      // "HH:MM" local time
  utcOffsetMinutes?: number  // client's UTC offset: -new Date().getTimezoneOffset() (e.g. -240 for EDT)
  newDescription?: string
  newWorkoutType?: string
  newDurationMinutes?: number
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const body: EditRequest = await req.json()
    const { userId, planId, weekNumber, dayOfWeek } = body

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )

    // Load everything needed
    const [{ data: user }, { data: plan }, { data: workout }] = await Promise.all([
      supabase.from('users').select('google_calendar_refresh_token').eq('id', userId).single(),
      supabase.from('training_plans').select('plan_json').eq('id', planId).single(),
      supabase.from('workouts')
        .select('id, calendar_event_id, scheduled_date, discipline, duration_minutes')
        .eq('plan_id', planId)
        .eq('week_number', weekNumber)
        .eq('day_of_week', dayOfWeek)
        .maybeSingle(),   // maybeSingle: returns null (not error) when 0 rows found
    ])

    if (!plan?.plan_json) return ok({ ok: false, error: 'Plan not found' })

    // Update plan_json
    const planJson = plan.plan_json as {
      weeks: { weekNumber: number; sessions: { dayOfWeek: number; workoutType: string; description: string; durationMinutes: number; calendarTitle: string }[] }[]
    }

    const updatedWeeks = planJson.weeks.map(week => {
      if (week.weekNumber !== weekNumber) return week
      return {
        ...week,
        sessions: week.sessions.map(s => {
          if (s.dayOfWeek !== dayOfWeek) return s
          const newType = body.newWorkoutType ?? s.workoutType
          const newDur  = body.newDurationMinutes ?? s.durationMinutes
          const dur = newDur >= 60
            ? `${Math.floor(newDur / 60)}h${newDur % 60 ? `${newDur % 60}min` : ''}`
            : `${newDur}min`
          const discipline = (s as unknown as { discipline: string }).discipline ?? workout?.discipline ?? 'RUN'
          return {
            ...s,
            dayOfWeek: body.newDayOfWeek ?? s.dayOfWeek,
            workoutType: newType,
            durationMinutes: newDur,
            description: body.newDescription ?? s.description,
            calendarTitle: `${discipline} ${newType} - ${dur}`,
          }
        }),
      }
    })

    await supabase.from('training_plans').update({ plan_json: { ...planJson, weeks: updatedWeeks } }).eq('id', planId)

    if (!user?.google_calendar_refresh_token) {
      return ok({ ok: true, calendarUpdated: false })
    }

    const token = await getAccessToken(user.google_calendar_refresh_token)

    // Compute target date from plan startDate + weekNumber + dayOfWeek (reliable even if workouts table is stale)
    const [py, pm, pd] = ((planJson as unknown as { startDate?: string }).startDate ?? '').split('-').map(Number)
    const planStartMs = Date.UTC(py || 2024, (pm || 1) - 1, pd || 1)
    const weekStartMs = planStartMs + (weekNumber - 1) * 7 * 86400000
    const weekStartDow = new Date(weekStartMs).getUTCDay()
    const diff = (dayOfWeek - weekStartDow + 7) % 7
    const targetDateStr = new Date(weekStartMs + diff * 86400000).toISOString().split('T')[0]

    // Prefer stored calendar_event_id; fall back to searching the calendar by date + Slotted title
    let eventId = workout?.calendar_event_id ?? null
    let existingDate = workout?.scheduled_date ?? targetDateStr

    if (!eventId) {
      const sessionTitle = (planJson as unknown as { weeks: { weekNumber: number; sessions: { dayOfWeek: number; calendarTitle: string }[] }[] })
        .weeks.find(w => w.weekNumber === weekNumber)?.sessions.find(s => s.dayOfWeek === dayOfWeek)?.calendarTitle ?? ''
      const slottedPrefixes = ['RUN ', 'BIKE ', 'SWIM ', 'STRENGTH ', 'HYROX ', 'BRICK ']
      const searchUrl = `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${targetDateStr}T00:00:00Z&timeMax=${targetDateStr}T23:59:59Z&singleEvents=true&maxResults=50`
      const sr = await fetch(searchUrl, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.ok ? r.json() : null).catch(() => null)
      const found = (sr?.items ?? []).find((e: { summary?: string; id: string }) =>
        (sessionTitle && e.summary === sessionTitle) ||
        slottedPrefixes.some(p => (e.summary ?? '').startsWith(p))
      )
      if (found) { eventId = found.id; existingDate = targetDateStr }
    }

    if (!eventId) {
      return ok({ ok: true, calendarUpdated: false, note: 'No calendar event found — sync the plan first' })
    }

    if (body.newDayOfWeek !== undefined && body.newDayOfWeek !== dayOfWeek) {
      // Day changed — fetch existing event first (for duration/time), then delete, then create on new day
      const oldDate = new Date(existingDate + 'T00:00:00Z')
      const dayDiff = body.newDayOfWeek - dayOfWeek
      const newDate = new Date(oldDate.getTime() + dayDiff * 24 * 60 * 60 * 1000)
      const newDateStr = newDate.toISOString().split('T')[0]

      // Fetch BEFORE deleting so we can read the existing start time and duration
      const existingEvent = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
        { headers: { Authorization: `Bearer ${token}` } }
      ).then(r => r.ok ? r.json() : null).catch(() => null)

      // Delete old event
      await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
      })

      const startHour = body.newStartTime?.split(':')[0] ?? existingEvent?.start?.dateTime?.split('T')[1]?.split(':')[0] ?? '07'
      const startMin  = body.newStartTime?.split(':')[1] ?? existingEvent?.start?.dateTime?.split('T')[1]?.split(':')[1] ?? '00'
      const newStartMs = new Date(`${newDateStr}T${startHour}:${startMin}:00Z`).getTime()
      const dur = body.newDurationMinutes ?? workout?.duration_minutes ?? (existingEvent
        ? (new Date(existingEvent.end?.dateTime ?? existingEvent.end?.date).getTime() - new Date(existingEvent.start?.dateTime ?? existingEvent.start?.date).getTime()) / 60000
        : 60)
      const newEndMs = newStartMs + dur * 60000
      const discipline = workout.discipline ?? 'RUN'
      const workoutType = body.newWorkoutType ?? 'Easy'

      const createRes = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: `${discipline} ${workoutType} - ${dur >= 60 ? `${Math.floor(dur / 60)}h${dur % 60 ? `${dur % 60}min` : ''}` : `${dur}min`}`,
          description: body.newDescription ?? existingEvent?.description ?? '',
          start: { dateTime: new Date(newStartMs).toISOString() },
          end:   { dateTime: new Date(newEndMs).toISOString() },
          colorId: DISCIPLINE_COLOR[discipline] ?? '8',
          reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] },
        }),
      })

      const newEvent = createRes.ok ? await createRes.json() : null
      const newEventId = newEvent?.id ?? null

      if (workout?.id) {
        await supabase.from('workouts').update({
          day_of_week: body.newDayOfWeek,
          scheduled_date: newDateStr,
          calendar_event_id: newEventId,
          workout_type: body.newWorkoutType,
          duration_minutes: body.newDurationMinutes,
        }).eq('id', workout.id)
      }

      return ok({ ok: true, calendarUpdated: true, newEventId, newDate: newDateStr })

    } else {
      // Same day — fetch existing event for its current date/duration
      const existingEvent = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
        { headers: { Authorization: `Bearer ${token}` } }
      ).then(r => r.ok ? r.json() : null).catch(() => null)

      const existingStartDT: string = existingEvent?.start?.dateTime
        ?? `${existingDate ?? targetDateStr}T07:00:00Z`
      const datePart = existingStartDT.split('T')[0]
      if (!datePart) return ok({ ok: false, error: 'Could not determine event date' })

      const existingDurMs = (existingEvent?.start?.dateTime && existingEvent?.end?.dateTime)
        ? new Date(existingEvent.end.dateTime).getTime() - new Date(existingEvent.start.dateTime).getTime()
        : null
      const dur = body.newDurationMinutes ?? (existingDurMs ? existingDurMs / 60000 : (workout?.duration_minutes ?? 60))

      const patch: Record<string, unknown> = {}

      if (body.newStartTime) {
        // Client sends utcOffsetMinutes = -new Date().getTimezoneOffset()
        // (e.g. EDT = UTC-4 → getTimezoneOffset()=240 → utcOffsetMinutes=-240)
        // UTC = localMins - utcOffsetMinutes
        const [hStr, mStr] = body.newStartTime.split(':')
        const localHH = parseInt(hStr, 10)
        const localMM = parseInt(mStr, 10)
        const utcOffsetMins = body.utcOffsetMinutes ?? 0
        const dayBaseMs = new Date(`${datePart}T00:00:00Z`).getTime()
        const utcStartMs = dayBaseMs + (localHH * 60 + localMM - utcOffsetMins) * 60000
        patch.start = { dateTime: new Date(utcStartMs).toISOString() }
        patch.end   = { dateTime: new Date(utcStartMs + dur * 60000).toISOString() }
      } else if (body.newDurationMinutes) {
        const newEndMs = new Date(existingStartDT).getTime() + dur * 60000
        patch.end = { dateTime: new Date(newEndMs).toISOString() }
      }

      if (body.newDescription !== undefined) patch.description = body.newDescription
      if (body.newWorkoutType !== undefined) {
        const disc = workout?.discipline ?? 'RUN'
        patch.summary = `${disc} ${body.newWorkoutType} - ${dur >= 60 ? `${Math.floor(dur/60)}h${dur%60?`${dur%60}min`:''}` : `${dur}min`}`
      }

      if (Object.keys(patch).length > 0) {
        const patchRes = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        })
        if (!patchRes.ok) {
          const errBody = await patchRes.text().catch(() => '')
          return ok({ ok: false, error: `Calendar PATCH failed (${patchRes.status}): ${errBody}` })
        }
      }

      if (workout?.id) {
        await supabase.from('workouts').update({
          workout_type: body.newWorkoutType,
          duration_minutes: body.newDurationMinutes,
          actual_start_time: patch.start ? (patch.start as { dateTime: string }).dateTime : undefined,
        }).eq('id', workout.id)
      }

      return ok({ ok: true, calendarUpdated: true })
    }
  } catch (e) {
    console.error('[edit-session] error:', e)
    return ok({ ok: false, error: String(e) })
  }
})
