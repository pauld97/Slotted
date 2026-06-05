export type GoalType =
  | 'IRONMAN'
  | 'HALF_IRONMAN'
  | 'MARATHON'
  | 'HYROX'
  | 'GENERAL_FITNESS'

export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6 // 0=Sun, 6=Sat

export type IntensityLevel = 'Easy' | 'Hard' | 'No preference'

export interface TimeWindow {
  startTime: string   // "HH:MM" 24h
  durationMinutes: number
}

export interface OnboardingData {
  goalType: GoalType | null
  raceDate: string | null
  trainingDays: DayOfWeek[]
  timeWindows: Partial<Record<DayOfWeek, TimeWindow>>
  calendarConnected: boolean
}

export interface ExplicitPreferences {
  longSessionDay: DayOfWeek
  weekdayDurationCapMinutes: number
  hardBlockedTimes: BlockedTime[]
  intensityByDay: Partial<Record<DayOfWeek, IntensityLevel>>
  minimumGapBeforeMinutes: number
  minimumGapAfterMinutes: number
  preferredRestDays: DayOfWeek[]
}

export interface BlockedTime {
  id: string
  dayOfWeek: DayOfWeek
  startTime: string
  endTime: string
}

export interface UserGoal {
  id: string
  user_id: string
  goal_type: GoalType
  race_date: string | null
  training_days_per_week: number
  created_at: string
}

export interface UserPreference {
  id: string
  user_id: string
  preference_type: string
  preference_key: string
  preference_value: unknown
  source: 'explicit' | 'implicit'
  created_at: string
  updated_at: string
}

export interface PreferenceSuggestion {
  id: string
  user_id: string
  suggestion_type: string
  pattern_description: string
  suggested_preference_key: string
  suggested_preference_value: unknown
  times_observed: number
  status: 'pending' | 'confirmed' | 'dismissed' | 'permanently_dismissed'
  created_at: string
  resolved_at: string | null
}

export interface Workout {
  id: string
  plan_id: string
  week_number: number
  day_of_week: DayOfWeek
  discipline: string
  workout_type: string
  duration_minutes: number | null
  distance: string | null
  calendar_event_id: string | null
  completed: boolean
  scheduled_date: string | null
  actual_start_time: string | null
  actual_duration_minutes: number | null
  rescheduled_count: number
  last_rescheduled_at: string | null
}

export const DAY_NAMES: Record<DayOfWeek, string> = {
  0: 'Sunday',
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
}

export const DAY_SHORT: Record<DayOfWeek, string> = {
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
}

export const GOAL_META: Record<
  GoalType,
  { label: string; description: string; minWeeks: number; maxWeeks: number; icon: string }
> = {
  IRONMAN: {
    label: 'IRONMAN 140.6',
    description: '20–24 week build. Swim, bike, and run. Long ride peaks at 5–6 hours, long run at ~20 miles.',
    minWeeks: 20,
    maxWeeks: 24,
    icon: '🔱',
  },
  HALF_IRONMAN: {
    label: 'Half IRONMAN 70.3',
    description: '16–20 week build. Three disciplines at reduced peak volume. Long ride peaks at 3–4 hours.',
    minWeeks: 16,
    maxWeeks: 20,
    icon: '⚡',
  },
  MARATHON: {
    label: 'Marathon',
    description: '16–18 week build. Run-focused with 1–2 cross-training sessions. Long run peaks at 20–22 miles.',
    minWeeks: 16,
    maxWeeks: 18,
    icon: '🏃',
  },
  HYROX: {
    label: 'HYROX',
    description: '12–16 week build. Running plus Hyrox-specific circuits simulating all 8 functional stations.',
    minWeeks: 12,
    maxWeeks: 16,
    icon: '💪',
  },
  GENERAL_FITNESS: {
    label: 'General Fitness',
    description: 'Rolling 4-week blocks with no taper. 3–5 sessions per week, mix of cardio and strength.',
    minWeeks: 4,
    maxWeeks: 999,
    icon: '🎯',
  },
}
