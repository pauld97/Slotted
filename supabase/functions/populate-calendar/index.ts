// Supabase Edge Function — populate-calendar (v4 — computeSync architecture)
//
// Pure scheduling logic lives in _lib.ts (testable, no Deno deps).
// This file handles: auth, DB I/O, Google Calendar API calls, HTTP server.

import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  computeSync,
  type PlanJson,
  type RawEvent,
} from './_lib.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const DISCIPLINE_COLOR: Record<string, string> = {
  RUN: '10', BIKE: '1', SWIM: '7', STRENGTH: '6', HYROX: '11', BRICK: '3', REST: '8',
}
const SLOTTED_PREFIXES = ['RUN ', 'BIKE ', 'SWIM ', 'STRENGTH ', 'HYROX ', 'BRICK ', 'Race Day']

function ok(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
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

async function listAllEvents(token: string, timeMin: string, timeMax: string, syncToken?: string): Promise<{ events: RawEvent[]; nextSyncToken: string | null }> {
  const events: RawEvent[] = []
  let pageToken: string | undefined
  let nextSyncToken: string | null = null
  let isFirstPage = true

  do {
    const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events')
    if (syncToken && isFirstPage) {
      url.searchParams.set('syncToken', syncToken)
    } else {
      url.searchParams.set('timeMin', timeMin)
      url.searchParams.set('timeMax', timeMax)
      url.searchParams.set('singleEvents', 'true')
    }
    url.searchParams.set('maxResults', '2500')
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    isFirstPage = false

    const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` } })
    if (res.status === 410) return listAllEvents(token, timeMin, timeMax)
    if (!res.ok) { console.warn('listAllEvents error:', res.status); break }
    const json = await res.json()
    nextSyncToken = json.nextSyncToken ?? null

    for (const e of (json.items ?? []) as { id: string; summary?: string; description?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; status?: string }[]) {
      if (e.status === 'cancelled') continue
      const startStr = e.start?.dateTime ?? e.start?.date ?? ''
      const endStr   = e.end?.dateTime   ?? e.end?.date   ?? ''
      if (!startStr) continue
      const isAllDay = !e.start?.dateTime
      const startMs  = isAllDay ? new Date(startStr + 'T00:00:00Z').getTime() : new Date(startStr).getTime()
      const endMs    = isAllDay ? new Date(endStr   + 'T00:00:00Z').getTime() : new Date(endStr).getTime()
      // Detect Slotted events by title prefix OR by the branded description we inject.
      // The description check catches events created with unusual title formats (e.g. from
      // older app versions or manual edits) that the prefix check would miss.
      const isByPrefix = SLOTTED_PREFIXES.some(p => (e.summary ?? '').startsWith(p))
      const isByDesc   = (e.description ?? '').startsWith('Slotted · ')
      events.push({
        id: e.id, summary: e.summary ?? '', startMs, endMs,
        dateStr: startStr.slice(0, 10),
        isSlotted: isByPrefix || isByDesc,
        isAllDay,
      })
    }
    pageToken = json.nextPageToken
  } while (pageToken)

  return { events, nextSyncToken }
}

async function createCalEvent(
  token: string,
  session: { calendarTitle: string; description: string; discipline: string; durationMinutes: number },
  start: Date,
): Promise<string | null> {
  const end = new Date(start.getTime() + session.durationMinutes * 60000)
  const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      summary: session.calendarTitle,
      description: session.description,
      start: { dateTime: start.toISOString() },
      end:   { dateTime: end.toISOString() },
      colorId: DISCIPLINE_COLOR[session.discipline] ?? '8',
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] },
    }),
  })
  if (!res.ok) { console.error('createCalEvent failed:', res.status); return null }
  return ((await res.json()) as { id: string }).id
}

async function patchEventTime(
  token: string,
  eventId: string,
  discipline: string,
  durationMins: number,
  start: Date,
  newTitle?: string,
): Promise<boolean> {
  const end  = new Date(start.getTime() + durationMins * 60000)
  const body: Record<string, unknown> = {
    start:   { dateTime: start.toISOString() },
    end:     { dateTime: end.toISOString() },
    colorId: DISCIPLINE_COLOR[discipline] ?? '8',
  }
  if (newTitle) body.summary = newTitle
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
    { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  )
  return res.ok
}

async function deleteCalEvent(token: string, eventId: string): Promise<boolean> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
    { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }
  )
  return res.ok || res.status === 404
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const body = await req.json()
    const {
      planId,
      userId,
      clear_only = false,
      force_full = false,
      dry_run    = false,
      utcOffsetMinutes = 0,
    } = body as {
      planId: string
      userId: string
      clear_only?: boolean
      force_full?: boolean
      dry_run?: boolean
      utcOffsetMinutes?: number
    }
    console.log('[populate-calendar] planId:', planId, 'clear_only:', clear_only, 'dry_run:', dry_run)

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )

    const [{ data: user }, { data: plan }, { data: prefs }, { data: syncTokenRow }] = await Promise.all([
      supabase.from('users').select('google_calendar_refresh_token').eq('id', userId).single(),
      supabase.from('training_plans').select('plan_json').eq('id', planId).single(),
      supabase.from('user_preferences').select('preference_key, preference_value').eq('user_id', userId),
      supabase.from('user_preferences').select('preference_value').eq('user_id', userId).eq('preference_key', 'gcal_sync_token').maybeSingle(),
    ])

    if (!user?.google_calendar_refresh_token)
      return ok({ ok: false, error: 'No Google Calendar token. Sign out and sign back in.' })
    if (!plan?.plan_json)
      return ok({ ok: false, error: 'Plan not found.' })

    let token: string
    try {
      token = await getAccessToken(user.google_calendar_refresh_token)
      await supabase.from('users').update({ google_calendar_token: token }).eq('id', userId)
    } catch (e) {
      return ok({ ok: false, error: `Token refresh failed: ${e}` })
    }

    const planJson = plan.plan_json as PlanJson

    const GOAL_LABELS: Record<string, string> = {
      IRONMAN: 'IRONMAN 140.6', HALF_IRONMAN: 'Half IRONMAN 70.3',
      MARATHON: 'Marathon', HYROX: 'HYROX', GENERAL_FITNESS: 'General Fitness',
    }
    const goalLabel  = GOAL_LABELS[planJson.goalType ?? ''] ?? 'Training Plan'
    const brandedDesc = (desc: string) => `Slotted · ${goalLabel}\n${desc}`

    const timeMin = new Date(planJson.startDate + 'T00:00:00Z').toISOString()
    // Extend timeMax ONE DAY past the race date.
    // Google Calendar's timeMax is exclusive by start time — an all-day Race Day event
    // whose start = raceDate midnight would be excluded if timeMax = raceDate midnight.
    // Adding 24h ensures the Race Day event is always fetched, deleted on clear_only,
    // and detected as existing on subsequent syncs (preventing 58 duplicates).
    const timeMax = planJson.raceDate
      ? new Date(new Date(planJson.raceDate + 'T00:00:00Z').getTime() + 24 * 60 * 60 * 1000).toISOString()
      : new Date(new Date(planJson.startDate + 'T00:00:00Z').getTime() + planJson.totalWeeks * 7 * 24 * 60 * 60 * 1000).toISOString()

    // ── Clear only ──────────────────────────────────────────────────────────
    if (clear_only) {
      // Use a WIDE independent window (not plan dates) so stale events from
      // previous plans with different date ranges are also removed.
      // 2 years back → 3 years forward covers any realistic training plan.
      const nowMs = Date.now()
      const clearMin = new Date(nowMs - 2 * 365 * 24 * 60 * 60 * 1000).toISOString()
      const clearMax = new Date(nowMs + 3 * 365 * 24 * 60 * 60 * 1000).toISOString()
      const { events: allEvts } = await listAllEvents(token, clearMin, clearMax)
      let deleted = 0
      for (const e of allEvts.filter(ev => ev.isSlotted)) {
        await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${e.id}`, {
          method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
        })
        deleted++
        await new Promise(r => setTimeout(r, 40))
      }
      await supabase.from('user_preferences').delete().eq('user_id', userId).eq('preference_key', 'gcal_sync_token')
      try { await supabase.from('workouts').delete().eq('plan_id', planId) } catch (_) { /* non-fatal */ }
      console.log(`[populate-calendar] clear_only deleted ${deleted} events`)
      return ok({ ok: true, deleted })
    }

    // ── Fetch calendar events ───────────────────────────────────────────────
    const savedSyncToken = (syncTokenRow?.preference_value as string | null) ?? undefined
    let allSlottedEvents: RawEvent[] = []
    let allUserEvents:    RawEvent[] = []
    let nextSyncToken:    string | null = null

    if (savedSyncToken && !force_full) {
      const inc = await listAllEvents(token, timeMin, timeMax, savedSyncToken)
      nextSyncToken = inc.nextSyncToken
      const changedUserEvents = inc.events.filter(e => !e.isSlotted)

      if (changedUserEvents.length === 0) {
        if (nextSyncToken) {
          await supabase.from('user_preferences').upsert(
            { user_id: userId, preference_type: 'system', preference_key: 'gcal_sync_token', preference_value: nextSyncToken, source: 'explicit' },
            { onConflict: 'user_id,preference_key' }
          )
        }
        return ok({ ok: true, created: 0, moved: 0, skipped: 0, errors: [], changes: [], no_changes: true })
      }

      console.log(`[populate-calendar] ${changedUserEvents.length} user event(s) changed — full fetch`)
      const full    = await listAllEvents(token, timeMin, timeMax)
      allSlottedEvents = full.events.filter(e => e.isSlotted)
      allUserEvents    = full.events.filter(e => !e.isSlotted)
      nextSyncToken    = full.nextSyncToken ?? nextSyncToken
    } else {
      const full    = await listAllEvents(token, timeMin, timeMax)
      allSlottedEvents = full.events.filter(e => e.isSlotted)
      allUserEvents    = full.events.filter(e => !e.isSlotted)
      nextSyncToken    = full.nextSyncToken
    }

    console.log(`[populate-calendar] slotted=${allSlottedEvents.length} user=${allUserEvents.length}`)

    // ── Build preferences map ───────────────────────────────────────────────
    const prefMap: Record<string, unknown> = {}
    prefs?.forEach((p: { preference_key: string; preference_value: unknown }) => {
      prefMap[p.preference_key] = p.preference_value
    })

    // ── Run pure scheduling logic ───────────────────────────────────────────
    const result = computeSync({ planJson, allSlottedEvents, allUserEvents, prefMap, utcOffsetMinutes })

    // ── Dry run — return computed changes without executing ────────────────
    if (dry_run) {
      return ok({
        ok:      true,
        dry_run: true,
        created: result.created,
        moved:   result.moved,
        skipped: result.skipped,
        removed: result.removed,
        errors:  result.errors,
        changes: result.changes,
        no_changes: result.created === 0 && result.moved === 0 && result.removed === 0,
      })
    }

    // ── Snapshot current Google Calendar state (enables Undo) ─────────────
    // Use allSlottedEvents (already fetched above) as the source of truth.
    // Avoids any dependency on the workouts table — we snapshot the actual
    // calendar event IDs and times directly from Google Calendar.
    // Only snapshot when there are real changes to execute.
    const hasRealChanges = result.decisions.some(
      d => d.kind === 'create' || d.kind === 'move' || d.kind === 'title_update'
    ) || result.orphanDeletes.length > 0

    if (hasRealChanges) {
      const calSnapshot = {
        timeMin,
        timeMax,
        events: allSlottedEvents.map(e => ({
          id:      e.id,
          summary: e.summary,
          startMs: e.startMs,
          endMs:   e.endMs,
        })),
      }
      await supabase.from('user_preferences').upsert(
        { user_id: userId, preference_type: 'system', preference_key: 'sync_undo_snapshot', preference_value: calSnapshot, source: 'explicit' },
        { onConflict: 'user_id,preference_key' }
      )
      console.log(`[populate-calendar] undo snapshot saved: ${calSnapshot.events.length} calendar events`)
    }

    // ── Execute decisions via Google Calendar API ───────────────────────────
    const workoutUpserts: object[] = []

    for (const decision of result.decisions) {
      if (decision.slot === null) continue  // error — no free slot

      if (decision.kind === 'create') {
        const eventId = await createCalEvent(
          token,
          { calendarTitle: decision.effectiveTitle, description: brandedDesc(decision.sessionDescription), discipline: decision.discipline, durationMinutes: decision.effectiveDuration },
          decision.slot,
        )
        if (eventId) {
          workoutUpserts.push({ plan_id: planId, week_number: decision.weekNumber, day_of_week: decision.placedDayOfWeek, discipline: decision.discipline, workout_type: decision.effectiveWorkoutType, duration_minutes: decision.effectiveDuration, calendar_event_id: eventId, scheduled_date: decision.placedDate, actual_start_time: decision.slot.toISOString(), completed: false })
        }
        await new Promise(r => setTimeout(r, 50))

      } else if (decision.kind === 'move') {
        await patchEventTime(token, decision.existingEventId!, decision.discipline, decision.effectiveDuration, decision.slot, decision.effectiveTitle)
        workoutUpserts.push({ plan_id: planId, week_number: decision.weekNumber, day_of_week: decision.placedDayOfWeek, discipline: decision.discipline, workout_type: decision.effectiveWorkoutType, duration_minutes: decision.effectiveDuration, calendar_event_id: decision.existingEventId, scheduled_date: decision.placedDate, actual_start_time: decision.slot.toISOString(), completed: false })
        await new Promise(r => setTimeout(r, 50))

      } else if (decision.kind === 'title_update') {
        await patchEventTime(token, decision.existingEventId!, decision.discipline, decision.effectiveDuration, decision.slot, decision.effectiveTitle)
        workoutUpserts.push({ plan_id: planId, week_number: decision.weekNumber, day_of_week: decision.placedDayOfWeek, discipline: decision.discipline, workout_type: decision.effectiveWorkoutType, duration_minutes: decision.effectiveDuration, calendar_event_id: decision.existingEventId, scheduled_date: decision.placedDate, actual_start_time: decision.slot.toISOString(), completed: false })

      } else if (decision.kind === 'skip') {
        workoutUpserts.push({ plan_id: planId, week_number: decision.weekNumber, day_of_week: decision.placedDayOfWeek, discipline: decision.discipline, workout_type: decision.effectiveWorkoutType, duration_minutes: decision.effectiveDuration, calendar_event_id: decision.existingEventId, scheduled_date: decision.placedDate, actual_start_time: decision.slot.toISOString(), completed: false })
      }
    }

    // ── Orphan cleanup ──────────────────────────────────────────────────────
    for (const orphan of result.orphanDeletes) {
      await deleteCalEvent(token, orphan.eventId)
      await new Promise(r => setTimeout(r, 40))
    }

    // ── Race Day event ──────────────────────────────────────────────────────
    if (planJson.raceDate) {
      const raceDateStr    = planJson.raceDate
      const existingRaceDay = allSlottedEvents.find(
        e => e.summary.startsWith('Race Day') && e.dateStr === raceDateStr
      )
      if (existingRaceDay) {
        // Keep it — already in calendar
      } else {
        const nextDay = new Date(new Date(raceDateStr + 'T00:00:00Z').getTime() + 24 * 60 * 60 * 1000)
          .toISOString().split('T')[0]
        await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            summary: 'Race Day 🏆',
            description: `${planJson.goalType ?? 'Race'} race day — you've trained for this! 🎯`,
            start: { date: raceDateStr },
            end:   { date: nextDay },
            colorId: '11',
            reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 60 }] },
          }),
        })
      }
    }

    // ── DB upserts ──────────────────────────────────────────────────────────
    if (workoutUpserts.length > 0) {
      const { error: dbErr } = await supabase.from('workouts')
        .upsert(workoutUpserts, { onConflict: 'plan_id,week_number,day_of_week' })
      if (dbErr) console.warn('[populate-calendar] workouts upsert:', dbErr.message)
    }

    if (nextSyncToken) {
      await supabase.from('user_preferences').upsert(
        { user_id: userId, preference_type: 'system', preference_key: 'gcal_sync_token', preference_value: nextSyncToken, source: 'explicit' },
        { onConflict: 'user_id,preference_key' }
      )
    }

    console.log(`[populate-calendar] created=${result.created} moved=${result.moved} skipped=${result.skipped} removed=${result.removed} errors=${result.errors.length}`)

    return ok({
      ok:      true,
      created: result.created,
      moved:   result.moved,
      skipped: result.skipped,
      removed: result.removed,
      errors:  result.errors,
      changes: result.changes,
    })

  } catch (e) {
    console.error('[populate-calendar] unhandled:', e)
    return ok({ ok: false, error: String(e) })
  }
})
