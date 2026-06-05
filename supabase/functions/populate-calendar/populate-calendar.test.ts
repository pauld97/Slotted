/**
 * populate-calendar test suite
 *
 * Run:  node --experimental-strip-types supabase/functions/populate-calendar/populate-calendar.test.ts
 *
 * Tests pure scheduling logic — no network, no DB, no credentials needed.
 * Covers: findSlot, applyIntensity, and end-to-end computeSync scenarios.
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  findSlot,
  findAlternativeDaySlot,
  applyIntensity,
  computeSync,
  fmtDur,
  type RawEvent,
  type PlanJson,
  type PlanSession,
} from './_lib.ts'

// ── Test helpers ──────────────────────────────────────────────────────────────

const UTC = 0  // all tests run in UTC+0 for deterministic time assertions

/** Milliseconds from UTC midnight for a given date */
function dayBaseMs(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00Z`).getTime()
}

/** UTC hour (0-23) of a Date object */
function utcHour(d: Date): number { return d.getUTCHours() }
function utcMin(d: Date): number  { return d.getUTCMinutes() }

function makeUserEvent(summary: string, dateStr: string, startHour: number, endHour: number): RawEvent {
  const base = dayBaseMs(dateStr)
  return { id: `u_${summary}`, summary, startMs: base + startHour * 3600000, endMs: base + endHour * 3600000, dateStr, isSlotted: false, isAllDay: false }
}

function makeAllDayEvent(summary: string, dateStr: string): RawEvent {
  const base = dayBaseMs(dateStr)
  return { id: `ad_${summary}`, summary, startMs: base, endMs: base + 24 * 3600000, dateStr, isSlotted: false, isAllDay: true }
}

function makeSlottedEvent(summary: string, dateStr: string, startHour: number, durationMins: number): RawEvent {
  const base = dayBaseMs(dateStr)
  return { id: `s_${summary}_${dateStr}`, summary, startMs: base + startHour * 3600000, endMs: base + startHour * 3600000 + durationMins * 60000, dateStr, isSlotted: true, isAllDay: false }
}

/** Build a minimal PlanJson with the given sessions all in week 1. */
function makePlan(
  startDate: string,
  sessions: Array<{ dayOfWeek: number; discipline: string; workoutType: string; durationMinutes: number; calendarTitle?: string }>,
  raceDate?: string,
): PlanJson {
  const planSessions: PlanSession[] = sessions.map(s => ({
    dayOfWeek: s.dayOfWeek,
    discipline: s.discipline,
    workoutType: s.workoutType,
    durationMinutes: s.durationMinutes,
    description: `${s.discipline} ${s.workoutType}`,
    calendarTitle: s.calendarTitle ?? `${s.discipline} ${s.workoutType} - ${fmtDur(s.durationMinutes)}`,
  }))
  return { startDate, totalWeeks: 1, raceDate: raceDate ?? null, weeks: [{ weekNumber: 1, sessions: planSessions }] }
}

const defaultPrefs: Record<string, unknown> = {
  energy_preference: 'morning',
  minimum_gap_before_minutes: 0,
  minimum_gap_after_minutes: 0,
}

// ═════════════════════════════════════════════════════════════════════════════
// findSlot
// ═════════════════════════════════════════════════════════════════════════════

describe('findSlot', () => {

  test('returns slot at preferred hour when no conflicts', () => {
    const slot = findSlot([], '2025-01-13', 7, 60, 0, 0, UTC)
    assert.ok(slot !== null, 'should find a slot')
    assert.equal(utcHour(slot!), 7)
    assert.equal(utcMin(slot!), 0)
  })

  test('skips work hours (9am–5pm) on pass 1 and lands at 5pm', () => {
    // preferred=9am, nothing blocking, should skip work hours and land at 5pm
    const slot = findSlot([], '2025-01-13', 9, 60, 0, 0, UTC)
    assert.ok(slot !== null)
    assert.equal(utcHour(slot!), 17, 'should land at 5pm when preferred=9am (work hours)')
  })

  test('respects gapBefore — actual session start is after the gap', () => {
    // preferred=7am, gapBefore=30min → block occupies 7:00-8:45, session starts at 7:30
    const slot = findSlot([], '2025-01-13', 7, 60, 30, 45, UTC)
    assert.ok(slot !== null)
    assert.equal(utcHour(slot!), 7)
    assert.equal(utcMin(slot!), 30, 'session should start 30 min after block start')
  })

  test('avoids a conflicting user event', () => {
    // 7am–8am meeting, preferred=7, 60min session, no gaps
    // Pass 1: 7am blocked, 7:15 blocked, ..., 8am not blocked → returns 8am
    // But 8am–9am is fine (not work hours 9am–5pm), so session lands at 8am
    const base = dayBaseMs('2025-01-13')
    const busy = [{ startMs: base + 7 * 3600000, endMs: base + 8 * 3600000 }]
    const slot = findSlot(busy, '2025-01-13', 7, 60, 0, 0, UTC)
    assert.ok(slot !== null)
    assert.equal(utcHour(slot!), 8)
  })

  test('respects gap buffers around a conflict', () => {
    // gapAfter=30min, user event 8:00–9:00, preferred=7, 60min session
    // At 7:00: block=7:00–8:30 (60min session +30min after). 8:30 > 8:00 → conflict
    // At 7:15: block=7:15–8:45 → conflict
    // At 7:30: block=7:30–9:00 → touches 8:00 start? blockEnd=9:00, b.startMs=8:00 → 9:00>8:00 && 7:30<9:00 → conflict
    // At 7:45: block=7:45–9:15 → conflict (9:15>8:00 && 7:45<9:00)
    // 8am–5pm is work hours, skipped in pass 1
    // Pass 2 (evening): 5pm → available → returns 5pm
    const base = dayBaseMs('2025-01-13')
    const busy = [{ startMs: base + 8 * 3600000, endMs: base + 9 * 3600000 }]
    const slot = findSlot(busy, '2025-01-13', 7, 60, 0, 30, UTC)
    assert.ok(slot !== null)
    assert.ok(utcHour(slot!) >= 17, 'gap buffer should push session out of morning into evening')
  })

  test('never returns a slot before 6am', () => {
    // preferred=5am → clamped to 6am
    const slot = findSlot([], '2025-01-13', 5, 60, 0, 0, UTC)
    assert.ok(slot !== null)
    assert.ok(utcHour(slot!) >= 6, 'should never start before 6am')
  })

  test('never returns a slot at or after 8pm', () => {
    // Completely blocked day except 7pm–8pm
    const base = dayBaseMs('2025-01-13')
    const busy = [
      { startMs: base + 6 * 3600000,  endMs: base + 19 * 3600000 },  // 6am–7pm blocked
      { startMs: base + 20 * 3600000, endMs: base + 24 * 3600000 },  // 8pm–midnight blocked (LATEST=20*60)
    ]
    // Only 7pm–8pm is free, but LATEST = 20*60 = 8pm, so 7pm (1140 mins) < 1200 → should be available
    const slot = findSlot(busy, '2025-01-13', 7, 60, 0, 0, UTC)
    // 7pm=1260 mins ... wait, LATEST=20*60=1200 mins (8pm). 7pm=19*60=1140. 1140<1200 so it's checked.
    // block at 7pm: blockStart=7pm, blockEnd=8pm. busy[1] starts at 8pm. blockEnd(8pm) > b.startMs(8pm)? No, 8pm is not > 8pm.
    // Actually: 7pm block: startMs = 7pm, endMs = 7pm+60min = 8pm.
    // busy[1]: startMs=8pm, endMs=midnight.
    // Conflict check: blockEnd(8pm) > b.startMs(8pm)? → 8pm > 8pm → false. No conflict! → returns 7pm
    assert.ok(slot !== null)
    assert.equal(utcHour(slot!), 19, 'should find 7pm slot')
  })

  test('returns null when the day is fully blocked', () => {
    const base = dayBaseMs('2025-01-13')
    const busy = [{ startMs: base, endMs: base + 24 * 3600000 }]
    const slot = findSlot(busy, '2025-01-13', 7, 60, 0, 0, UTC)
    assert.equal(slot, null)
  })

  test('falls back to work hours when all other slots are taken', () => {
    const base = dayBaseMs('2025-01-13')
    // Block everything except 9am–11am (work hours) — passes 1-3 skip work hours,
    // so pass 4 is the only path; first work-hours slot is 9am.
    const busy = [
      { startMs: base + 6  * 3600000, endMs: base + 9  * 3600000 },  // 6am–9am blocked
      { startMs: base + 11 * 3600000, endMs: base + 24 * 3600000 },  // 11am–midnight blocked
    ]
    const slot = findSlot(busy, '2025-01-13', 7, 60, 0, 0, UTC)
    assert.ok(slot !== null)
    assert.equal(utcHour(slot!), 9, 'should fall back to 9am (first available work-hours slot)')
  })

})

// ═════════════════════════════════════════════════════════════════════════════
// applyIntensity
// ═════════════════════════════════════════════════════════════════════════════

describe('applyIntensity', () => {

  test('returns unchanged when intensity is undefined', () => {
    const r = applyIntensity('RUN', 'Easy', 'RUN Easy - 45min', 45, undefined)
    assert.equal(r.workoutType, 'Easy')
    assert.equal(r.calendarTitle, 'RUN Easy - 45min')
  })

  test('returns unchanged when intensity is "No preference"', () => {
    const r = applyIntensity('RUN', 'Easy', 'RUN Easy - 45min', 45, 'No preference')
    assert.equal(r.workoutType, 'Easy')
  })

  test('Hard on RUN → Threshold, title updated', () => {
    const r = applyIntensity('RUN', 'Easy', 'RUN Easy - 45min', 45, 'Hard')
    assert.equal(r.workoutType, 'Threshold')
    assert.equal(r.calendarTitle, 'RUN Threshold - 45min')
  })

  test('Hard on SWIM → Intervals', () => {
    const r = applyIntensity('SWIM', 'Base', 'SWIM Base - 40min', 40, 'Hard')
    assert.equal(r.workoutType, 'Intervals')
  })

  test('Hard on HYROX → Race Sim', () => {
    const r = applyIntensity('HYROX', 'Circuit', 'HYROX Circuit - 1h', 60, 'Hard')
    assert.equal(r.workoutType, 'Race Sim')
  })

  test('Easy on STRENGTH → Light', () => {
    const r = applyIntensity('STRENGTH', 'Compound', 'STRENGTH Compound - 1h', 60, 'Easy')
    assert.equal(r.workoutType, 'Light')
  })

  test('calendarTitle reflects new workoutType and original duration', () => {
    const r = applyIntensity('BIKE', 'Endurance', 'BIKE Endurance - 1h30min', 90, 'Hard')
    assert.equal(r.workoutType, 'Threshold')
    assert.equal(r.calendarTitle, 'BIKE Threshold - 1h30min')
  })

})

// ═════════════════════════════════════════════════════════════════════════════
// computeSync scenarios
// ═════════════════════════════════════════════════════════════════════════════

// Week 1 of a plan starting Monday 2025-01-13 (Mon)
const PLAN_START = '2025-01-13'  // Monday

describe('computeSync', () => {

  // ── Scenario 1: clean first sync, no conflicts ────────────────────────────
  test('creates session at preferred hour when no conflicts', () => {
    const plan = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 45 }])
    const r = computeSync({ planJson: plan, allSlottedEvents: [], allUserEvents: [], prefMap: defaultPrefs, utcOffsetMinutes: UTC })

    assert.equal(r.created, 1)
    assert.equal(r.moved, 0)
    assert.equal(r.decisions.length, 1)
    assert.equal(r.decisions[0].kind, 'create')
    assert.equal(r.decisions[0].placedDate, '2025-01-13')  // stayed on Monday
    assert.ok(r.decisions[0].slot !== null)
    // preferred=morning (7am), gapBefore=0 → session at 7am
    assert.equal(utcHour(r.decisions[0].slot!), 7)
  })

  // ── Scenario 2: existing event, no conflict → skip ────────────────────────
  test('skips session when existing event has no conflict', () => {
    const title = 'RUN Easy - 45min'
    const plan  = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 45, calendarTitle: title }])
    const existing = makeSlottedEvent(title, '2025-01-13', 7, 45)
    const r = computeSync({ planJson: plan, allSlottedEvents: [existing], allUserEvents: [], prefMap: defaultPrefs })

    assert.equal(r.skipped, 1)
    assert.equal(r.created, 0)
    assert.equal(r.decisions[0].kind, 'skip')
    assert.equal(r.decisions[0].existingEventId, existing.id)
  })

  // ── Scenario 3: user event conflicts → session rescheduled ────────────────
  test('moves session when user event conflicts', () => {
    const title   = 'RUN Easy - 45min'
    const plan    = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 45, calendarTitle: title }])
    const slotted = makeSlottedEvent(title, '2025-01-13', 7, 45)        // existing at 7am
    const conflict = makeUserEvent('Standup', '2025-01-13', 7, 8)       // user event 7am–8am
    const r = computeSync({ planJson: plan, allSlottedEvents: [slotted], allUserEvents: [conflict], prefMap: defaultPrefs })

    assert.equal(r.moved, 1, 'should count as moved')
    assert.equal(r.decisions[0].kind, 'move')
    assert.equal(r.decisions[0].conflictingWith, 'Standup')
    // Session should be rescheduled to a time after the meeting (8am or later, not work hours → evening)
    assert.ok(r.decisions[0].slot !== null)
    assert.ok(utcHour(r.decisions[0].slot!) >= 8, 'should be rescheduled after the conflict')
  })

  // ── Scenario 4: all-day block → session moves to alternative day ──────────
  test('moves session to next day when original day has all-day block', () => {
    const plan    = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 45 }])
    const allDay  = makeAllDayEvent('Conference', '2025-01-13')   // Monday all-day
    const r = computeSync({ planJson: plan, allSlottedEvents: [], allUserEvents: [allDay], prefMap: defaultPrefs })

    assert.equal(r.created, 1)
    const d = r.decisions[0]
    assert.equal(d.kind, 'create')
    assert.notEqual(d.placedDate, '2025-01-13', 'should NOT be placed on the blocked Monday')
    // findAlternativeDaySlot searches ±1 day first → Tuesday 2025-01-14
    assert.equal(d.placedDate, '2025-01-14', 'should land on Tuesday')
  })

  // ── Scenario 5: time-window cap → session truncated ───────────────────────
  test('truncates session to time-window cap', () => {
    const plan = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Long', durationMinutes: 120 }])
    const prefs = { ...defaultPrefs, time_windows: { '1': { startTime: '07:00', durationMinutes: 60 } } }  // 60min cap Mon
    const r = computeSync({ planJson: plan, allSlottedEvents: [], allUserEvents: [], prefMap: prefs })

    assert.equal(r.decisions[0].wasTruncated, true)
    assert.equal(r.decisions[0].effectiveDuration, 60, 'session should be capped at 60 min')
    assert.ok(r.changes.some(c => c.includes('Shortened')), 'should record a Shortened change')
  })

  // ── Scenario 6: two sessions same day → morning + evening split ───────────
  test('places two sessions on the same day in AM and PM slots', () => {
    const plan = makePlan(PLAN_START, [
      { dayOfWeek: 1, discipline: 'RUN',      workoutType: 'Easy',     durationMinutes: 45 },
      { dayOfWeek: 1, discipline: 'STRENGTH', workoutType: 'Compound', durationMinutes: 60 },
    ])
    const r = computeSync({ planJson: plan, allSlottedEvents: [], allUserEvents: [], prefMap: defaultPrefs })

    assert.equal(r.created, 2)
    const slots = r.decisions.map(d => utcHour(d.slot!))
    const hasAM = slots.some(h => h < 13)
    const hasPM = slots.some(h => h >= 17)
    assert.ok(hasAM && hasPM, `AM+PM split expected, got hours ${slots.join(', ')}`)
  })

  // ── Scenario 7: intensity preference → workout type overridden ────────────
  test('applies intensity preference to session type', () => {
    const plan = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 45 }])
    const prefs = { ...defaultPrefs, intensity_by_day: { '1': 'Hard' } }  // Hard on Monday
    const r = computeSync({ planJson: plan, allSlottedEvents: [], allUserEvents: [], prefMap: prefs })

    assert.equal(r.decisions[0].effectiveWorkoutType, 'Threshold', 'Hard on RUN should become Threshold')
    assert.ok(r.decisions[0].effectiveTitle.includes('Threshold'))
  })

  // ── Scenario 8: orphan cleanup ────────────────────────────────────────────
  test('removes orphaned Slotted events not in the plan', () => {
    const plan = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 45 }])
    // An old event from when the long session was on Monday — now long session was moved to Saturday
    const orphan = makeSlottedEvent('RUN Long - 2h', '2025-01-13', 8, 120)
    const r = computeSync({ planJson: plan, allSlottedEvents: [orphan], allUserEvents: [], prefMap: defaultPrefs })

    assert.equal(r.removed, 1)
    assert.equal(r.orphanDeletes.length, 1)
    assert.equal(r.orphanDeletes[0].eventId, orphan.id)
  })

  // ── Scenario 9: race date — no session scheduled on that day ─────────────
  test('skips session that falls on the race date', () => {
    // Plan with 1 session on dayOfWeek=1. Race date is also 2025-01-13 (Mon).
    const plan = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 45 }], '2025-01-13')
    const r = computeSync({ planJson: plan, allSlottedEvents: [], allUserEvents: [], prefMap: defaultPrefs })

    assert.equal(r.created, 0, 'no workout should be created on race day')
    assert.equal(r.decisions.filter(d => d.kind === 'create').length, 0)
  })

  // ── Scenario 10: hard blocked time → session avoids the window ────────────
  test('respects hard blocked time window', () => {
    // Block 7am–8am on Mondays. Session preferred=7am should land elsewhere.
    const plan = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 45 }])
    const prefs = {
      ...defaultPrefs,
      hard_blocked_times: [{ id: 'b1', dayOfWeek: 1, startTime: '07:00', endTime: '08:00' }],
    }
    const r = computeSync({ planJson: plan, allSlottedEvents: [], allUserEvents: [], prefMap: prefs })

    assert.equal(r.created, 1)
    const slot = r.decisions[0].slot!
    // Session must NOT start at 7am (blocked). Should be at 8am or later (but 8-9 is pre-work, so 8am is fine)
    assert.ok(
      !(utcHour(slot) === 7 && utcMin(slot) === 0),
      `slot should not be at 7:00am (blocked), got ${utcHour(slot)}:${String(utcMin(slot)).padStart(2,'0')}`
    )
  })

  // ── Scenario 11: incremental — existing event matches, no change ──────────
  test('returns skipped=1 created=0 when existing event is already correct', () => {
    const title   = 'RUN Easy - 45min'
    const plan    = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 45, calendarTitle: title }])
    const slotted = makeSlottedEvent(title, '2025-01-13', 7, 45)
    const r = computeSync({ planJson: plan, allSlottedEvents: [slotted], allUserEvents: [], prefMap: defaultPrefs })

    assert.equal(r.created, 0)
    assert.equal(r.moved, 0)
    assert.equal(r.skipped, 1)
    assert.equal(r.errors.length, 0)
  })

  // ── Scenario 12: title_update — intensity changed, no conflict ────────────
  test('emits title_update when intensity changes but no conflict', () => {
    const oldTitle = 'RUN Easy - 45min'
    const plan     = makePlan(PLAN_START, [{ dayOfWeek: 1, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 45, calendarTitle: oldTitle }])
    const slotted  = makeSlottedEvent(oldTitle, '2025-01-13', 7, 45)
    const prefs    = { ...defaultPrefs, intensity_by_day: { '1': 'Hard' } }  // now Hard → Threshold
    const r = computeSync({ planJson: plan, allSlottedEvents: [slotted], allUserEvents: [], prefMap: prefs })

    assert.equal(r.decisions[0].kind, 'title_update')
    assert.equal(r.decisions[0].effectiveWorkoutType, 'Threshold')
    assert.equal(r.decisions[0].existingEventId, slotted.id, 'should reuse existing event ID')
  })

  // ── Scenario 13: long session day change — event moves to new day ─────────
  // Regression test for bug where event was found via week-range fallback and
  // incorrectly skipped (existingOnWrongDay treated as no-change).
  test('moves long session to new target day when long session day pref changes', () => {
    const title = 'RUN Long - 2h'
    // Plan now has the long session on Sunday (dayOfWeek=0)
    // '2025-01-13' is Monday. Sunday of that week is '2025-01-19'.
    const plan = makePlan(PLAN_START, [{ dayOfWeek: 0, discipline: 'RUN', workoutType: 'Long', durationMinutes: 120, calendarTitle: title }])
    // But the event is still on Saturday (dayOfWeek=6 = '2025-01-18') from before the pref change
    const slotted = makeSlottedEvent(title, '2025-01-18', 8, 120)  // Saturday
    const r = computeSync({ planJson: plan, allSlottedEvents: [slotted], allUserEvents: [], prefMap: defaultPrefs })

    assert.equal(r.moved, 1, 'should count as a move')
    assert.equal(r.created, 0)
    const d = r.decisions[0]
    assert.equal(d.kind, 'move')
    assert.equal(d.originalDate, '2025-01-19', 'target date should be Sunday')
    assert.equal(d.placedDate, '2025-01-19', 'should land on Sunday')
    assert.equal(d.existingEventId, slotted.id, 'should reuse the existing event (not create a new one)')
    assert.ok(d.changeDescription?.includes('2025-01-18'), 'change description should mention the old date')
    assert.ok(d.changeDescription?.includes('2025-01-19'), 'change description should mention the new date')
  })

  // ── Scenario 15: two same-title sessions — week-range doesn't double-match ─
  // Regression for the Friday↔Sunday oscillation bug: when two sessions share
  // the same calendarTitle (e.g. two "RUN Easy - 40min" sessions per week),
  // the week-range fallback was matching the same event to both sessions,
  // causing them to endlessly fight over it on every sync.
  test('two sessions with same title each claim their own event, not the same one', () => {
    // Plan: Friday (5) and Sunday (0) both have 'RUN Easy - 40min'
    // Calendar: one event on Saturday (wrong day for both — messy state)
    const title = 'RUN Easy - 40min'
    const plan = makePlan(PLAN_START, [
      { dayOfWeek: 5, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 40, calendarTitle: title },
      { dayOfWeek: 0, discipline: 'RUN', workoutType: 'Easy', durationMinutes: 40, calendarTitle: title },
    ])
    // Only one existing event — on Saturday (wrong day for both sessions)
    const saturdayEvent = makeSlottedEvent(title, '2025-01-18', 8, 40)  // Saturday

    const r = computeSync({ planJson: plan, allSlottedEvents: [saturdayEvent], allUserEvents: [], prefMap: defaultPrefs })

    // saturdayEvent should be claimed by exactly ONE session (the first to process it)
    // and the other session should CREATE a new event — not fight over the same one
    assert.equal(r.decisions.filter(d => d.existingEventId === saturdayEvent.id).length, 1,
      'saturdayEvent should only be matched to one session')

    // Total decisions: 1 move (claims saturdayEvent) + 1 create (other session gets new event)
    const moves   = r.decisions.filter(d => d.kind === 'move')
    const creates = r.decisions.filter(d => d.kind === 'create')
    assert.equal(moves.length + creates.length, 2, 'one move + one create (not two moves of same event)')

    // On a SECOND sync, all events are in correct positions — should be all-skip
    // (Simulate by providing events at the placed positions from the first sync)
    const fridayEvent  = makeSlottedEvent(title, '2025-01-17', 8, 40)
    const sundayEvent  = makeSlottedEvent(title, '2025-01-19', 8, 40)
    const r2 = computeSync({ planJson: plan, allSlottedEvents: [fridayEvent, sundayEvent], allUserEvents: [], prefMap: defaultPrefs })

    assert.equal(r2.moved, 0, 'second sync: no moves — events already on correct days')
    assert.equal(r2.created, 0, 'second sync: no creates')
    assert.equal(r2.skipped, 2, 'second sync: both sessions skipped (stable)')
  })

  // ── Scenario 14: skip stays skip when event is already on correct day ─────
  test('does not move event when it is already on the correct day', () => {
    const title   = 'RUN Long - 2h'
    const plan    = makePlan(PLAN_START, [{ dayOfWeek: 6, discipline: 'RUN', workoutType: 'Long', durationMinutes: 120, calendarTitle: title }])
    const slotted = makeSlottedEvent(title, '2025-01-18', 8, 120)  // Saturday — correct day
    const r = computeSync({ planJson: plan, allSlottedEvents: [slotted], allUserEvents: [], prefMap: defaultPrefs })

    assert.equal(r.skipped, 1, 'already on correct day — should skip')
    assert.equal(r.moved, 0)
    assert.equal(r.decisions[0].kind, 'skip')
  })

})
