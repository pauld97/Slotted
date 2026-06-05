// Supabase Edge Function — undo-sync (v4 — calendar-based snapshot)
//
// Restores Google Calendar to the state captured immediately before the last sync.
// The snapshot contains actual GCal event IDs and their pre-sync start/end times,
// fetched directly from Google Calendar — no dependency on the workouts table.
//
// On undo:
//   1. Fetch current Slotted events from Google Calendar
//   2. Events in snapshot at a different time → PATCH back to snapshot time
//   3. Events in current but NOT in snapshot → were created by sync → DELETE
//   4. Clear the snapshot so undo can't be triggered twice

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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
      client_id:     Deno.env.get('GOOGLE_CLIENT_ID')     ?? '',
      client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET') ?? '',
      refresh_token: refresh,
    }).toString(),
  })
  const json = await res.json()
  if (!res.ok || !json.access_token) throw new Error(`Token refresh: ${JSON.stringify(json)}`)
  return json.access_token as string
}

interface RawEvent { id: string; summary: string; startMs: number; endMs: number }

async function listSlottedEvents(token: string, timeMin: string, timeMax: string): Promise<RawEvent[]> {
  const events: RawEvent[] = []
  let pageToken: string | undefined

  do {
    const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events')
    url.searchParams.set('timeMin', timeMin)
    url.searchParams.set('timeMax', timeMax)
    url.searchParams.set('singleEvents', 'true')
    url.searchParams.set('maxResults', '2500')
    if (pageToken) url.searchParams.set('pageToken', pageToken)

    const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) { console.warn('[undo-sync] listSlottedEvents error:', res.status); break }
    const json = await res.json()

    for (const e of (json.items ?? []) as { id: string; summary?: string; start?: { dateTime?: string }; end?: { dateTime?: string }; status?: string }[]) {
      if (e.status === 'cancelled') continue
      if (!SLOTTED_PREFIXES.some(p => (e.summary ?? '').startsWith(p))) continue
      const startStr = e.start?.dateTime ?? ''
      const endStr   = e.end?.dateTime   ?? ''
      if (!startStr) continue
      events.push({ id: e.id, summary: e.summary ?? '', startMs: new Date(startStr).getTime(), endMs: new Date(endStr).getTime() })
    }
    pageToken = json.nextPageToken
  } while (pageToken)

  return events
}

async function patchEventTime(token: string, eventId: string, startMs: number, endMs: number): Promise<boolean> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        start: { dateTime: new Date(startMs).toISOString() },
        end:   { dateTime: new Date(endMs).toISOString() },
      }),
    }
  )
  return res.ok
}

async function deleteEvent(token: string, eventId: string): Promise<boolean> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
    { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }
  )
  return res.ok || res.status === 404
}

interface SnapshotEvent { id: string; summary: string; startMs: number; endMs: number }
interface CalSnapshot { timeMin: string; timeMax: string; events: SnapshotEvent[] }

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { userId, planId } = (await req.json()) as { userId: string; planId: string }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const [{ data: snapshotPref }, { data: userRow }] = await Promise.all([
      supabase.from('user_preferences').select('preference_value').eq('user_id', userId).eq('preference_key', 'sync_undo_snapshot').single(),
      supabase.from('users').select('google_calendar_refresh_token').eq('id', userId).single(),
    ])

    if (!snapshotPref?.preference_value) {
      return ok({ ok: false, error: 'No undo snapshot found. Trigger a new sync first, then try undoing that one.' })
    }
    if (!userRow?.google_calendar_refresh_token) {
      return ok({ ok: false, error: 'No Google Calendar token. Sign out and sign back in.' })
    }

    // Support both old format (array of workouts) and new format (CalSnapshot object)
    const raw = snapshotPref.preference_value
    const isNewFormat = raw && typeof raw === 'object' && !Array.isArray(raw) && 'timeMin' in raw

    if (!isNewFormat) {
      // Old snapshot format from the workouts-table era — can't use it
      return ok({ ok: false, error: 'Undo snapshot is from an older version. Trigger a new sync first, then undo that one.' })
    }

    const snapshot = raw as CalSnapshot
    console.log(`[undo-sync] snapshot events: ${snapshot.events.length}, timeMin: ${snapshot.timeMin}`)

    let token: string
    try {
      token = await getAccessToken(userRow.google_calendar_refresh_token)
    } catch (e) {
      return ok({ ok: false, error: `Token refresh failed: ${e}` })
    }

    // Fetch current Slotted events from Google Calendar
    const currentEvents = await listSlottedEvents(token, snapshot.timeMin, snapshot.timeMax)
    console.log(`[undo-sync] current Slotted events: ${currentEvents.length}`)

    const snapshotById = new Map(snapshot.events.map(e => [e.id, e]))
    const currentById  = new Map(currentEvents.map(e => [e.id, e]))

    // 1. Events in snapshot → patch back to snapshot times if they've moved
    let restored = 0
    for (const snap of snapshot.events) {
      const curr = currentById.get(snap.id)
      if (!curr) {
        console.log(`[undo-sync] event ${snap.id} (${snap.summary}) no longer exists — skipping`)
        continue
      }
      if (curr.startMs !== snap.startMs || curr.endMs !== snap.endMs) {
        console.log(`[undo-sync] patching ${snap.id} from ${new Date(curr.startMs).toISOString()} → ${new Date(snap.startMs).toISOString()}`)
        const patched = await patchEventTime(token, snap.id, snap.startMs, snap.endMs)
        console.log(`[undo-sync] patch result: ${patched}`)
        if (patched) restored++
        await new Promise(r => setTimeout(r, 40))
      } else {
        console.log(`[undo-sync] event ${snap.id} already at correct time — no patch needed`)
      }
    }

    // 2. Events in current but NOT in snapshot → created by sync → delete
    let deleted = 0
    for (const curr of currentEvents) {
      if (!snapshotById.has(curr.id)) {
        console.log(`[undo-sync] deleting new event ${curr.id} (${curr.summary})`)
        const del = await deleteEvent(token, curr.id)
        if (del) deleted++
        await new Promise(r => setTimeout(r, 40))
      }
    }

    // 3. Clear the snapshot
    await supabase.from('user_preferences').delete().eq('user_id', userId).eq('preference_key', 'sync_undo_snapshot')

    const diag = {
      snapshotEvents: snapshot.events.length,
      currentEvents:  currentEvents.length,
      restored,
      deleted,
    }
    console.log('[undo-sync] done:', JSON.stringify(diag))

    if (restored === 0 && deleted === 0 && snapshot.events.length > 0) {
      return ok({ ok: true, restored, deleted, diag, message: 'All events were already at their previous positions — no changes needed.' })
    }

    return ok({ ok: true, restored, deleted, diag })

  } catch (e) {
    console.error('[undo-sync] unhandled:', e)
    return ok({ ok: false, error: String(e) })
  }
})
