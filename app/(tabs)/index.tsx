import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { View, Text, ScrollView, Pressable, SafeAreaView, ActivityIndicator, Alert, Animated, useWindowDimensions, RefreshControl } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { format, addDays, parseISO } from 'date-fns'
import { useAuth } from '../../context/AuthContext'
import { supabase } from '../../lib/supabase'
import { generatePlan } from '../../lib/planGenerator'
import { getCurrentWeek } from '../../lib/planUtils'
import { appendSyncLog, getSyncLog, buildSyncAlertBody, type SyncLogEntry } from '../../lib/syncLog'
import { PlanReview } from '../../components/plan/PlanReview'
import type { GeneratedPlan, PlanSession, PlanWeek, Discipline, CalendarConflict } from '../../types/plan'
import type { GoalType, DayOfWeek } from '../../types'
import { GOAL_META } from '../../types'
import { SlottedMark } from '../../components/ui/SlottedMark'

// ── Constants ────────────────────────────────────────────────────────────────

const DISCIPLINE_COLOR: Record<Discipline, string> = {
  RUN: '#22c55e', BIKE: '#3b82f6', SWIM: '#14b8a6',
  STRENGTH: '#f97316', HYROX: '#ef4444', BRICK: '#a855f7', REST: '#525252',
}

const DISCIPLINE_ABBR: Partial<Record<string, string>> = {
  RUN: 'RUN', BIKE: 'BIKE', SWIM: 'SWIM', STRENGTH: 'STR', HYROX: 'HRX', BRICK: 'BRK', REST: 'REST',
}

const DISCIPLINE_ICON: Partial<Record<string, string>> = {
  RUN: '🏃', BIKE: '🚴', SWIM: '🏊', STRENGTH: '🏋️', HYROX: '💪', BRICK: '🔄', REST: '😴',
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface CalEventData { id: string; title: string; startDT: string; endDT: string; startMs: number; isSlotted: boolean }

// ── Helpers ───────────────────────────────────────────────────────────────────

function getTodayFromPlan(plan: GeneratedPlan): { sessions: PlanSession[]; weekNumber: number | null; phase: string | null } {
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const dow = today.getDay()
  const [sy, sm, sd] = plan.startDate.split('-').map(Number)
  const planStart = new Date(sy, sm - 1, sd)
  const daysSince = Math.floor((today.getTime() - planStart.getTime()) / 86400000)
  if (daysSince < 0 || daysSince >= plan.totalWeeks * 7) return { sessions: [], weekNumber: null, phase: null }
  const weekNum = Math.floor(daysSince / 7) + 1
  const week = plan.weeks.find(w => w.weekNumber === weekNum)
  const sessions = week ? week.sessions.filter(s => s.dayOfWeek === dow) : []
  return { sessions, weekNumber: weekNum, phase: week?.phase ?? null }
}

function getCoachTip(session: PlanSession, weekNumber: number, totalWeeks: number, phase: string): string {
  const isRecovery = weekNumber % 4 === 0
  const isLoaded = weekNumber % 4 === 3
  const pct = weekNumber / totalWeeks
  const isLate = pct > 0.7
  const isMid = pct > 0.4 && pct <= 0.7

  if (isRecovery) {
    return [
      `Recovery week — your body isn't getting weaker, it's getting stronger. Adaptation happens here.`,
      `This is a deload week. Sleep more, eat well, and trust the process.`,
    ][weekNumber % 2]
  }
  const loadedPrefix = isLoaded ? "Loaded week — " : ""
  const latePrefix = isLate ? "You've come a long way. " : isMid ? "You're in the thick of it. " : ""

  const tips: Record<string, string[]> = {
    Easy:      [`${latePrefix}Easy means fully aerobic — breathing steady, able to hold a conversation.`, `${loadedPrefix}This feels slow because it should be. You're building the engine.`],
    Long:      [`${latePrefix}The long session is your most important this week. Start easy and stay that way.`, `${loadedPrefix}Fuel early, stay consistent. You're building stamina speed work can't buy.`],
    Tempo:     [`${latePrefix}${loadedPrefix}Tempo is controlled discomfort — hard, unable to speak more than a few words.`, `Find your pace in the first 5 minutes and don't deviate.`],
    Threshold: [`${latePrefix}${loadedPrefix}Right at your lactate threshold — the burn you can hold on. Stay there.`, `Breathing fast, muscles burning, but in control. That edge is the whole point.`],
    Intervals: [`${loadedPrefix}Go sharp, then recover COMPLETELY. Recovery is what makes the next rep possible.`, `${latePrefix}Commit to the first rep, then keep that energy through every one that follows.`],
    Compound:  [`${loadedPrefix}Compound lifts build transferable race strength. Own the big movements.`],
    Circuit:   [`${latePrefix}${loadedPrefix}Hyrox circuits build specific race-day fitness. Settle into a rhythm.`],
    Recovery:  [`${latePrefix}${loadedPrefix}Recovery sessions are blood flow and tissue repair — not workouts. Stay in zone 1.`],
    Endurance: [`${latePrefix}${loadedPrefix}Endurance is the backbone of your fitness. Steady, controlled effort all the way.`],
    Swim:      [`${loadedPrefix}Focus on long, smooth strokes — efficient swimming is faster than powerful swimming.`],
  }

  const variants = tips[session.workoutType] ?? tips[session.discipline] ?? [`${latePrefix}${loadedPrefix}Week ${weekNumber} of ${totalWeeks} — ${phase} phase. Stay focused.`]
  const seed = weekNumber * 7 + (session.workoutType?.charCodeAt(0) ?? 0) + (session.discipline?.charCodeAt(0) ?? 0)
  return variants[seed % variants.length]
}

function fmtTime(dt: string): string {
  const d = new Date(dt)
  const h = d.getHours()
  const m = d.getMinutes()
  const hh = h % 12 || 12
  const mm = String(m).padStart(2, '0')
  return `${hh}:${mm}${h < 12 ? 'AM' : 'PM'}`
}

function fmtDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

function calEvDuration(startDT: string, endDT: string): string {
  const min = Math.round((new Date(endDT).getTime() - new Date(startDT).getTime()) / 60000)
  return fmtDuration(min)
}

// ── Sync progress bar ──────────────────────────────────────────────────────────

function SyncProgressBar({ visible }: { visible: boolean }) {
  const { width } = useWindowDimensions()
  const anim = useRef(new Animated.Value(0)).current
  useEffect(() => {
    if (!visible) { anim.stopAnimation(); anim.setValue(0); return }
    const loop = Animated.loop(Animated.timing(anim, { toValue: 1, duration: 1400, useNativeDriver: true }))
    loop.start()
    return () => loop.stop()
  }, [visible])
  if (!visible) return null
  const barW = width * 0.38
  const tx = anim.interpolate({ inputRange: [0, 1], outputRange: [-barW, width] })
  return (
    <View style={{ height: 2, backgroundColor: '#161618', overflow: 'hidden' }}>
      <Animated.View style={{ position: 'absolute', height: '100%', width: barW, backgroundColor: '#3B82F6', opacity: 0.9, transform: [{ translateX: tx }] }} />
    </View>
  )
}

// ── Agenda ────────────────────────────────────────────────────────────────────

function TodayAgenda({ sessions, weekNumber, phase, totalWeeks, calEvents }: {
  sessions: PlanSession[]
  weekNumber: number | null
  phase: string | null
  totalWeeks: number
  calEvents: { slotted: CalEventData[]; user_events: CalEventData[] } | null
}) {
  const hasFetched = calEvents !== null

  type TimelineItem =
    | { kind: 'workout'; calEv: CalEventData | null; planSession: PlanSession | null; startMs: number }
    | { kind: 'user'; calEv: CalEventData; startMs: number }

  let timeline: TimelineItem[]
  if (hasFetched) {
    const workoutItems: TimelineItem[] = calEvents.slotted.map(calEv => ({
      kind: 'workout' as const, calEv,
      planSession: sessions.find(s => s.calendarTitle === calEv.title || calEv.title.startsWith(s.discipline + ' ')) ?? null,
      startMs: calEv.startMs,
    }))
    const userItems: TimelineItem[] = calEvents.user_events.map(calEv => ({ kind: 'user' as const, calEv, startMs: calEv.startMs }))
    timeline = [...workoutItems, ...userItems].sort((a, b) => a.startMs - b.startMs)
  } else {
    timeline = sessions.map(s => ({ kind: 'workout' as const, calEv: null, planSession: s, startMs: 0 }))
  }

  const workoutItems = timeline.filter(t => t.kind === 'workout') as Extract<TimelineItem, { kind: 'workout' }>[]
  const userItems = timeline.filter(t => t.kind === 'user') as Extract<TimelineItem, { kind: 'user' }>[]

  // Primary session (longest) for coach tip and accent color
  const primarySession = [...workoutItems]
    .sort((a, b) => (b.planSession?.durationMinutes ?? 0) - (a.planSession?.durationMinutes ?? 0))[0]?.planSession ?? null

  const primaryDiscipline = (primarySession?.discipline ?? workoutItems[0]?.calEv?.title.split(' ')[0]) as Discipline | undefined
  const accentColor = primaryDiscipline ? (DISCIPLINE_COLOR[primaryDiscipline] ?? '#3B82F6') : '#3B82F6'
  const hasWorkouts = workoutItems.length > 0

  // Fully empty — full rest day screen
  if (workoutItems.length === 0 && userItems.length === 0) {
    return (
      <View style={{ paddingHorizontal: 20, paddingVertical: 28, alignItems: 'center' }}>
        <Text style={{ fontSize: 36, marginBottom: 10 }}>😴</Text>
        <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 17, color: '#FAFAFA' }}>Rest day</Text>
        <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 13, color: '#7A7A7E', marginTop: 4, textAlign: 'center' }}>Recovery is part of the plan.</Text>
      </View>
    )
  }

  return (
    <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}>

      {/* Rest day badge when no workouts but there are other events */}
      {!hasWorkouts && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4, paddingTop: 14, paddingBottom: 8 }}>
          <Text style={{ fontSize: 18 }}>😴</Text>
          <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 13, color: '#7A7A7E' }}>Rest day — no workout today</Text>
        </View>
      )}

      {/* "Slotted into your day" section header (above chronological list) */}
      {hasWorkouts && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingTop: 14, paddingBottom: 10 }}>
          <View style={{ width: 3, height: 13, borderRadius: 2, backgroundColor: accentColor }} />
          <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 10, color: accentColor, letterSpacing: 1.5, textTransform: 'uppercase' }}>
            Slotted into your day
          </Text>
        </View>
      )}

      {/* Chronological event list — workouts highlighted, meetings neutral */}
      {timeline.map((item, i) => {
        if (item.kind === 'workout') {
          const wItem = item as Extract<TimelineItem, { kind: 'workout' }>
          const { calEv, planSession } = wItem
          const displayTitle = planSession?.calendarTitle ?? calEv?.title ?? ''
          const discipline = (planSession?.discipline ?? calEv?.title.split(' ')[0] ?? 'RUN') as Discipline
          const color = DISCIPLINE_COLOR[discipline] ?? '#3B82F6'
          const abbr = DISCIPLINE_ABBR[discipline] ?? discipline.slice(0, 3)
          const emoji = DISCIPLINE_ICON[discipline] ?? '🏃'
          const durationMin = planSession?.durationMinutes ?? (calEv ? Math.round((new Date(calEv.endDT).getTime() - new Date(calEv.startDT).getTime()) / 60000) : null)

          return (
            <View key={i} style={{ backgroundColor: `${color}28`, borderWidth: 1.5, borderColor: `${color}70`, borderRadius: 14, padding: 14, marginBottom: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                {/* Left: emoji chip + title + description */}
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                    <Text style={{ fontSize: 17 }}>{emoji}</Text>
                    <View style={{ backgroundColor: `${color}40`, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 }}>
                      <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 9, color, letterSpacing: 0.8, textTransform: 'uppercase' }}>{abbr}</Text>
                    </View>
                  </View>
                  <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 16, color: '#FAFAFA', lineHeight: 21 }}>
                    {displayTitle}
                  </Text>
                  {planSession?.description ? (
                    <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 12, color: '#7A7A7E', marginTop: 3, lineHeight: 17 }} numberOfLines={2}>
                      {planSession.description}
                    </Text>
                  ) : null}
                </View>
                {/* Right: time (top) + duration (below) */}
                <View style={{ alignItems: 'flex-end', minWidth: 52 }}>
                  {calEv ? (
                    <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: `${color}CC` }} numberOfLines={1}>
                      {fmtTime(calEv.startDT)}
                    </Text>
                  ) : null}
                  {durationMin ? (
                    <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E', marginTop: 3 }}>
                      {fmtDuration(durationMin)}
                    </Text>
                  ) : null}
                </View>
              </View>
            </View>
          )
        }

        // Calendar meeting card — neutral rounded bubble, same layout as workout
        const uItem = item as Extract<TimelineItem, { kind: 'user' }>
        const { calEv } = uItem
        const dur = calEvDuration(calEv.startDT, calEv.endDT)
        return (
          <View key={i} style={{ backgroundColor: '#1E1E22', borderWidth: 1, borderColor: '#2E2E35', borderRadius: 14, padding: 14, marginBottom: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
              {/* Left: title */}
              <View style={{ flex: 1 }}>
                {/* Spacer to align title with workout card title (below emoji row) */}
                <View style={{ height: 27, marginBottom: 6 }} />
                <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 16, color: '#FAFAFA', lineHeight: 21 }}>
                  {calEv.title}
                </Text>
              </View>
              {/* Right: time (top) + duration (below) — same position as workout cards */}
              <View style={{ alignItems: 'flex-end', minWidth: 52 }}>
                <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E' }} numberOfLines={1}>
                  {fmtTime(calEv.startDT)}
                </Text>
                <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E', marginTop: 3 }}>
                  {dur}
                </Text>
              </View>
            </View>
          </View>
        )
      })}

      {/* Coach tip */}
      {primarySession && weekNumber && phase && (
        <View style={{ backgroundColor: '#0F0F0F', borderWidth: 1, borderColor: '#242427', borderRadius: 12, padding: 14, marginTop: 4 }}>
          <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 9.5, color: '#7A7A7E', letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 6 }}>
            Coach Tip
          </Text>
          <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 13, color: '#FAFAFA', lineHeight: 20 }}>
            {getCoachTip(primarySession, weekNumber, totalWeeks, phase)}
          </Text>
        </View>
      )}
    </View>
  )
}

// ── Dashboard State ────────────────────────────────────────────────────────────

type DashboardState = 'loading' | 'generating' | 'review' | 'uploading' | 'ready' | 'error'

export default function TodayScreen() {
  const { user, loading: authLoading, signOut } = useAuth()
  const [state, setState] = useState<DashboardState>('loading')
  const [approving, setApproving] = useState(false)
  const [plan, setPlan] = useState<GeneratedPlan | null>(null)
  const [planId, setPlanId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflicts, setConflicts] = useState<CalendarConflict[]>([])
  const [conflictsBannerDismissed, setConflictsBannerDismissed] = useState(false)
  const [syncLog, setSyncLog] = useState<SyncLogEntry[]>([])
  const [autoSyncing, setAutoSyncing] = useState(false)
  const [manualSyncing, setManualSyncing] = useState(false)
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(true)
  const [todayCalEvents, setTodayCalEvents] = useState<{ slotted: CalEventData[]; user_events: CalEventData[] } | null>(null)

  const [overlayVisible, setOverlayVisible] = useState(false)
  const [overlayStage, setOverlayStage] = useState('')
  const [overlayProgress, setOverlayProgress] = useState(0)
  const overlayProgressRef = useRef(0)
  const overlayTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  function animateOverlayTo(target: number, durationMs: number) {
    if (overlayTimerRef.current) clearInterval(overlayTimerRef.current)
    const start = overlayProgressRef.current
    const diff = target - start
    if (diff <= 0) { overlayProgressRef.current = target; setOverlayProgress(Math.round(target)); return }
    const steps = Math.max(1, Math.round(durationMs / 80))
    let step = 0
    overlayTimerRef.current = setInterval(() => {
      step++
      const pct = start + diff * Math.min(step / steps, 1)
      overlayProgressRef.current = pct
      setOverlayProgress(Math.round(pct))
      if (step >= steps) { clearInterval(overlayTimerRef.current!); overlayTimerRef.current = null }
    }, 80)
  }

  function resetOverlay() {
    if (overlayTimerRef.current) { clearInterval(overlayTimerRef.current); overlayTimerRef.current = null }
    overlayProgressRef.current = 0; setOverlayProgress(0); setOverlayStage(''); setOverlayVisible(false)
  }

  const initialisedRef = useRef(false)

  useEffect(() => {
    if (!authLoading && !user) { router.replace('/auth'); return }
    if (user && !initialisedRef.current) { initialisedRef.current = true; initialise() }
  }, [user, authLoading])

  useFocusEffect(
    useCallback(() => {
      if (user && initialisedRef.current) {
        // Always re-fetch today's calendar events when tab comes into focus
        fetchTodayEvents()
        supabase.from('user_preferences').select('preference_value').eq('user_id', user.id).eq('preference_key', 'auto_sync_enabled').single()
          .then(({ data }) => { if (data != null) setAutoSyncEnabled(data.preference_value === true) })
        supabase.from('training_plans').select('id, plan_json').eq('user_id', user.id).order('generated_at', { ascending: false }).limit(1).single()
          .then(({ data }) => {
            if (data?.plan_json && data.id !== planId) {
              setPlan(data.plan_json as GeneratedPlan); setPlanId(data.id); setState('ready')
              setConflicts([]); setConflictsBannerDismissed(false); setSyncLog([])
            }
          })
      }
    }, [user, planId])
  )

  async function initialise() {
    const { data: userData } = await supabase.from('users').select('onboarding_completed').eq('id', user!.id).single()
    if (!userData?.onboarding_completed) { router.replace('/onboarding'); return }
    const { data: existing } = await supabase.from('training_plans').select('id, plan_json').eq('user_id', user!.id)
      .order('generated_at', { ascending: false }).limit(1).single()
    if (existing?.plan_json) {
      const loadedPlan = existing.plan_json as GeneratedPlan
      setPlan(loadedPlan); setPlanId(existing.id); setState('ready')
      // Fetch today's calendar events
      fetchTodayEvents()
      onOpenSync(existing.id, loadedPlan)
    } else {
      const { data: goal } = await supabase.from('user_goals').select('*').eq('user_id', user!.id).order('created_at', { ascending: false }).limit(1).single()
      if (goal) buildPlan(goal)
      else { setState('error'); setError('No goal found. Please complete onboarding.') }
    }
  }

  function fetchTodayEvents() {
    if (!user) return
    const dateStr = format(new Date(), 'yyyy-MM-dd')
    supabase.functions.invoke('get-day-events', { body: { userId: user.id, dateStr } })
      .then(({ data }) => { if (data?.ok) setTodayCalEvents(data) })
      .catch(() => {})
  }

  async function onOpenSync(currentPlanId: string, currentPlan: GeneratedPlan) {
    const [log, { data: autoSyncPref }] = await Promise.all([
      getSyncLog(user!.id),
      supabase.from('user_preferences').select('preference_value').eq('user_id', user!.id).eq('preference_key', 'auto_sync_enabled').single(),
    ])
    setSyncLog(log)
    const autoSyncOn = autoSyncPref?.preference_value === true
    setAutoSyncEnabled(autoSyncOn)

    if (autoSyncOn) {
      setAutoSyncing(true)
      try {
        const { data } = await supabase.functions.invoke('populate-calendar', {
          body: { planId: currentPlanId, userId: user!.id, utcOffsetMinutes: -new Date().getTimezoneOffset() },
        })
        if (data?.ok && !data.no_changes) {
          const body = buildSyncAlertBody(data)
          if (body) {
            const entry = await appendSyncLog(user!.id, { trigger: 'auto_open', reason: 'Calendar checked on app open', created: data.created ?? 0, moved: data.moved ?? 0, changes: data.changes ?? [], undoable: true })
            setSyncLog(prev => [entry, ...prev])
            Alert.alert('Calendar updated', body)
          }
        }
      } catch (e) { console.warn('[auto-sync] failed:', e) }
      finally { setAutoSyncing(false); fetchTodayEvents() }
    } else {
      setAutoSyncing(true)
      try {
        const { data: preview } = await supabase.functions.invoke('populate-calendar', {
          body: { planId: currentPlanId, userId: user!.id, dry_run: true, force_full: false },
        })
        if (preview?.ok && !preview?.no_changes && ((preview.created ?? 0) > 0 || (preview.moved ?? 0) > 0 || (preview.removed ?? 0) > 0)) {
          const summary: string[] = []
          if ((preview.created ?? 0) > 0) summary.push(`· ${preview.created} workout${preview.created > 1 ? 's' : ''} to add`)
          if ((preview.moved ?? 0) > 0) summary.push(`· ${preview.moved} to reschedule`)
          if ((preview.removed ?? 0) > 0) summary.push(`· ${preview.removed} to remove`)
          const specific = (preview.changes ?? []).slice(0, 3)
          if (specific.length > 0) summary.push('', ...specific)
          Alert.alert('Proposed calendar update', summary.join('\n'), [
            { text: 'Not now', style: 'cancel', onPress: () => checkConflicts(currentPlan) },
            { text: 'Apply', style: 'default', onPress: () => applyCalendarSync() },
          ])
        } else { checkConflicts(currentPlan) }
      } catch (e) { checkConflicts(currentPlan) }
      finally { setAutoSyncing(false) }
    }
  }

  async function checkConflicts(currentPlan?: GeneratedPlan) {
    const p = currentPlan ?? plan
    if (!p) return
    const planEndDate = p.raceDate ?? new Date(parseISO(p.startDate).getTime() + p.totalWeeks * 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
    try {
      const { data } = await supabase.functions.invoke('check-conflicts', { body: { userId: user!.id, planEndDate } })
      if (data?.conflicts?.length > 0) { setConflicts(data.conflicts); setConflictsBannerDismissed(false) }
      else setConflicts([])
    } catch {}
  }

  async function buildPlan(goal: { id: string; goal_type: GoalType; race_date: string | null }) {
    setState('generating')
    const { data: prefs } = await supabase.from('user_preferences').select('preference_key, preference_value').eq('user_id', user!.id)
    const prefMap: Record<string, unknown> = {}
    prefs?.forEach(p => { prefMap[p.preference_key] = p.preference_value })
    const trainingDays = (prefMap['training_days'] as DayOfWeek[]) ?? [1, 3, 5, 6]
    const energyPreference = (prefMap['energy_preference'] as string) ?? 'morning'
    const startDate = (prefMap['plan_start_date'] as string) ?? format(addDays(new Date(), 1), 'yyyy-MM-dd')
    const goalMeta = GOAL_META[goal.goal_type]
    const totalWeeks = goal.race_date ? (() => {
      const [sy, sm, sd] = startDate.split('-').map(Number)
      const [ry, rm, rd] = goal.race_date.split('-').map(Number)
      return Math.max(Math.ceil((new Date(ry, rm - 1, rd).getTime() - new Date(sy, sm - 1, sd).getTime()) / 86400000 / 7), goalMeta.minWeeks)
    })() : (prefMap['plan_duration_weeks'] as number) ?? 12
    const generated = generatePlan({ goalType: goal.goal_type, raceDate: goal.race_date, totalWeeks, trainingDays, energyPreference, startDate })
    const { data: saved, error: saveErr } = await supabase.from('training_plans').insert({ user_id: user!.id, goal_id: goal.id, total_weeks: totalWeeks, plan_json: generated }).select().single()
    if (saveErr) { setState('error'); setError(saveErr.message); return }
    setPlan(generated); setPlanId(saved.id); setState('review')
  }

  function handleRegeneratePlan() {
    Alert.alert('Regenerate plan?', 'This will remove all Slotted events from your Google Calendar and rebuild your plan from scratch.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Regenerate', style: 'default', onPress: executeRegenerate },
    ])
  }

  async function executeRegenerate() {
    if (!user) return
    setOverlayVisible(true); overlayProgressRef.current = 0; setOverlayProgress(0)
    setOverlayStage('Removing old calendar events…'); animateOverlayTo(5, 400)
    try {
      if (planId) { animateOverlayTo(30, 12000); await supabase.functions.invoke('populate-calendar', { body: { planId, userId: user.id, clear_only: true } }) }
      animateOverlayTo(35, 300); await supabase.from('training_plans').delete().eq('user_id', user.id)
      setPlan(null); setPlanId(null)
      setOverlayStage('Building your training plan…'); animateOverlayTo(40, 300)
      const [{ data: prefs }, { data: goal }] = await Promise.all([
        supabase.from('user_preferences').select('preference_key, preference_value').eq('user_id', user.id),
        supabase.from('user_goals').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).single(),
      ])
      if (!goal) { resetOverlay(); setState('error'); setError('No goal found.'); return }
      const prefMap: Record<string, unknown> = {}
      prefs?.forEach(p => { prefMap[p.preference_key] = p.preference_value })
      const trainingDays = (prefMap['training_days'] as DayOfWeek[]) ?? [1, 3, 5, 6]
      const energyPreference = (prefMap['energy_preference'] as string) ?? 'morning'
      const startDate = (prefMap['plan_start_date'] as string) ?? format(addDays(new Date(), 1), 'yyyy-MM-dd')
      const goalMeta = GOAL_META[goal.goal_type as GoalType]
      const totalWeeks = goal.race_date ? (() => {
        const [sy, sm, sd] = startDate.split('-').map(Number)
        const [ry, rm, rd] = goal.race_date.split('-').map(Number)
        return Math.max(Math.ceil((new Date(ry, rm - 1, rd).getTime() - new Date(sy, sm - 1, sd).getTime()) / 86400000 / 7), goalMeta.minWeeks)
      })() : (prefMap['plan_duration_weeks'] as number) ?? 12
      const generated = generatePlan({ goalType: goal.goal_type, raceDate: goal.race_date, totalWeeks, trainingDays, energyPreference, startDate })
      animateOverlayTo(55, 400)
      const { data: saved, error: saveErr } = await supabase.from('training_plans').insert({ user_id: user.id, goal_id: goal.id, total_weeks: totalWeeks, plan_json: generated }).select().single()
      if (saveErr) { resetOverlay(); setState('error'); setError(saveErr.message); return }
      setPlan(generated); setPlanId(saved.id); setOverlayStage('Syncing to Google Calendar…'); animateOverlayTo(60, 400); animateOverlayTo(92, 14000)
      const { data: syncData, error: fnErr } = await supabase.functions.invoke('populate-calendar', { body: { planId: saved.id, userId: user.id, utcOffsetMinutes: -new Date().getTimezoneOffset() } })
      if (fnErr || syncData?.ok === false) { resetOverlay(); Alert.alert('Sync error', syncData?.error ?? fnErr?.message ?? 'Plan saved but sync failed.'); setState('ready'); return }
      animateOverlayTo(100, 400); setOverlayStage('Done!')
      setTimeout(() => { resetOverlay(); setState('ready'); fetchTodayEvents() }, 600)
    } catch (err) { resetOverlay(); Alert.alert('Error', err instanceof Error ? err.message : 'Failed to regenerate plan') }
  }

  async function invokeCalendarSync() {
    setApproving(true); setState('uploading'); setOverlayVisible(true)
    overlayProgressRef.current = 0; setOverlayProgress(0)
    setOverlayStage('Adding your plan to Google Calendar…'); animateOverlayTo(85, 16000)
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('populate-calendar', { body: { planId, userId: user!.id, utcOffsetMinutes: -new Date().getTimezoneOffset() } })
      if (fnErr || data?.ok === false) { resetOverlay(); Alert.alert('Sync error', data?.error ?? fnErr?.message ?? 'Unknown error', [{ text: 'OK', onPress: () => { setApproving(false); setState('review') } }]); return }
      animateOverlayTo(100, 400); setOverlayStage('Done!')
      setTimeout(() => { resetOverlay(); setApproving(false); setState('ready'); fetchTodayEvents() }, 600)
    } catch (err) { resetOverlay(); Alert.alert('Could not sync', String(err), [{ text: 'OK', onPress: () => { setApproving(false); setState('review') } }]) }
  }

  async function handleManualResync() {
    if (!planId || manualSyncing || autoSyncing) return
    if (autoSyncEnabled) { await applyCalendarSync(); return }
    setManualSyncing(true)
    try {
      const { data: preview } = await supabase.functions.invoke('populate-calendar', { body: { planId, userId: user!.id, dry_run: true, force_full: true } })
      if (!preview?.ok) { Alert.alert('Preview failed', preview?.error ?? 'Could not check calendar status'); setManualSyncing(false); return }
      if (preview.no_changes || (preview.created === 0 && preview.moved === 0 && preview.removed === 0)) { Alert.alert('Already up to date', 'No calendar changes needed.'); setManualSyncing(false); return }
      const summary: string[] = []
      if ((preview.created ?? 0) > 0) summary.push(`· ${preview.created} to add`)
      if ((preview.moved ?? 0) > 0) summary.push(`· ${preview.moved} to reschedule`)
      if ((preview.removed ?? 0) > 0) summary.push(`· ${preview.removed} to remove`)
      setManualSyncing(false)
      Alert.alert('Proposed calendar update', summary.join('\n'), [
        { text: 'Not now', style: 'cancel' },
        { text: 'Apply', style: 'default', onPress: () => applyCalendarSync() },
      ])
    } catch (e) { Alert.alert('Error', String(e)); setManualSyncing(false) }
  }

  async function applyCalendarSync() {
    if (!planId) return
    setManualSyncing(true)
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('populate-calendar', { body: { planId, userId: user!.id, force_full: true, utcOffsetMinutes: -new Date().getTimezoneOffset() } })
      if (fnErr || data?.ok === false) { Alert.alert('Sync error', data?.error ?? fnErr?.message ?? 'Unknown error'); return }
      const body = buildSyncAlertBody(data)
      if (body) {
        const entry = await appendSyncLog(user!.id, { trigger: 'manual', reason: 'Manual sync', created: data.created ?? 0, moved: data.moved ?? 0, changes: (data.changes ?? []).filter((c: string) => !c.startsWith('Renamed')), undoable: true })
        setSyncLog(prev => [entry, ...prev]); setConflicts([]); setConflictsBannerDismissed(false)
        Alert.alert('Calendar updated', body)
      } else { Alert.alert('Calendar updated', 'No changes needed — everything is up to date.') }
      fetchTodayEvents()
    } catch (e) { Alert.alert('Sync error', String(e)) }
    finally { setManualSyncing(false) }
  }

  function handleClearCalendar() {
    Alert.alert('Remove from calendar?', 'This will delete all Slotted workout events from Google Calendar.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Yes, remove all', style: 'destructive', onPress: async () => {
        setApproving(true)
        try {
          const { data, error: fnErr } = await supabase.functions.invoke('populate-calendar', { body: { planId, userId: user!.id, clear_only: true } })
          setApproving(false)
          if (data?.ok) Alert.alert('Done', `${data.deleted ?? 0} events removed from Google Calendar.`)
          else if (data == null && fnErr) Alert.alert('Probably done', 'Most events should be removed.')
          else Alert.alert('Error', data?.error ?? 'Could not remove events')
        } catch (e) { setApproving(false); Alert.alert('Error', String(e)) }
      }},
    ])
  }

  // ── Loading states ───────────────────────────────────────────────────────────

  if (authLoading || state === 'loading') {
    return <View style={{ flex: 1, backgroundColor: '#0F0F0F', alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color="#3B82F6" /></View>
  }

  if (state === 'generating') {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#0F0F0F', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
        <ActivityIndicator color="#3B82F6" size="large" />
        <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 18, color: '#FAFAFA', marginTop: 24, textAlign: 'center' }}>Building your training plan</Text>
        <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 13, color: '#7A7A7E', marginTop: 8, textAlign: 'center' }}>Generating your periodized schedule…</Text>
      </SafeAreaView>
    )
  }

  if (state === 'error') {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#0F0F0F', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
        <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 18, color: '#FAFAFA', marginBottom: 8 }}>Something went wrong</Text>
        <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 13, color: '#7A7A7E', textAlign: 'center', marginBottom: 24 }}>{error}</Text>
        <Pressable onPress={initialise} style={{ backgroundColor: '#3B82F6', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12 }}>
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, color: '#FAFAFA' }}>Try again</Text>
        </Pressable>
      </SafeAreaView>
    )
  }

  if ((state === 'review' || state === 'uploading') && plan) {
    const goalIcon = GOAL_META[plan.goalType as GoalType]?.icon ?? '🏃'
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#0F0F0F' }}>
        {overlayVisible && (
          <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: '#0F0F0F', zIndex: 50, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
            <Text style={{ fontSize: 48, marginBottom: 24 }}>{goalIcon}</Text>
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 18, color: '#FAFAFA', marginBottom: 8, textAlign: 'center' }}>{overlayStage || 'Working…'}</Text>
            <View style={{ width: '100%', height: 4, backgroundColor: '#1B1B1E', borderRadius: 2, overflow: 'hidden', marginTop: 20 }}>
              <View style={{ height: '100%', backgroundColor: '#3B82F6', borderRadius: 2, width: `${overlayProgress}%` }} />
            </View>
            <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 12, color: '#7A7A7E', marginTop: 12 }}>{overlayProgress}%</Text>
          </View>
        )}
        <View style={{ borderBottomWidth: 1, borderBottomColor: '#242427', paddingHorizontal: 20, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Pressable onPress={() => setState('ready')} disabled={approving || overlayVisible}>
            <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 14, color: (approving || overlayVisible) ? '#242427' : '#7A7A7E' }}>← Back</Text>
          </Pressable>
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 15, color: '#FAFAFA' }}>Your Plan</Text>
          <Pressable onPress={handleRegeneratePlan} disabled={approving || overlayVisible} style={{ backgroundColor: '#1B1B1E', borderWidth: 1, borderColor: '#242427', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 }}>
            <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 12, color: (approving || overlayVisible) ? '#242427' : '#7A7A7E' }}>Regenerate</Text>
          </Pressable>
        </View>
        <SyncProgressBar visible={approving && !overlayVisible} />
        <PlanReview plan={plan} planId={planId} userId={user?.id ?? null} onApprove={invokeCalendarSync} approving={approving} autoSync={autoSyncEnabled} onPlanUpdated={(updated) => setPlan(updated)} />
      </SafeAreaView>
    )
  }

  // ── Ready — Today ────────────────────────────────────────────────────────────

  const currentWeek = plan ? getCurrentWeek(plan) : null
  const today = new Date()
  const todayData = plan ? getTodayFromPlan(plan) : { sessions: [], weekNumber: null, phase: null }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#0F0F0F' }}>
      {/* Header */}
      <View style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <View>
          <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E', letterSpacing: 2, textTransform: 'uppercase', marginBottom: 2 }}>
            {format(today, 'EEEE · MMM d')}
          </Text>
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 28, color: '#FAFAFA', letterSpacing: -0.5 }}>Today</Text>
          {currentWeek && (
            <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E', letterSpacing: 1, marginTop: 2 }}>
              WK {currentWeek.weekNumber} · {currentWeek.phase?.toUpperCase()}
            </Text>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 4 }}>
          <SlottedMark size={20} variant="color" />
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, letterSpacing: -0.3, color: '#FAFAFA' }}>slotted</Text>
        </View>
      </View>

      <SyncProgressBar visible={autoSyncing || manualSyncing} />

      {/* Conflict banner */}
      {conflicts.length > 0 && !conflictsBannerDismissed && (
        <View style={{ marginHorizontal: 16, marginBottom: 8, backgroundColor: 'rgba(234,179,8,0.08)', borderWidth: 1, borderColor: 'rgba(234,179,8,0.25)', borderRadius: 12, padding: 14 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 13, color: '#EAB308' }}>{conflicts.length} conflict{conflicts.length !== 1 ? 's' : ''} detected</Text>
            <Pressable onPress={() => setConflictsBannerDismissed(true)}>
              <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E' }}>DISMISS</Text>
            </Pressable>
          </View>
          <Pressable onPress={async () => { setConflictsBannerDismissed(true); await invokeCalendarSync(); checkConflicts() }}
            style={{ backgroundColor: 'rgba(234,179,8,0.12)', borderWidth: 1, borderColor: 'rgba(234,179,8,0.25)', borderRadius: 8, paddingVertical: 8, alignItems: 'center' }}>
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 12, color: '#EAB308' }}>Auto-resolve →</Text>
          </Pressable>
        </View>
      )}

      {/* Today's agenda — scrollable */}
      <ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={manualSyncing}
            onRefresh={handleManualResync}
            tintColor="#3B82F6"
            title="Checking for changes…"
            titleColor="#7A7A7E"
          />
        }
      >
        {plan ? (
          <View style={{ backgroundColor: '#161618', borderWidth: 1, borderColor: '#242427', borderRadius: 14, marginHorizontal: 16, marginBottom: 16, overflow: 'hidden' }}>
            <TodayAgenda
              sessions={todayData.sessions}
              weekNumber={todayData.weekNumber}
              phase={todayData.phase}
              totalWeeks={plan.totalWeeks}
              calEvents={todayCalEvents}
            />
          </View>
        ) : (
          <View style={{ margin: 16, backgroundColor: '#161618', borderWidth: 1, borderColor: '#242427', borderRadius: 14, padding: 24, alignItems: 'center' }}>
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 16, color: '#FAFAFA', marginBottom: 8 }}>No plan yet</Text>
            <Pressable onPress={initialise} style={{ backgroundColor: '#3B82F6', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10, marginTop: 8 }}>
              <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, color: '#FAFAFA' }}>Generate plan</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>

      {/* Fixed bottom: Google Calendar sync */}
      <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, borderTopWidth: 1, borderTopColor: '#242427', backgroundColor: '#0F0F0F' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 13, color: '#FAFAFA' }}>Google Calendar</Text>
          <View style={{ backgroundColor: autoSyncing ? 'rgba(59,130,246,0.1)' : 'rgba(34,197,94,0.1)', borderWidth: 1, borderColor: autoSyncing ? 'rgba(59,130,246,0.3)' : 'rgba(34,197,94,0.3)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
            <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: autoSyncing ? '#3B82F6' : '#22c55e', letterSpacing: 0.5 }}>{autoSyncing ? 'SYNCING' : 'SYNCED'}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable onPress={handleManualResync} disabled={manualSyncing || autoSyncing || approving}
            style={{ flex: 1, backgroundColor: '#3B82F6', borderRadius: 10, paddingVertical: 11, alignItems: 'center', opacity: (manualSyncing || autoSyncing || approving) ? 0.5 : 1 }}>
            {manualSyncing ? <ActivityIndicator size="small" color="#fff" /> : <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 13, color: '#FAFAFA' }}>Sync now</Text>}
          </Pressable>
          <Pressable onPress={handleClearCalendar} disabled={approving || manualSyncing || autoSyncing}
            style={{ flex: 1, backgroundColor: '#1B1B1E', borderWidth: 1, borderColor: '#242427', borderRadius: 10, paddingVertical: 11, alignItems: 'center', opacity: (approving || manualSyncing || autoSyncing) ? 0.5 : 1 }}>
            <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 12, color: '#7A7A7E' }}>Remove from calendar</Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  )
}
