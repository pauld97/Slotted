import { useEffect, useState, useMemo, useCallback, useRef } from 'react'
import { View, Text, ScrollView, Pressable, SafeAreaView, ActivityIndicator, useWindowDimensions, RefreshControl, PanResponder } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { format, addDays, startOfWeek } from 'date-fns'
import { useAuth } from '../../context/AuthContext'
import { supabase } from '../../lib/supabase'
import { SlottedMark } from '../../components/ui/SlottedMark'
import Svg, { Path } from 'react-native-svg'
import type { GeneratedPlan, PlanSession, PlanWeek, Discipline } from '../../types/plan'

// ── Constants ─────────────────────────────────────────────────────────────────

const HOUR_HEIGHT = 54
const START_HOUR = 0    // 12am
const END_HOUR = 24     // 12am next day (full 24 hours)
const TOTAL_HOURS = END_HOUR - START_HOUR
const GRID_HEIGHT = TOTAL_HOURS * HOUR_HEIGHT
const TIME_COL_W = 46

const DISCIPLINE_COLOR: Record<Discipline, string> = {
  RUN: '#22c55e', BIKE: '#3b82f6', SWIM: '#14b8a6',
  STRENGTH: '#f97316', HYROX: '#ef4444', BRICK: '#a855f7', REST: '#525252',
}

const DISCIPLINE_ICON: Partial<Record<string, string>> = {
  RUN: '🏃', BIKE: '🚴', SWIM: '🏊', STRENGTH: '🏋️', HYROX: '💪', BRICK: '🔄', REST: '😴',
}

const DISCIPLINE_ABBR: Partial<Record<string, string>> = {
  RUN: 'Run', BIKE: 'Bike', SWIM: 'Swim', STRENGTH: 'Lift', HYROX: 'Hyrox', BRICK: 'Brick',
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface WeekDay {
  date: Date
  dateStr: string
  isToday: boolean
  sessions: PlanSession[]
  phase: string | null
}

interface CalEventData { id: string; title: string; startDT: string; endDT: string; startMs: number; isSlotted: boolean }
interface DayEvents { slotted: CalEventData[]; user_events: CalEventData[] }

// ── Helpers ───────────────────────────────────────────────────────────────────

function buildWeekDays(plan: GeneratedPlan, weekOffset: number): WeekDay[] {
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const refDate = addDays(today, weekOffset * 7)
  const weekStart = startOfWeek(refDate, { weekStartsOn: 1 })
  const [sy, sm, sd] = plan.startDate.split('-').map(Number)
  const planStart = new Date(sy, sm - 1, sd)

  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(weekStart, i)
    const daysSince = Math.floor((date.getTime() - planStart.getTime()) / 86400000)
    const weekNum = Math.floor(daysSince / 7) + 1
    const dow = date.getDay()
    const week: PlanWeek | undefined = daysSince >= 0 && daysSince < plan.totalWeeks * 7
      ? plan.weeks.find(w => w.weekNumber === weekNum) : undefined
    const sessions = week ? week.sessions.filter(s => s.dayOfWeek === dow) : []
    return { date, dateStr: format(date, 'yyyy-MM-dd'), isToday: date.getTime() === today.getTime(), sessions, phase: week?.phase ?? null }
  })
}

// Full 24h array
const HOURS = Array.from({ length: TOTAL_HOURS }, (_, i) => START_HOUR + i)

function hourLabel(h: number): string {
  if (h === 0) return '12AM'
  if (h === 12) return '12PM'
  return h < 12 ? `${h}AM` : `${h - 12}PM`
}

function eventTop(dtStr: string): number {
  const d = new Date(dtStr)
  return (d.getHours() + d.getMinutes() / 60) * HOUR_HEIGHT
}

function eventHeight(startStr: string, endStr: string): number {
  const dur = (new Date(endStr).getTime() - new Date(startStr).getTime()) / 60000
  return Math.max(28, (dur / 60) * HOUR_HEIGHT)
}

function defaultSessionTop(sessionIndex: number, totalSessions: number): number {
  const morningHour = 7
  const eveningHour = 18
  if (totalSessions === 1) return morningHour * HOUR_HEIGHT
  return sessionIndex === 0 ? morningHour * HOUR_HEIGHT : eveningHour * HOUR_HEIGHT
}

// ── Chevrons ─────────────────────────────────────────────────────────────────

function ChevLeft() {
  return <Svg width="16" height="16" viewBox="0 0 24 24" fill="none"><Path d="M15 18l-6-6 6-6" stroke="#7A7A7E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></Svg>
}
function ChevRight() {
  return <Svg width="16" height="16" viewBox="0 0 24 24" fill="none"><Path d="M9 18l6-6-6-6" stroke="#7A7A7E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></Svg>
}

// ── Screen ────────────────────────────────────────────────────────────────────

export default function CalendarScreen() {
  const { user, loading: authLoading } = useAuth()
  const [plan, setPlan] = useState<GeneratedPlan | null>(null)
  const [loadingPlan, setLoadingPlan] = useState(true)
  const [weekOffset, setWeekOffset] = useState(0)
  const [calEventsByDate, setCalEventsByDate] = useState<Record<string, DayEvents>>({})
  const [loadingWeek, setLoadingWeek] = useState(false)
  const { width: screenWidth } = useWindowDimensions()
  const verticalScrollRef = useRef<ScrollView>(null)
  const initialScrollDone = useRef(false)

  const DAY_COL_W = (screenWidth - TIME_COL_W) / 7

  // ── Swipe to change week ───────────────────────────────────────────────────
  // PanResponder intercepts horizontal gestures (|dx| > |dy| * 1.5) to change weeks.
  // Vertical gestures pass through to the ScrollView.
  const swipePan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dx, dy }) =>
        Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5,
      onPanResponderRelease: (_, { dx, vx }) => {
        if (dx < -40 || vx < -0.35) setWeekOffset(o => o + 1)
        else if (dx > 40 || vx > 0.35) setWeekOffset(o => o - 1)
      },
    })
  ).current

  useEffect(() => {
    if (!authLoading && !user) router.replace('/auth')
  }, [user, authLoading])

  useFocusEffect(
    useCallback(() => {
      if (user) loadPlan()
    }, [user])
  )

  async function loadPlan() {
    if (!user) return
    setLoadingPlan(true)
    const { data } = await supabase.from('training_plans').select('plan_json').eq('user_id', user.id)
      .order('generated_at', { ascending: false }).limit(1).single()
    setPlan(data?.plan_json ?? null)
    setLoadingPlan(false)
  }

  const weekDays = useMemo(() => plan ? buildWeekDays(plan, weekOffset) : [], [plan, weekOffset])

  // Load events for all 7 days whenever weekOffset changes
  useEffect(() => {
    if (!user || weekDays.length === 0) return
    loadWeekEvents()
  }, [weekOffset, user, weekDays.map(d => d.dateStr).join(',')])

  async function loadWeekEvents() {
    if (!user || weekDays.length === 0) return
    const uncached = weekDays.filter(d => !calEventsByDate[d.dateStr])
    if (uncached.length === 0) return
    setLoadingWeek(true)
    const results = await Promise.allSettled(
      uncached.map(d => supabase.functions.invoke('get-day-events', { body: { userId: user.id, dateStr: d.dateStr } }))
    )
    const updates: Record<string, DayEvents> = {}
    results.forEach((r, i) => {
      if (r.status === 'fulfilled' && r.value.data?.ok) {
        updates[uncached[i].dateStr] = r.value.data
      }
    })
    setCalEventsByDate(prev => ({ ...prev, ...updates }))
    setLoadingWeek(false)
  }

  const now = new Date()
  const nowTop = (now.getHours() + now.getMinutes() / 60) * HOUR_HEIGHT
  const showNowLine = weekOffset === 0 && now.getHours() < END_HOUR

  const weekLabel = weekDays.length > 0 ? (() => {
    const s = weekDays[0].date; const e = weekDays[6].date
    return s.getMonth() === e.getMonth()
      ? `${format(s, 'MMM d')}–${format(e, 'd')}`
      : `${format(s, 'MMM d')} – ${format(e, 'MMM d')}`
  })() : ''

  const trainingInfo = useMemo(() => {
    if (!plan || weekDays.length === 0) return null
    const [sy, sm, sd] = plan.startDate.split('-').map(Number)
    const planStart = new Date(sy, sm - 1, sd)
    const daysSince = Math.floor((weekDays[0].date.getTime() - planStart.getTime()) / 86400000)
    const wk = Math.floor(daysSince / 7) + 1
    if (wk < 1 || wk > plan.totalWeeks) return null
    const phase = weekDays.find(d => d.phase)?.phase ?? null
    return { weekNum: wk, phase }
  }, [plan, weekDays])

  if (authLoading || loadingPlan) {
    return <View style={{ flex: 1, backgroundColor: '#0F0F0F', alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color="#3B82F6" /></View>
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#0F0F0F' }}>
      {/* Header */}
      <View style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 10, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <View>
          <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E', letterSpacing: 2, textTransform: 'uppercase', marginBottom: 2 }}>
            Weekly
          </Text>
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 26, color: '#FAFAFA', letterSpacing: -0.5 }}>
            Calendar
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 4 }}>
          <SlottedMark size={20} variant="color" />
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, letterSpacing: -0.3, color: '#FAFAFA' }}>slotted</Text>
        </View>
      </View>

      {/* Week navigation bar */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: '#242427' }}>
        <Pressable onPress={() => setWeekOffset(o => o - 1)} style={{ padding: 10 }}>
          <ChevLeft />
        </Pressable>
        <Pressable onPress={() => setWeekOffset(0)} style={{ flex: 1, alignItems: 'center' }}>
          <Text style={{ fontFamily: 'SpaceGrotesk-Medium', fontSize: 13, color: weekOffset === 0 ? '#3B82F6' : '#FAFAFA', letterSpacing: -0.2 }}>
            {weekOffset === 0 ? 'This Week' : weekLabel}
          </Text>
          {trainingInfo && (
            <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9, color: '#7A7A7E', letterSpacing: 0.5, marginTop: 2 }}>
              WK {trainingInfo.weekNum} · {trainingInfo.phase?.toUpperCase()}
              {loadingWeek ? '  ·  loading…' : ''}
            </Text>
          )}
        </Pressable>
        <Pressable onPress={() => setWeekOffset(o => o + 1)} style={{ padding: 10 }}>
          <ChevRight />
        </Pressable>
      </View>

      {!plan ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
          <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 15, color: '#7A7A7E', textAlign: 'center' }}>
            No training plan yet.{'\n'}Complete onboarding to get started.
          </Text>
        </View>
      ) : (
        <>
          {/* Sticky day-header row — no vertical lines, SpaceGrotesk font */}
          <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#242427' }}>
            <View style={{ width: TIME_COL_W }} />
            {weekDays.map((day, i) => (
              <View key={day.dateStr} style={{ width: DAY_COL_W, alignItems: 'center', paddingVertical: 7 }}>
                <Text style={{ fontFamily: 'SpaceGrotesk-Medium', fontSize: 11, color: day.isToday ? '#3B82F6' : '#7A7A7E', letterSpacing: 0 }}>
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]}
                </Text>
                <View style={{
                  width: 28, height: 28, borderRadius: 14, marginTop: 3,
                  backgroundColor: day.isToday ? '#3B82F6' : 'transparent',
                  alignItems: 'center', justifyContent: 'center',
                }}>
                  <Text style={{
                    fontFamily: day.isToday ? 'SpaceGrotesk-SemiBold' : 'SpaceGrotesk-Regular',
                    fontSize: 14,
                    color: day.isToday ? '#FAFAFA' : '#FAFAFA',
                  }}>
                    {format(day.date, 'd')}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          {/* Swipeable + scrollable time grid */}
          <View style={{ flex: 1 }} {...swipePan.panHandlers}>
            <ScrollView
              ref={verticalScrollRef}
              style={{ flex: 1 }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ height: GRID_HEIGHT }}
              refreshControl={
                <RefreshControl
                  refreshing={loadingWeek}
                  onRefresh={() => { setCalEventsByDate({}); loadWeekEvents() }}
                  tintColor="#3B82F6"
                  title="Refreshing…"
                  titleColor="#7A7A7E"
                />
              }
              onLayout={() => {
                if (!initialScrollDone.current) {
                  initialScrollDone.current = true
                  // Scroll to 7am by default (index 7 * HOUR_HEIGHT from top)
                  const targetHour = showNowLine ? Math.max(0, now.getHours() - 2) : 7
                  verticalScrollRef.current?.scrollTo({ y: targetHour * HOUR_HEIGHT, animated: false })
                }
              }}
            >
              <View style={{ flexDirection: 'row', height: GRID_HEIGHT }}>
                {/* Time labels — no vertical line on right */}
                <View style={{ width: TIME_COL_W }}>
                  {HOURS.map(h => (
                    <View key={h} style={{ height: HOUR_HEIGHT, justifyContent: 'flex-start', paddingTop: 4, paddingRight: 6, alignItems: 'flex-end' }}>
                      <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 9, color: '#7A7A7E' }}>
                        {hourLabel(h)}
                      </Text>
                    </View>
                  ))}
                </View>

                {/* Day columns — no vertical borders */}
                {weekDays.map((day) => {
                  const events = calEventsByDate[day.dateStr]
                  const slottedEvents = events?.slotted ?? []
                  const userEvents = events?.user_events ?? []

                  return (
                    <View key={day.dateStr} style={{ width: DAY_COL_W, height: GRID_HEIGHT, position: 'relative', backgroundColor: day.isToday ? 'rgba(59,130,246,0.04)' : 'transparent' }}>
                      {/* "Now" line */}
                      {showNowLine && day.isToday && (
                        <View style={{ position: 'absolute', top: nowTop, left: 0, right: 0, height: 2, backgroundColor: '#3B82F6', zIndex: 10 }}>
                          <View style={{ position: 'absolute', left: -3, top: -3, width: 8, height: 8, borderRadius: 4, backgroundColor: '#3B82F6' }} />
                        </View>
                      )}

                      {/* Subtle hour marks (horizontal dots only, no full lines) */}
                      {HOURS.map((_, i) => (
                        <View key={i} style={{ position: 'absolute', top: i * HOUR_HEIGHT, left: 0, right: 0, height: 1, backgroundColor: 'rgba(255,255,255,0.04)' }} />
                      ))}

                      {/* Slotted workout events */}
                      {slottedEvents.map((ev, i) => {
                        const top = eventTop(ev.startDT)
                        const height = eventHeight(ev.startDT, ev.endDT)
                        const discipline = ev.title.split(' ')[0] as Discipline
                        const color = DISCIPLINE_COLOR[discipline] ?? '#3B82F6'
                        const icon = DISCIPLINE_ICON[discipline] ?? '🏃'
                        if (top < 0 || top > GRID_HEIGHT) return null
                        return (
                          <View key={i} style={{ position: 'absolute', top, left: 2, right: 2, height: Math.min(height, GRID_HEIGHT - top), backgroundColor: `${color}55`, borderLeftWidth: 3, borderLeftColor: color, borderRadius: 8, padding: 4, overflow: 'hidden' }}>
                            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 2 }}>
                              <Text style={{ fontSize: 9 }}>{icon}</Text>
                              <Text style={{ fontFamily: 'SpaceGrotesk-Medium', fontSize: 8, color, flex: 1 }}>
                                {ev.title}
                              </Text>
                            </View>
                          </View>
                        )
                      })}

                      {/* User calendar events */}
                      {userEvents.map((ev, i) => {
                        const top = eventTop(ev.startDT)
                        const height = eventHeight(ev.startDT, ev.endDT)
                        if (top < 0 || top > GRID_HEIGHT) return null
                        return (
                          <View key={i} style={{ position: 'absolute', top, left: 2, right: 2, height: Math.min(height, GRID_HEIGHT - top), backgroundColor: '#2A2A2F', borderLeftWidth: 3, borderLeftColor: '#7A7A7E', borderRadius: 8, padding: 4, overflow: 'hidden' }}>
                            <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 8, color: '#FAFAFA' }}>
                              {ev.title}
                            </Text>
                          </View>
                        )
                      })}

                      {/* Plan sessions fallback (no calendar data yet) */}
                      {slottedEvents.length === 0 && day.sessions.map((s, i) => {
                        const top = defaultSessionTop(i, day.sessions.length)
                        const height = Math.max(28, ((s.durationMinutes ?? 60) / 60) * HOUR_HEIGHT)
                        const color = DISCIPLINE_COLOR[s.discipline] ?? '#3B82F6'
                        const icon = DISCIPLINE_ICON[s.discipline] ?? '🏃'
                        return (
                          <View key={i} style={{ position: 'absolute', top, left: 2, right: 2, height: Math.min(height, GRID_HEIGHT - top), backgroundColor: `${color}55`, borderLeftWidth: 3, borderLeftColor: color, borderRadius: 8, padding: 4, overflow: 'hidden' }}>
                            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 2 }}>
                              <Text style={{ fontSize: 9 }}>{icon}</Text>
                              <Text style={{ fontFamily: 'SpaceGrotesk-Medium', fontSize: 8, color, flex: 1 }}>
                                {s.calendarTitle ?? (DISCIPLINE_ABBR[s.discipline] ?? s.discipline)}
                              </Text>
                            </View>
                          </View>
                        )
                      })}
                    </View>
                  )
                })}
              </View>
            </ScrollView>
          </View>
        </>
      )}
    </SafeAreaView>
  )
}
