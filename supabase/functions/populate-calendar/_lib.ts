/**
 * populate-calendar — pure logic library
 *
 * No Deno globals, no fetch, no Supabase.
 * Safe to import from both the Deno edge function and the Node test runner.
 */

// ── Types ─────────────────────────────────────────────────────────────────────

export interface RawEvent {
  id: string
  summary: string
  startMs: number
  endMs: number
  dateStr: string    // YYYY-MM-DD
  isSlotted: boolean
  isAllDay: boolean
}

export interface PlanSession {
  dayOfWeek: number
  discipline: string
  workoutType: string
  durationMinutes: number
  description: string
  calendarTitle: string
}

export interface PlanWeek {
  weekNumber: number
  sessions: PlanSession[]
}

export interface PlanJson {
  startDate: string
  totalWeeks: number
  raceDate?: string | null
  goalType?: string
  weeks: PlanWeek[]
}

export type SyncDecisionKind = 'create' | 'move' | 'title_update' | 'skip' | 'error'

export interface SyncDecision {
  kind: SyncDecisionKind
  weekNumber: number
  originalDayOfWeek: number    // session's planned day of week
  placedDayOfWeek: number      // actual placed day (may differ after conflict resolution)
  discipline: string
  effectiveWorkoutType: string
  effectiveTitle: string
  originalDate: string         // planned date
  placedDate: string           // actual placement date
  slot: Date | null            // null = no free slot found (error)
  effectiveDuration: number
  wasTruncated: boolean
  existingEventId: string | null
  conflictingWith: string | null
  changeDescription: string | null
  sessionDescription: string
}

export interface OrphanDelete {
  eventId: string
  summary: string
  dateStr: string
}

export interface ComputeSyncResult {
  decisions: SyncDecision[]
  orphanDeletes: OrphanDelete[]
  errors: string[]
  changes: string[]
  created: number
  moved: number
  skipped: number
  removed: number
}

export interface ComputeSyncParams {
  planJson: PlanJson
  allSlottedEvents: RawEvent[]
  allUserEvents: RawEvent[]
  prefMap: Record<string, unknown>
  utcOffsetMinutes?: number
}

// ── Constants ─────────────────────────────────────────────────────────────────

const ENERGY_START: Record<string, number> = {
  early_morning: 5,
  morning: 7,
  midday: 11,
  afternoon: 14,
  evening: 17,
}

// ── Pure helpers ──────────────────────────────────────────────────────────────

export function fmtDur(mins: number): string {
  return mins >= 60
    ? `${Math.floor(mins / 60)}h${mins % 60 ? `${mins % 60}min` : ''}`
    : `${mins}min`
}

/**
 * Apply a per-day intensity preference to a session's workout type and calendar title.
 * Returns unchanged values when intensity is undefined or 'No preference'.
 */
export function applyIntensity(
  discipline: string,
  workoutType: string,
  calendarTitle: string,
  durationMins: number,
  intensity: string | undefined,
): { workoutType: string; calendarTitle: string } {
  if (!intensity || intensity === 'No preference') return { workoutType, calendarTitle }

  const typeMap: Record<string, Record<string, string>> = {
    Easy:     { RUN: 'Easy',      BIKE: 'Easy',      SWIM: 'Easy',      STRENGTH: 'Light',   HYROX: 'Easy',     BRICK: 'Easy'      },
    Moderate: { RUN: 'Moderate',  BIKE: 'Moderate',  SWIM: 'Moderate',  STRENGTH: 'Moderate', HYROX: 'Moderate', BRICK: 'Moderate'  },
    Hard:     { RUN: 'Threshold', BIKE: 'Threshold', SWIM: 'Intervals', STRENGTH: 'Heavy',   HYROX: 'Race Sim', BRICK: 'Race Pace' },
  }

  const newType = typeMap[intensity]?.[discipline] ?? workoutType
  if (newType === workoutType) return { workoutType, calendarTitle }

  return { workoutType: newType, calendarTitle: `${discipline} ${newType} - ${fmtDur(durationMins)}` }
}

/**
 * Find the earliest free time slot on a given day that fits the session + gap buffers.
 *
 * Passes (in priority order):
 *  1. From preferred hour onward, skipping 9am–5pm work hours
 *  2. Evening (5pm+) if preferred was AM, or early morning if preferred was PM
 *  3. Before preferred hour, skipping work hours
 *  4. Work hours as absolute last resort
 *
 * Hard limits: 6am earliest, 8pm latest (local time via utcOffsetMins).
 */
export function findSlot(
  busy: { startMs: number; endMs: number }[],
  dateStr: string,
  preferredHour: number,
  durationMins: number,
  gapBefore: number,
  gapAfter: number,
  utcOffsetMins = 0,
  earliestHour = 6,
): Date | null {
  // Local midnight = UTC midnight − utcOffset
  const dayBaseMs = new Date(`${dateStr}T00:00:00Z`).getTime() - utcOffsetMins * 60000
  const EARLIEST   = Math.max(earliestHour, 6) * 60   // never before 6am local
  const LATEST     = 20 * 60                           // 8pm local
  const WORK_START = 9 * 60
  const WORK_END   = 17 * 60
  const clampedPref = Math.max(EARLIEST, Math.min(preferredHour * 60, LATEST))
  const isAmPref    = clampedPref < WORK_START  // preferred slot is before 9am

  function trySlot(mins: number): Date | null {
    if (mins < EARLIEST || mins >= LATEST) return null
    const blockStart = dayBaseMs + mins * 60000
    const blockEnd   = blockStart + (gapBefore + durationMins + gapAfter) * 60000
    return busy.some(b => blockEnd > b.startMs && blockStart < b.endMs)
      ? null
      : new Date(blockStart + gapBefore * 60000)  // actual session start (after gap)
  }

  // Pass 1: preferred hour onward, skip work hours
  for (let m = clampedPref; m < LATEST; m += 15) {
    if (m >= WORK_START && m < WORK_END) continue
    const s = trySlot(m); if (s) return s
  }
  // Pass 2: morning/evening split for multi-workout days
  if (isAmPref) {
    for (let m = WORK_END; m < LATEST; m += 15) {
      const s = trySlot(m); if (s) return s
    }
  } else {
    for (let m = EARLIEST; m < WORK_START; m += 15) {
      const s = trySlot(m); if (s) return s
    }
  }
  // Pass 3: before preferred hour, skip work hours
  for (let m = EARLIEST; m < clampedPref; m += 15) {
    if (m >= WORK_START && m < WORK_END) continue
    const s = trySlot(m); if (s) return s
  }
  // Pass 4: work hours as last resort
  for (let m = WORK_START; m < WORK_END; m += 15) {
    const s = trySlot(m); if (s) return s
  }
  return null
}

/**
 * When the target day is fully blocked, find a slot on a nearby day in the same week.
 * Searches up to ±3 days from the original day.
 * Respects morning/evening split if one session is already placed on the alternate day.
 */
export function findAlternativeDaySlot(
  weekNumber: number,
  originalDow: number,
  planStart: Date,
  userBusy: Map<string, { startMs: number; endMs: number; title: string }[]>,
  placedByDay: Map<string, { startMs: number; endMs: number }[]>,
  preferredHour: number,
  durationMins: number,
  gapBefore: number,
  gapAfter: number,
  utcOffsetMins = 0,
  earliestHour = 6,
): { slot: Date; dateStr: string; dayOfWeek: number } | null {
  const weekStart = new Date(planStart)
  weekStart.setDate(planStart.getDate() + (weekNumber - 1) * 7)

  for (let offset = 1; offset <= 3; offset++) {
    for (const dir of [1, -1]) {
      const altDow     = ((originalDow + dir * offset) % 7 + 7) % 7
      const altDate    = new Date(weekStart)
      altDate.setDate(weekStart.getDate() + ((altDow - weekStart.getDay() + 7) % 7))
      const altDateStr = altDate.toISOString().split('T')[0]

      const alreadyPlaced = placedByDay.get(altDateStr) ?? []
      const dayBusy = [...(userBusy.get(altDateStr) ?? []), ...alreadyPlaced]

      // If a morning session is already placed here, push new session to evening
      const localMidnightMs = new Date(`${altDateStr}T00:00:00Z`).getTime() - utcOffsetMins * 60000
      const hasMorningSession = alreadyPlaced.some(p => {
        const localHour = (p.startMs - localMidnightMs) / 3600000
        return localHour >= earliestHour && localHour < 13
      })
      const adjustedHour = hasMorningSession ? 17 : preferredHour

      const slot = findSlot(dayBusy, altDateStr, adjustedHour, durationMins, gapBefore, gapAfter, utcOffsetMins, earliestHour)
      if (slot) return { slot, dateStr: altDateStr, dayOfWeek: altDow }
    }
  }
  return null
}

// ── Date utilities ────────────────────────────────────────────────────────────

/**
 * Parse a YYYY-MM-DD string as LOCAL midnight.
 *
 * JavaScript's `new Date('2025-01-13')` parses as UTC midnight, which means
 * in UTC-4 (US Eastern) it lands on Jan 12 local time — making getDate(),
 * getDay(), and setDate() all compute the wrong day.
 *
 * Using `new Date(y, m-1, d)` creates LOCAL midnight, so all local-calendar
 * arithmetic (getDate, getDay, setDate) is timezone-safe.
 */
function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, m - 1, d)
}

// ── Main sync logic ───────────────────────────────────────────────────────────

/**
 * computeSync — pure scheduling engine.
 *
 * Takes the plan, existing calendar events, and user preferences.
 * Returns a set of decisions (what to create/move/skip) and orphan deletes,
 * with NO side effects. The caller executes the decisions via the calendar API.
 */
export function computeSync(params: ComputeSyncParams): ComputeSyncResult {
  const {
    planJson,
    allSlottedEvents,
    allUserEvents,
    prefMap,
    utcOffsetMinutes = 0,
  } = params

  const globalPreferredHour = ENERGY_START[(prefMap['energy_preference'] as string) ?? 'morning'] ?? 7
  const gapBefore       = (prefMap['minimum_gap_before_minutes'] as number) ?? 30
  const gapAfter        = (prefMap['minimum_gap_after_minutes']  as number) ?? 45
  const intensityByDay  = (prefMap['intensity_by_day']  as Record<string, string>)                                         ?? {}
  const timeWindows     = (prefMap['time_windows']      as Record<string, { startTime: string; durationMinutes: number }> | null) ?? {}
  const hardBlockedTimes = (prefMap['hard_blocked_times'] as { id: string; dayOfWeek: number; startTime: string; endTime: string }[] | null) ?? []

  function getPreferredHour(dow: number): number {
    const win = timeWindows[String(dow)]
    return win?.startTime ? parseInt(win.startTime.split(':')[0], 10) : globalPreferredHour
  }
  function getEarliestHour(dow: number): number {
    const win = timeWindows[String(dow)]
    return win?.startTime ? parseInt(win.startTime.split(':')[0], 10) : 6
  }
  function getWindowCap(dow: number): number | null {
    const win = timeWindows[String(dow)]
    return win?.durationMinutes ?? null
  }

  // ── Index existing Slotted events by title+date ───────────────────────────
  const slottedIndex = new Map<string, RawEvent>()
  for (const e of allSlottedEvents) slottedIndex.set(`${e.summary}|${e.dateStr}`, e)

  // ── Build user-busy map by date ───────────────────────────────────────────
  const userBusy = new Map<string, { startMs: number; endMs: number; title: string }[]>()
  for (const e of allUserEvents) {
    if (!userBusy.has(e.dateStr)) userBusy.set(e.dateStr, [])
    userBusy.get(e.dateStr)!.push({ startMs: e.startMs, endMs: e.endMs, title: e.summary })
  }

  // ── Pre-populate with hard blocked times ─────────────────────────────────
  // Use parseLocalDate so getDate()/getDay()/setDate() work correctly in all
  // timezones. new Date('YYYY-MM-DD') parses as UTC midnight which is the
  // previous day in negative-offset zones (e.g. US Eastern = UTC-4).
  const planStart = parseLocalDate(planJson.startDate)
  const timeMax   = planJson.raceDate
    ? parseLocalDate(planJson.raceDate)
    : new Date(planStart.getTime() + planJson.totalWeeks * 7 * 24 * 60 * 60 * 1000)

  if (hardBlockedTimes.length > 0) {
    for (let d = new Date(planStart); d < timeMax; d.setDate(d.getDate() + 1)) {
      const dow      = d.getDay()
      const matching = hardBlockedTimes.filter(b => b.dayOfWeek === dow)
      if (!matching.length) continue
      const ds    = d.toISOString().split('T')[0]
      const dayMs = new Date(`${ds}T00:00:00Z`).getTime() - utcOffsetMinutes * 60000
      if (!userBusy.has(ds)) userBusy.set(ds, [])
      for (const b of matching) {
        const [sh, sm] = b.startTime.split(':').map(Number)
        const [eh, em] = b.endTime.split(':').map(Number)
        userBusy.get(ds)!.push({
          startMs: dayMs + (sh * 60 + sm) * 60000,
          endMs:   dayMs + (eh * 60 + em) * 60000,
          title:   'Blocked',
        })
      }
    }
  }

  // ── Main loop ─────────────────────────────────────────────────────────────
  const placedByDay      = new Map<string, { startMs: number; endMs: number }[]>()
  const matchedSlottedIds = new Set<string>()
  const decisions:    SyncDecision[] = []
  const orphanDeletes: OrphanDelete[] = []
  const errors:   string[] = []
  const changes:  string[] = []
  let created = 0, moved = 0, skipped = 0, removed = 0

  for (const week of planJson.weeks) {
    for (const session of week.sessions) {

      // ── Calculate target date ───────────────────────────────────────────
      const target = new Date(planStart)
      target.setDate(planStart.getDate() + (week.weekNumber - 1) * 7)
      const diff = (session.dayOfWeek - target.getDay() + 7) % 7
      target.setDate(target.getDate() + diff)
      const dateStr = target.toISOString().split('T')[0]

      // Never place a workout on the race date itself
      if (planJson.raceDate && dateStr === planJson.raceDate) { skipped++; continue }

      // ── Apply intensity preference ──────────────────────────────────────
      const dayIntensity = intensityByDay[String(session.dayOfWeek)]
      const adjusted     = applyIntensity(session.discipline, session.workoutType, session.calendarTitle, session.durationMinutes, dayIntensity)
      const effectiveType = adjusted.workoutType

      // ── Apply time-window cap (truncation) ─────────────────────────────
      const windowCap       = getWindowCap(session.dayOfWeek)
      const effectiveDuration = windowCap && session.durationMinutes > windowCap
        ? windowCap
        : session.durationMinutes
      const wasTruncated = effectiveDuration < session.durationMinutes

      const effectiveTitle = wasTruncated
        ? `${session.discipline} ${effectiveType} - ${fmtDur(effectiveDuration)}`
        : adjusted.calendarTitle

      if (wasTruncated) {
        changes.push(
          `Shortened "${session.discipline} ${effectiveType}" on ${dateStr} from ${fmtDur(session.durationMinutes)} to ${fmtDur(effectiveDuration)} (fits your ${fmtDur(windowCap!)} window)`
        )
      }

      // ── Look up existing event ──────────────────────────────────────────
      const key     = `${effectiveTitle}|${dateStr}`
      const keyOrig = `${session.calendarTitle}|${dateStr}`

      // Week date range (for finding events moved within the same week)
      const wStart = (() => { const d = new Date(planStart); d.setDate(planStart.getDate() + (week.weekNumber - 1) * 7); return d.toISOString().split('T')[0] })()
      const wEnd   = (() => { const d = new Date(planStart); d.setDate(planStart.getDate() + week.weekNumber * 7 - 1); return d.toISOString().split('T')[0] })()

      const existing =
        slottedIndex.get(key) ??
        slottedIndex.get(keyOrig) ??
        // Week-range fallback: find an event with the right title anywhere in this week.
        // MUST exclude already-matched events — without this guard, two sessions with
        // the same title (e.g. two "RUN Easy - 40min" days) both claim the same event,
        // causing them to fight over it and oscillate on every sync.
        allSlottedEvents.find(e =>
          !matchedSlottedIds.has(e.id) &&
          (e.summary === effectiveTitle || e.summary === session.calendarTitle) &&
          e.dateStr >= wStart && e.dateStr <= wEnd
        )
      if (existing) matchedSlottedIds.add(existing.id)

      // ── Per-day preferred hour and morning/evening split ────────────────
      const dayPreferredHour = getPreferredHour(session.dayOfWeek)
      const dayEarliestHour  = getEarliestHour(session.dayOfWeek)
      const dayUserBusy      = userBusy.get(dateStr) ?? []
      const dayPlaced        = placedByDay.get(dateStr) ?? []
      const allDayBusy       = [...dayUserBusy, ...dayPlaced]

      const localMidnightMs  = new Date(`${dateStr}T00:00:00Z`).getTime() - utcOffsetMinutes * 60000
      const hasMorningPlaced = dayPlaced.some(p => {
        const h = (p.startMs - localMidnightMs) / 3600000
        return h >= dayEarliestHour && h < 13
      })
      const effectiveDayHour = hasMorningPlaced ? 17 : dayPreferredHour

      // ── Existing event path ─────────────────────────────────────────────
      if (existing) {
        const titleChanged = existing.summary !== effectiveTitle
        // True when the event was found via week-range fallback on a different day
        // (e.g. long session day preference changed — event is in the right week
        // but on the wrong day). Must be treated as a move, not a skip.
        const existingOnWrongDay = existing.dateStr !== dateStr
        const gapBeforeMs  = gapBefore * 60000
        const gapAfterMs   = gapAfter  * 60000
        const hasConflict  = dayUserBusy.some(b =>
          (existing.endMs + gapAfterMs) > b.startMs &&
          (existing.startMs - gapBeforeMs) < b.endMs
        )

        if (!hasConflict && !titleChanged && !existingOnWrongDay) {
          // Perfect — event is on the correct day, correct title, no conflict
          skipped++
          if (!placedByDay.has(dateStr)) placedByDay.set(dateStr, [])
          placedByDay.get(dateStr)!.push({ startMs: existing.startMs, endMs: existing.endMs })
          decisions.push({ kind: 'skip', weekNumber: week.weekNumber, originalDayOfWeek: session.dayOfWeek, placedDayOfWeek: session.dayOfWeek, discipline: session.discipline, effectiveWorkoutType: effectiveType, effectiveTitle, originalDate: dateStr, placedDate: dateStr, slot: new Date(existing.startMs), effectiveDuration, wasTruncated, existingEventId: existing.id, conflictingWith: null, changeDescription: null, sessionDescription: session.description })
          continue
        }

        const conflictingEvent = dayUserBusy.find(b =>
          existing.endMs > b.startMs && existing.startMs < b.endMs
        )
        const dayFullyBlocked =
          conflictingEvent?.isAllDay ??
          dayUserBusy.some(b => (b.endMs - b.startMs) >= 23 * 60 * 60 * 1000)

        let newSlot: Date | null = null
        let newDateStr = dateStr
        let newDow     = session.dayOfWeek

        if (!hasConflict && !existingOnWrongDay) {
          // Title/intensity changed only — keep existing time and day
          newSlot = new Date(existing.startMs)
        } else if (!hasConflict && existingOnWrongDay) {
          // Day-preference change — find a slot on the new target date
          newSlot = findSlot(allDayBusy, dateStr, effectiveDayHour, effectiveDuration, gapBefore, gapAfter, utcOffsetMinutes, dayEarliestHour)
          // If target day is also blocked, try nearby days
          if (!newSlot) {
            const alt = findAlternativeDaySlot(week.weekNumber, session.dayOfWeek, planStart, userBusy, placedByDay, effectiveDayHour, effectiveDuration, gapBefore, gapAfter, utcOffsetMinutes, dayEarliestHour)
            if (alt) { newSlot = alt.slot; newDateStr = alt.dateStr; newDow = alt.dayOfWeek }
          }
        } else if (dayFullyBlocked) {
          const alt = findAlternativeDaySlot(week.weekNumber, session.dayOfWeek, planStart, userBusy, placedByDay, effectiveDayHour, effectiveDuration, gapBefore, gapAfter, utcOffsetMinutes, dayEarliestHour)
          if (alt) { newSlot = alt.slot; newDateStr = alt.dateStr; newDow = alt.dayOfWeek }
        } else {
          newSlot = findSlot(allDayBusy, dateStr, effectiveDayHour, effectiveDuration, gapBefore, gapAfter, utcOffsetMinutes, dayEarliestHour)
        }

        if (!newSlot) {
          errors.push(`Wk${week.weekNumber} ${session.discipline} ${dateStr}: no free slot this week`)
          decisions.push({ kind: 'error', weekNumber: week.weekNumber, originalDayOfWeek: session.dayOfWeek, placedDayOfWeek: session.dayOfWeek, discipline: session.discipline, effectiveWorkoutType: effectiveType, effectiveTitle, originalDate: dateStr, placedDate: dateStr, slot: null, effectiveDuration, wasTruncated, existingEventId: existing.id, conflictingWith: conflictingEvent?.title ?? null, changeDescription: null, sessionDescription: session.description })
          continue
        }

        const newEndMs = newSlot.getTime() + effectiveDuration * 60000
        if (!placedByDay.has(newDateStr)) placedByDay.set(newDateStr, [])
        placedByDay.get(newDateStr)!.push({ startMs: newSlot.getTime(), endMs: newEndMs })

        if (hasConflict || existingOnWrongDay) {
          moved++
          let changeDesc: string
          if (existingOnWrongDay && !hasConflict) {
            changeDesc = `Moved "${effectiveTitle}" from ${existing.dateStr} to ${newDateStr}`
          } else if (newDateStr !== dateStr) {
            changeDesc = `Moved "${effectiveTitle}" from ${dateStr} to ${newDateStr} — day blocked`
          } else {
            changeDesc = `Rescheduled "${effectiveTitle}" on ${newDateStr} — conflicts with "${conflictingEvent?.title ?? 'a calendar event'}"`
          }
          changes.push(changeDesc)
          decisions.push({ kind: 'move', weekNumber: week.weekNumber, originalDayOfWeek: session.dayOfWeek, placedDayOfWeek: newDow, discipline: session.discipline, effectiveWorkoutType: effectiveType, effectiveTitle, originalDate: dateStr, placedDate: newDateStr, slot: newSlot, effectiveDuration, wasTruncated, existingEventId: existing.id, conflictingWith: conflictingEvent?.title ?? null, changeDescription: changeDesc, sessionDescription: session.description })
        } else {
          // Title/intensity update only — no conflict, event on correct day
          skipped++
          decisions.push({ kind: 'title_update', weekNumber: week.weekNumber, originalDayOfWeek: session.dayOfWeek, placedDayOfWeek: newDow, discipline: session.discipline, effectiveWorkoutType: effectiveType, effectiveTitle, originalDate: dateStr, placedDate: newDateStr, slot: newSlot, effectiveDuration, wasTruncated, existingEventId: existing.id, conflictingWith: null, changeDescription: null, sessionDescription: session.description })
        }

      } else {
        // ── Create path ───────────────────────────────────────────────────
        let createSlot    = findSlot(allDayBusy, dateStr, effectiveDayHour, effectiveDuration, gapBefore, gapAfter, utcOffsetMinutes, dayEarliestHour)
        let createDateStr = dateStr
        let createDow     = session.dayOfWeek

        if (!createSlot) {
          const alt = findAlternativeDaySlot(week.weekNumber, session.dayOfWeek, planStart, userBusy, placedByDay, effectiveDayHour, effectiveDuration, gapBefore, gapAfter, utcOffsetMinutes, dayEarliestHour)
          if (alt) { createSlot = alt.slot; createDateStr = alt.dateStr; createDow = alt.dayOfWeek }
        }

        if (!createSlot) {
          errors.push(`Wk${week.weekNumber} ${session.discipline} ${dateStr}: no free slot this week`)
          decisions.push({ kind: 'error', weekNumber: week.weekNumber, originalDayOfWeek: session.dayOfWeek, placedDayOfWeek: session.dayOfWeek, discipline: session.discipline, effectiveWorkoutType: effectiveType, effectiveTitle, originalDate: dateStr, placedDate: dateStr, slot: null, effectiveDuration, wasTruncated, existingEventId: null, conflictingWith: null, changeDescription: null, sessionDescription: session.description })
          continue
        }

        created++
        const changeDesc = createDateStr !== dateStr
          ? `Added "${effectiveTitle}" on ${createDateStr} (moved from blocked ${dateStr})`
          : `Added "${effectiveTitle}" on ${createDateStr}`
        changes.push(changeDesc)
        decisions.push({ kind: 'create', weekNumber: week.weekNumber, originalDayOfWeek: session.dayOfWeek, placedDayOfWeek: createDow, discipline: session.discipline, effectiveWorkoutType: effectiveType, effectiveTitle, originalDate: dateStr, placedDate: createDateStr, slot: createSlot, effectiveDuration, wasTruncated, existingEventId: null, conflictingWith: null, changeDescription: changeDesc, sessionDescription: session.description })

        const newEndMs = createSlot.getTime() + effectiveDuration * 60000
        if (!placedByDay.has(createDateStr)) placedByDay.set(createDateStr, [])
        placedByDay.get(createDateStr)!.push({ startMs: createSlot.getTime(), endMs: newEndMs })
      }
    }
  }

  // ── Orphan cleanup ────────────────────────────────────────────────────────
  for (const event of allSlottedEvents) {
    if (!matchedSlottedIds.has(event.id)) {
      // Never orphan-delete the Race Day event — it's not a plan session,
      // it's a fixed marker created once and kept permanently.
      if (planJson.raceDate && event.summary.startsWith('Race Day') && event.dateStr === planJson.raceDate) {
        continue
      }
      removed++
      changes.push(`Removed "${event.summary}" on ${event.dateStr} (session moved to new day)`)
      orphanDeletes.push({ eventId: event.id, summary: event.summary, dateStr: event.dateStr })
    }
  }

  return { decisions, orphanDeletes, errors, changes, created, moved, skipped, removed }
}
