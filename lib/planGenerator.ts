/**
 * Local plan generator — creates a full periodized training plan
 * without requiring a server. Used in development and as a fallback.
 * The Supabase Edge Function (generate-plan) replaces this with a
 * Claude-generated plan once deployed.
 */

import { format, addDays, parseISO } from 'date-fns'
import type { GeneratedPlan, PlanWeek, PlanSession, Phase, PhaseSummary, Discipline } from '../types/plan'
import type { GoalType, DayOfWeek } from '../types'

type SessionTemplate = {
  discipline: Discipline
  workoutType: string
  baseMins: number
  description: string
  isLong?: boolean
  isHard?: boolean
}

// ------- per-goal weekly session templates -------

const GOAL_TEMPLATES: Record<GoalType, SessionTemplate[]> = {
  IRONMAN: [
    { discipline: 'SWIM',  workoutType: 'Base',      baseMins: 45,  description: 'Aerobic swim, focus on form and steady breathing' },
    { discipline: 'RUN',   workoutType: 'Easy',      baseMins: 45,  description: 'Easy conversational pace run' },
    { discipline: 'BIKE',  workoutType: 'Endurance', baseMins: 90,  description: 'Steady endurance ride at low-moderate effort' },
    { discipline: 'RUN',   workoutType: 'Easy',      baseMins: 40,  description: 'Easy recovery run' },
    { discipline: 'SWIM',  workoutType: 'Drills',    baseMins: 40,  description: 'Technique drills and steady laps' },
    { discipline: 'BIKE',  workoutType: 'Long',      baseMins: 180, description: 'Long aerobic ride, build to race distance', isLong: true },
    { discipline: 'RUN',   workoutType: 'Long',      baseMins: 90,  description: 'Long slow distance run', isLong: true },
  ],
  HALF_IRONMAN: [
    { discipline: 'SWIM',  workoutType: 'Base',      baseMins: 40,  description: 'Aerobic swim with form focus' },
    { discipline: 'RUN',   workoutType: 'Easy',      baseMins: 40,  description: 'Easy conversational pace run' },
    { discipline: 'BIKE',  workoutType: 'Endurance', baseMins: 75,  description: 'Steady endurance ride' },
    { discipline: 'RUN',   workoutType: 'Tempo',     baseMins: 45,  description: 'Comfortably hard tempo run', isHard: true },
    { discipline: 'SWIM',  workoutType: 'Intervals', baseMins: 40,  description: 'Swim intervals with rest', isHard: true },
    { discipline: 'BIKE',  workoutType: 'Long',      baseMins: 150, description: 'Long aerobic ride', isLong: true },
    { discipline: 'RUN',   workoutType: 'Long',      baseMins: 75,  description: 'Long slow distance run', isLong: true },
  ],
  MARATHON: [
    { discipline: 'RUN',   workoutType: 'Easy',      baseMins: 40,  description: 'Easy aerobic run, fully conversational' },
    { discipline: 'RUN',   workoutType: 'Tempo',     baseMins: 50,  description: 'Tempo run at marathon–half marathon pace', isHard: true },
    { discipline: 'RUN',   workoutType: 'Easy',      baseMins: 35,  description: 'Easy recovery run' },
    { discipline: 'STRENGTH', workoutType: 'Cross-training', baseMins: 45, description: 'Strength and conditioning work' },
    { discipline: 'RUN',   workoutType: 'Easy',      baseMins: 30,  description: 'Short shakeout run' },
    { discipline: 'RUN',   workoutType: 'Long',      baseMins: 120, description: 'Long slow distance run, building to 20+ miles', isLong: true },
  ],
  HYROX: [
    { discipline: 'RUN',   workoutType: 'Easy',      baseMins: 35,  description: 'Easy aerobic run' },
    { discipline: 'STRENGTH', workoutType: 'Compound', baseMins: 60, description: 'Compound lifts: squats, deadlifts, pull-ups', isHard: true },
    { discipline: 'RUN',   workoutType: 'Tempo',     baseMins: 40,  description: 'Faster-paced tempo run', isHard: true },
    { discipline: 'HYROX', workoutType: 'Circuit',   baseMins: 60,  description: 'Hyrox-specific circuit: ski erg, sleds, burpees, row, farmers, lunges, wall balls', isHard: true },
    { discipline: 'STRENGTH', workoutType: 'Accessory', baseMins: 45, description: 'Accessory work and core' },
    { discipline: 'RUN',   workoutType: 'Long',      baseMins: 60,  description: 'Long aerobic run', isLong: true },
  ],
  GENERAL_FITNESS: [
    { discipline: 'RUN',      workoutType: 'Easy',    baseMins: 35, description: 'Easy cardio run' },
    { discipline: 'STRENGTH', workoutType: 'Full body', baseMins: 50, description: 'Full body strength training', isHard: true },
    { discipline: 'RUN',      workoutType: 'Intervals', baseMins: 40, description: 'Interval run for aerobic development', isHard: true },
    { discipline: 'STRENGTH', workoutType: 'Upper/Lower', baseMins: 50, description: 'Upper and lower body split' },
    { discipline: 'RUN',      workoutType: 'Easy',    baseMins: 30, description: 'Easy recovery run' },
  ],
}

const PHASES_BY_GOAL: Record<GoalType, { name: Phase; fraction: number; description: string }[]> = {
  IRONMAN: [
    { name: 'Base',  fraction: 0.40, description: 'Aerobic foundation, low intensity, progressive volume' },
    { name: 'Build', fraction: 0.35, description: 'Threshold and race-pace work introduced, volume peaks' },
    { name: 'Peak',  fraction: 0.12, description: 'Race-specific sessions, highest combined load' },
    { name: 'Taper', fraction: 0.13, description: '40–50% volume reduction, maintain intensity' },
  ],
  HALF_IRONMAN: [
    { name: 'Base',  fraction: 0.38, description: 'Aerobic base building' },
    { name: 'Build', fraction: 0.37, description: 'Intensity introduced, volume continues building' },
    { name: 'Peak',  fraction: 0.13, description: 'Race-specific load' },
    { name: 'Taper', fraction: 0.12, description: '40–50% volume reduction' },
  ],
  MARATHON: [
    { name: 'Base',  fraction: 0.40, description: 'Mileage base, easy paced running' },
    { name: 'Build', fraction: 0.38, description: 'Tempo work and marathon-pace sessions' },
    { name: 'Peak',  fraction: 0.10, description: 'Race-effort workouts' },
    { name: 'Taper', fraction: 0.12, description: 'Progressive volume reduction' },
  ],
  HYROX: [
    { name: 'Base',  fraction: 0.35, description: 'Conditioning foundation' },
    { name: 'Build', fraction: 0.40, description: 'Hyrox-specific circuits and strength peaks' },
    { name: 'Peak',  fraction: 0.13, description: 'Race-sim sessions' },
    { name: 'Taper', fraction: 0.12, description: 'Volume reduction, maintain sharpness' },
  ],
  GENERAL_FITNESS: [
    { name: 'Base',  fraction: 0.50, description: 'Weeks 1–2 of rolling block' },
    { name: 'Build', fraction: 0.50, description: 'Weeks 3–4 — push harder before next base' },
  ],
}

function calendarTitle(s: SessionTemplate, mins: number, week: number, phase: Phase): string {
  const dur = mins >= 60
    ? `${Math.floor(mins / 60)}h${mins % 60 ? `${mins % 60}min` : ''}`
    : `${mins}min`
  return `${s.discipline} ${s.workoutType} - ${dur}`
}

function phaseName(goalType: GoalType, weekNum: number, totalWeeks: number): Phase {
  const phases = PHASES_BY_GOAL[goalType]
  let cumulative = 0
  for (const p of phases) {
    cumulative += Math.round(p.fraction * totalWeeks)
    if (weekNum <= cumulative) return p.name
  }
  return phases[phases.length - 1].name
}

function volumeMultiplier(weekNum: number, totalWeeks: number, phase: Phase): number {
  const recoveryWeek = weekNum % 4 === 0
  if (recoveryWeek) return 0.70

  if (phase === 'Taper') {
    const taperProgress = (weekNum - (totalWeeks - Math.round(PHASES_BY_GOAL.IRONMAN[3].fraction * totalWeeks))) / (totalWeeks * 0.13)
    return Math.max(0.50, 1.0 - taperProgress * 0.50)
  }
  const baseProgress = Math.min(weekNum / (totalWeeks * 0.75), 1.0)
  return 0.70 + baseProgress * 0.30
}

/**
 * Move the longest session in each week to a new day.
 * If the target day already has a session, swap the two.
 */
export function updatePlanLongSessionDay(plan: GeneratedPlan, newDay: DayOfWeek): GeneratedPlan {
  return {
    ...plan,
    weeks: plan.weeks.map(week => {
      const sorted = [...week.sessions].sort((a, b) => (b.durationMinutes ?? 0) - (a.durationMinutes ?? 0))
      const longSession = sorted[0]
      if (!longSession || longSession.dayOfWeek === newDay) return week

      const swapTarget = week.sessions.find(s => s.dayOfWeek === newDay)
      const oldDay = longSession.dayOfWeek

      return {
        ...week,
        sessions: week.sessions.map(s => {
          if (s === longSession) return { ...s, dayOfWeek: newDay }
          if (swapTarget && s === swapTarget) return { ...s, dayOfWeek: oldDay }
          return s
        }),
      }
    }),
  }
}

export function generatePlan(params: {
  goalType: GoalType
  raceDate: string | null
  totalWeeks: number
  trainingDays: DayOfWeek[]
  energyPreference: string
  startDate: string
}): GeneratedPlan {
  const { goalType, raceDate, totalWeeks, trainingDays, startDate } = params
  const templates = GOAL_TEMPLATES[goalType]
  const phaseDefs = PHASES_BY_GOAL[goalType]

  // Build phase summaries
  let cumWeek = 0
  const phases: PhaseSummary[] = phaseDefs.map((p) => {
    const wks = Math.max(1, Math.round(p.fraction * totalWeeks))
    const summary: PhaseSummary = { name: p.name, startWeek: cumWeek + 1, endWeek: cumWeek + wks, description: p.description }
    cumWeek += wks
    return summary
  })
  // Ensure last phase ends at totalWeeks
  phases[phases.length - 1].endWeek = totalWeeks

  // Assign templates to available training days
  // Saturday (6) always gets the long session if available
  const sortedDays = [...trainingDays].sort((a, b) => {
    if (a === 6) return 1  // Saturday last (long day)
    if (b === 6) return -1
    return a - b
  })

  // Pick which templates to use based on available days
  const longTemplates = templates.filter(t => t.isLong)
  const normalTemplates = templates.filter(t => !t.isLong)

  // Map templates to days: long session gets Saturday, others fill in order
  const dayTemplateMap: Record<number, SessionTemplate> = {}
  const hasSaturday = trainingDays.includes(6)
  const nonSatDays = sortedDays.filter(d => d !== 6)

  if (hasSaturday && longTemplates.length > 0) {
    dayTemplateMap[6] = longTemplates[0] // primary long on Saturday
  }

  // Wrap with modulo so goals with fewer templates than training days never skip a day
  const pool = normalTemplates.length > 0 ? normalTemplates : templates
  nonSatDays.forEach((day, i) => {
    dayTemplateMap[day] = pool[i % pool.length]
  })

  // If Saturday has no long template, assign next available
  if (hasSaturday && !dayTemplateMap[6]) {
    dayTemplateMap[6] = normalTemplates[normalTemplates.length - 1] ?? templates[0]
  }

  // Build weeks
  const weeks: PlanWeek[] = []
  let peakHours = 0

  for (let wk = 1; wk <= totalWeeks; wk++) {
    const phase = phaseName(goalType, wk, totalWeeks)
    const volMult = volumeMultiplier(wk, totalWeeks, phase)
    const isRecovery = wk % 4 === 0
    const buildMult = 1 + Math.min((wk - 1) / (totalWeeks * 0.6), 0.5)
    const isRaceWeek = !!raceDate && wk === totalWeeks

    const sessions: PlanSession[] = []

    if (!isRaceWeek) {
      for (const day of sortedDays) {
        const tmpl = dayTemplateMap[day]
        if (!tmpl) continue

        // Scale duration
        let mins = Math.round(tmpl.baseMins * volMult * buildMult / 5) * 5
        mins = Math.max(20, Math.min(mins, tmpl.isLong ? 360 : 120))

        // In taper, cap long sessions
        if (phase === 'Taper') mins = Math.round(mins * 0.6 / 5) * 5

        // Build phase adds harder descriptions
        const effectiveType = phase === 'Build' && tmpl.isHard
          ? tmpl.workoutType
          : phase === 'Base' ? 'Easy' : tmpl.workoutType

        const session: PlanSession = {
          dayOfWeek: day as DayOfWeek,
          discipline: tmpl.discipline,
          workoutType: effectiveType,
          durationMinutes: mins,
          description: isRecovery
            ? `Recovery week — ${tmpl.description.toLowerCase()}`
            : tmpl.description,
          calendarTitle: calendarTitle(tmpl, mins, wk, phase),
        }
        sessions.push(session)
      }
    }

    const totalMins = sessions.reduce((s, sess) => s + sess.durationMinutes, 0)
    const totalHours = Math.round((totalMins / 60) * 10) / 10
    if (totalHours > peakHours) peakHours = totalHours

    weeks.push({
      weekNumber: wk,
      phase: isRaceWeek ? 'Race Week' : phase,
      totalHours,
      sessions,
      notes: isRaceWeek
        ? 'Race week — rest, hydrate, and trust your training.'
        : isRecovery
          ? 'Recovery week — reduce intensity and volume, prioritise sleep and nutrition'
          : undefined,
    })
  }

  // Peak stats
  const longRun = goalType === 'IRONMAN' || goalType === 'MARATHON' || goalType === 'HALF_IRONMAN'
    ? Math.round((weeks[Math.floor(totalWeeks * 0.75)]?.sessions.find(s => s.discipline === 'RUN' && s.durationMinutes >= 90)?.durationMinutes ?? 0) / 9)
    : undefined

  const longRide = goalType === 'IRONMAN' || goalType === 'HALF_IRONMAN'
    ? Math.round((weeks[Math.floor(totalWeeks * 0.75)]?.sessions.find(s => s.discipline === 'BIKE' && s.durationMinutes >= 120)?.durationMinutes ?? 0) / 60 * 10) / 10 || undefined
    : undefined

  return {
    totalWeeks,
    startDate,
    raceDate,
    goalType,
    phases,
    weeks,
    peakStats: {
      longestRunMiles: longRun || undefined,
      longestRideHours: longRide || undefined,
      peakWeekHours: Math.round(peakHours * 10) / 10,
      sessionsPerWeek: trainingDays.length,
    },
  }
}
