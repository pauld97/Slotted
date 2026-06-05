// Supabase Edge Function — get-day-events
// Returns all Google Calendar events for a specific date, split into slotted (workout)
// and user (personal) events. Used to show surrounding context on the day card.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const SLOTTED_PREFIXES = ['RUN ', 'BIKE ', 'SWIM ', 'STRENGTH ', 'HYROX ', 'BRICK ', 'Race Day']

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
  if (!res.ok || !json.access_token) throw new Error(`Token refresh failed`)
  return json.access_token as string
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { userId, dateStr } = await req.json() as { userId: string; dateStr: string }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )

    const { data: user } = await supabase
      .from('users').select('google_calendar_refresh_token').eq('id', userId).single()

    if (!user?.google_calendar_refresh_token) {
      return ok({ ok: false, error: 'No calendar token' })
    }

    const token = await getAccessToken(user.google_calendar_refresh_token)

    // Fetch all events for the given day (extend a little to catch overnight events)
    const timeMin = `${dateStr}T00:00:00Z`
    const timeMax = `${dateStr}T23:59:59Z`
    const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${timeMin}&timeMax=${timeMax}&singleEvents=true&maxResults=50`

    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) return ok({ ok: false, error: `Calendar fetch failed: ${res.status}` })

    const json = await res.json()
    const items = (json.items ?? []) as {
      id: string; summary?: string; description?: string
      start?: { dateTime?: string; date?: string }
      end?: { dateTime?: string; date?: string }
      status?: string
    }[]

    const events = items
      .filter(e => e.status !== 'cancelled' && (e.start?.dateTime || e.start?.date))
      .map(e => {
        const startDT = e.start?.dateTime ?? `${e.start?.date}T00:00:00Z`
        const endDT   = e.end?.dateTime   ?? `${e.end?.date}T00:00:00Z`
        const isSlotted = SLOTTED_PREFIXES.some(p => (e.summary ?? '').startsWith(p))
        return {
          id: e.id,
          title: e.summary ?? '(No title)',
          startDT,
          endDT,
          startMs: new Date(startDT).getTime(),
          isSlotted,
        }
      })
      .sort((a, b) => a.startMs - b.startMs)

    const slotted = events.filter(e => e.isSlotted)
    const user_events = events.filter(e => !e.isSlotted)

    return ok({ ok: true, slotted, user_events })
  } catch (e) {
    console.error('[get-day-events]', e)
    return ok({ ok: false, error: String(e) })
  }
})
