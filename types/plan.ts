import type { DayOfWeek } from './index'

export interface CalendarConflict {
  workoutEventId: string
  workoutTitle: string
  workoutStart: string
  workoutEnd: string
  conflictingTitle: string
  conflictingStart: string
  conflictingEnd: string
  date: string
}

export type Discipline = 'RUN' | 'BIKE' | 'SWIM' | 'STRENGTH' | 'HYROX' | 'BRICK' | 'REST'
export type Phase = 'Base' | 'Build' | 'Peak' | 'Taper' | 'Race Week'

export interface PlanSession {
  dayOfWeek: DayOfWeek
  discipline: Discipline
  workoutType: string
  durationMinutes: number
  distance?: string
  description: string
  calendarTitle: string   // e.g. "RUN Easy - 45min"
}

export interface PlanWeek {
  weekNumber: number
  phase: Phase
  totalHours: number
  sessions: PlanSession[]
  notes?: string
}

export interface PhaseSummary {
  name: Phase
  startWeek: number
  endWeek: number
  description: string
}

export interface GeneratedPlan {
  totalWeeks: number
  startDate: string
  raceDate: string | null
  goalType: string
  phases: PhaseSummary[]
  weeks: PlanWeek[]
  peakStats: {
    longestRunMiles?: number
    longestRideHours?: number
    peakWeekHours: number
    sessionsPerWeek: number
  }
}
