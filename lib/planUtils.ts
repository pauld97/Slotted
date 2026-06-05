import { differenceInDays, parseISO } from 'date-fns'
import type { GeneratedPlan, PlanSession, PlanWeek } from '../types/plan'

export function getPlanProgress(plan: GeneratedPlan): number {
  const today = new Date()
  const start = parseISO(plan.startDate)
  const end = plan.raceDate
    ? parseISO(plan.raceDate)
    : new Date(start.getTime() + plan.totalWeeks * 7 * 24 * 60 * 60 * 1000)
  const total = Math.max(differenceInDays(end, start), 1)
  const passed = differenceInDays(today, start)
  return Math.min(Math.max(Math.round((passed / total) * 100), 0), 100)
}

export function getCurrentWeek(plan: GeneratedPlan): PlanWeek | null {
  const daysSince = differenceInDays(new Date(), parseISO(plan.startDate))
  if (daysSince < 0) return plan.weeks[0] ?? null
  const weekNum = Math.min(Math.floor(daysSince / 7) + 1, plan.totalWeeks)
  return plan.weeks.find(w => w.weekNumber === weekNum) ?? null
}

export function getTodaySessions(plan: GeneratedPlan): PlanSession[] {
  const week = getCurrentWeek(plan)
  if (!week) return []
  const dow = new Date().getDay()
  return week.sessions.filter(s => s.dayOfWeek === dow)
}

export function getNextSession(plan: GeneratedPlan): {
  session: PlanSession; weekNumber: number; daysAway: number
} | null {
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const start = parseISO(plan.startDate)

  for (const week of plan.weeks) {
    const weekStart = new Date(start.getTime() + (week.weekNumber - 1) * 7 * 24 * 60 * 60 * 1000)
    const sorted = [...week.sessions].sort((a, b) => a.dayOfWeek - b.dayOfWeek)
    for (const session of sorted) {
      const d = new Date(weekStart)
      d.setDate(d.getDate() + ((session.dayOfWeek - d.getDay() + 7) % 7))
      d.setHours(0, 0, 0, 0)
      if (d >= today) {
        return { session, weekNumber: week.weekNumber, daysAway: differenceInDays(d, today) }
      }
    }
  }
  return null
}
