// Supabase Edge Function — generate-plan
// Calls Claude to generate a periodized training plan and saves it to the DB.
//
// Deploy: supabase functions deploy generate-plan
// Secrets: supabase secrets set ANTHROPIC_API_KEY=sk-...

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const SYSTEM_PROMPT = `You are an elite endurance sports and fitness coach. Generate a complete periodized training plan as valid JSON.

DOMAIN RULES (non-negotiable):
- IRONMAN (140.6): 20–24 week build. 2 swims/week, 3–4 runs, 2–3 bikes, 1 brick. Long ride peaks 5–6 hrs. Long run peaks 3 hrs/~20 miles. Taper 3 weeks before race.
- HALF_IRONMAN (70.3): 16–20 week build. Same disciplines, lower volume. Long ride peaks 3–4 hrs. Long run peaks 2 hrs. Taper 2 weeks before race.
- MARATHON: 16–18 week build. Run-only + 1–2 cross-training. Long run peaks 20–22 miles. Taper 3 weeks before race.
- HYROX: 12–16 week build. 3–4 runs/week incl. one long run, 2–3 strength sessions, 1–2 Hyrox circuit sessions. Taper 1–2 weeks.
- GENERAL_FITNESS: Rolling 4-week blocks, no taper. 3–5 sessions/week, mix cardio + strength.
- Periodization: Base → Build → Peak → Taper. Recovery week every 4th week (reduce volume 30%).
- NEVER schedule two hard sessions back to back.
- Always put the longest session on Saturday (day 6).
- Taper: reduce volume 40–50%/week, maintain some intensity.

CALENDAR TITLE FORMAT: "[DISCIPLINE] [TYPE] - [DURATION]"
Examples: "RUN Easy - 45min", "BIKE Threshold - 90min", "SWIM Base - 2000m", "BRICK Bike+Run - 3hr+30min"

Disciplines: RUN, BIKE, SWIM, STRENGTH, HYROX, BRICK
dayOfWeek: 0=Sunday, 1=Monday, 2=Tuesday, 3=Wednesday, 4=Thursday, 5=Friday, 6=Saturday

Return ONLY valid JSON, no markdown, no explanation.`

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { goalId, userId } = await req.json()

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )

    const [{ data: goal }, { data: prefs }] = await Promise.all([
      supabase.from('user_goals').select('*').eq('id', goalId).single(),
      supabase.from('user_preferences').select('preference_key, preference_value').eq('user_id', userId),
    ])

    if (!goal) return new Response(JSON.stringify({ error: 'Goal not found' }), { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

    const prefMap: Record<string, unknown> = {}
    prefs?.forEach((p: { preference_key: string; preference_value: unknown }) => { prefMap[p.preference_key] = p.preference_value })

    const trainingDays = (prefMap['training_days'] as number[]) ?? [1, 3, 5, 6]
    const energyPref   = (prefMap['energy_preference'] as string) ?? 'morning'
    const dayNames     = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
    const days         = trainingDays.map((d: number) => dayNames[d]).join(', ')

    const startDate = new Date()
    startDate.setDate(startDate.getDate() + 1)
    const startStr = startDate.toISOString().split('T')[0]

    const maxWeeks: Record<string, number> = { IRONMAN: 24, HALF_IRONMAN: 20, MARATHON: 18, HYROX: 16, GENERAL_FITNESS: 12 }
    const minWeeks: Record<string, number> = { IRONMAN: 20, HALF_IRONMAN: 16, MARATHON: 16, HYROX: 12, GENERAL_FITNESS: 4 }
    const totalWeeks = goal.race_date
      ? Math.min(Math.max(Math.floor((new Date(goal.race_date).getTime() - Date.now()) / (7*24*60*60*1000)), minWeeks[goal.goal_type] ?? 4), maxWeeks[goal.goal_type] ?? 12)
      : (maxWeeks[goal.goal_type] ?? 12)

    const userPrompt = `Generate a ${goal.goal_type} training plan.
Training start: ${startStr}
Race date: ${goal.race_date ?? 'N/A'}
Total weeks: ${totalWeeks}
Available training days: ${days}
Preferred training time: ${energyPref.replace('_', ' ')}

Return JSON:
{
  "totalWeeks": number,
  "startDate": "YYYY-MM-DD",
  "raceDate": "YYYY-MM-DD" | null,
  "goalType": string,
  "phases": [{ "name": string, "startWeek": number, "endWeek": number, "description": string }],
  "weeks": [{ "weekNumber": number, "phase": string, "totalHours": number, "notes": string | null, "sessions": [{ "dayOfWeek": number, "discipline": string, "workoutType": string, "durationMinutes": number, "distance": string | null, "description": string, "calendarTitle": string }] }],
  "peakStats": { "longestRunMiles": number | null, "longestRideHours": number | null, "peakWeekHours": number, "sessionsPerWeek": number }
}`

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': Deno.env.get('ANTHROPIC_API_KEY')!,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 16000,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    })

    if (!response.ok) throw new Error(`Anthropic API error: ${response.status}`)

    const aiResponse = await response.json()
    const rawText = aiResponse.content?.[0]?.text ?? ''
    const plan = JSON.parse(rawText)

    const { data: saved } = await supabase
      .from('training_plans')
      .insert({ user_id: userId, goal_id: goalId, total_weeks: totalWeeks, plan_json: plan })
      .select()
      .single()

    return new Response(
      JSON.stringify({ plan, planId: saved?.id }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err) {
    console.error('[generate-plan]', err)
    return new Response(JSON.stringify({ error: String(err) }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  }
})
