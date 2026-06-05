// POST /api/training/generate
// Generates a periodized training plan via Claude and saves it to the DB.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@supabase/supabase-js'
import { differenceInWeeks, parseISO, addDays, format } from 'date-fns'

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

const SYSTEM_PROMPT = `You are an elite endurance sports and fitness coach. Generate a complete periodized training plan as valid JSON.

DOMAIN RULES (non-negotiable):
- IRONMAN (140.6): 20–24 week build. 2 swims/week, 3–4 runs, 2–3 bikes, 1 brick. Long ride peaks 5–6 hrs. Long run peaks 3 hrs/~20 miles. Taper 3 weeks before race.
- HALF_IRONMAN (70.3): 16–20 week build. Same disciplines, lower volume. Long ride peaks 3–4 hrs. Long run peaks 2 hrs. Taper 2 weeks before race.
- MARATHON: 16–18 week build. Run-only + 1–2 cross-training. Long run peaks 20–22 miles. Taper 3 weeks before race.
- HYROX: 12–16 week build. 3–4 runs/week incl. one long run, 2–3 strength sessions, 1–2 Hyrox circuit sessions. Taper 1–2 weeks.
- GENERAL_FITNESS: Rolling 4-week blocks, no taper. 3–5 sessions/week, mix cardio + strength.
- Periodization: Base (weeks 1–8 for long builds) → Build → Peak → Taper
- Recovery week every 4th week (reduce volume 30%)
- NEVER schedule two hard sessions back to back
- Always put the longest session on Saturday (day 6)
- Taper: reduce volume 40–50%/week, maintain some intensity

CALENDAR TITLE FORMAT: "[DISCIPLINE] [TYPE] - [DURATION]"
Examples: "RUN Easy - 45min", "BIKE Threshold - 90min", "SWIM Base - 2000m", "BRICK Bike+Run - 3hr+30min", "HYROX Circuit - 60min"

Disciplines: RUN, BIKE, SWIM, STRENGTH, HYROX, BRICK

Return ONLY valid JSON, no markdown, no explanation.`

function buildUserPrompt(params: {
  goalType: string
  totalWeeks: number
  trainingDays: number[]
  energyPreference: string
  raceDate: string | null
  startDate: string
}) {
  const dayNames = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
  const days = params.trainingDays.map(d => dayNames[d]).join(', ')
  const energy = params.energyPreference.replace('_', ' ')

  return `Generate a ${params.goalType} training plan.

Training start: ${params.startDate}
Race date: ${params.raceDate ?? 'N/A (general fitness)'}
Total weeks: ${params.totalWeeks}
Available training days: ${days}
Preferred energy window: ${energy}

Return JSON matching this exact structure:
{
  "totalWeeks": number,
  "startDate": "YYYY-MM-DD",
  "raceDate": "YYYY-MM-DD" | null,
  "goalType": string,
  "phases": [{ "name": string, "startWeek": number, "endWeek": number, "description": string }],
  "weeks": [
    {
      "weekNumber": number,
      "phase": string,
      "totalHours": number,
      "notes": string,
      "sessions": [
        {
          "dayOfWeek": 0-6,
          "discipline": string,
          "workoutType": string,
          "durationMinutes": number,
          "distance": string | null,
          "description": string,
          "calendarTitle": string
        }
      ]
    }
  ],
  "peakStats": {
    "longestRunMiles": number | null,
    "longestRideHours": number | null,
    "peakWeekHours": number,
    "sessionsPerWeek": number
  }
}`
}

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

  const { goalId } = req.body as { goalId: string }
  if (!goalId) return res.status(400).json({ error: 'goalId required' })

  // Load goal + preferences
  const [{ data: goal }, { data: prefs }] = await Promise.all([
    supabase.from('user_goals').select('*').eq('id', goalId).single(),
    supabase.from('user_preferences').select('preference_key, preference_value').eq('user_id', user.id),
  ])

  if (!goal) return res.status(404).json({ error: 'Goal not found' })

  const prefMap: Record<string, unknown> = {}
  prefs?.forEach((p) => { prefMap[p.preference_key] = p.preference_value })

  const trainingDays = (prefMap['training_days'] as number[]) ?? [1, 3, 5, 6]
  const energyPreference = (prefMap['energy_preference'] as string) ?? 'morning'
  const startDate = format(addDays(new Date(), 1), 'yyyy-MM-dd')
  const totalWeeks = goal.race_date
    ? Math.min(
        Math.max(differenceInWeeks(parseISO(goal.race_date), new Date()), 4),
        goal.goal_type === 'IRONMAN' ? 24 :
        goal.goal_type === 'HALF_IRONMAN' ? 20 :
        goal.goal_type === 'MARATHON' ? 18 :
        goal.goal_type === 'HYROX' ? 16 : 52
      )
    : 12

  try {
    const message = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      messages: [{
        role: 'user',
        content: buildUserPrompt({
          goalType: goal.goal_type,
          totalWeeks,
          trainingDays,
          energyPreference,
          raceDate: goal.race_date,
          startDate,
        }),
      }],
    })

    const rawText = message.content[0].type === 'text' ? message.content[0].text : ''
    const plan = JSON.parse(rawText)

    // Save to DB
    const { data: savedPlan, error: saveError } = await supabase
      .from('training_plans')
      .insert({ user_id: user.id, goal_id: goalId, total_weeks: totalWeeks, plan_json: plan })
      .select()
      .single()

    if (saveError) throw saveError

    return res.status(200).json({ plan, planId: savedPlan.id })
  } catch (err) {
    console.error('[generate-plan] error:', err)
    return res.status(500).json({ error: String(err) })
  }
}
