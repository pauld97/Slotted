import { useEffect, useState, useCallback } from 'react'
import { View, Text, ScrollView, Pressable, SafeAreaView, ActivityIndicator, Alert, RefreshControl } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { parseISO, differenceInDays, format } from 'date-fns'
import { useAuth } from '../../context/AuthContext'
import { supabase } from '../../lib/supabase'
import { getPlanProgress, getCurrentWeek } from '../../lib/planUtils'
import type { GeneratedPlan, PlanWeek, Discipline } from '../../types/plan'
import type { GoalType } from '../../types'
import { GOAL_META } from '../../types'
import { SlottedMark } from '../../components/ui/SlottedMark'
import Svg, { Path } from 'react-native-svg'

// ── Constants ─────────────────────────────────────────────────────────────────

const PHASE_COLOR: Record<string, string> = {
  Base: '#3B82F6',
  Build: '#E8B54D',
  Peak: '#ef4444',
  Taper: '#14b8a6',
  'Race Week': '#a855f7',
}

const DISCIPLINE_COLOR: Record<Discipline, string> = {
  RUN: '#22c55e', BIKE: '#3b82f6', SWIM: '#14b8a6',
  STRENGTH: '#f97316', HYROX: '#ef4444', BRICK: '#a855f7', REST: '#525252',
}

const DISCIPLINE_ABBR: Partial<Record<string, string>> = {
  RUN: 'Run', BIKE: 'Bike', SWIM: 'Swim', STRENGTH: 'Lift', HYROX: 'Hyrox', BRICK: 'Brick',
}

// ── Periodization bar ─────────────────────────────────────────────────────────

function PeriodizationBar({ plan }: { plan: GeneratedPlan }) {
  // Count weeks per phase
  const phaseGroups: { phase: string; count: number }[] = []
  for (const week of plan.weeks) {
    const last = phaseGroups[phaseGroups.length - 1]
    if (last && last.phase === week.phase) {
      last.count++
    } else {
      phaseGroups.push({ phase: week.phase, count: 1 })
    }
  }

  const currentWeek = getCurrentWeek(plan)

  return (
    <View>
      <View style={{ flexDirection: 'row', borderRadius: 8, overflow: 'hidden', height: 8, gap: 1 }}>
        {phaseGroups.map((g, i) => {
          const flexWidth = g.count / plan.totalWeeks
          const color = PHASE_COLOR[g.phase] ?? '#7A7A7E'
          return (
            <View key={i} style={{ flex: flexWidth, backgroundColor: `${color}60`, position: 'relative' }}>
              {/* Highlight if this is current phase */}
              {currentWeek?.phase === g.phase && (
                <View style={{ position: 'absolute', inset: 0, backgroundColor: color, opacity: 1 }} />
              )}
            </View>
          )
        })}
      </View>
      {/* Phase labels */}
      <View style={{ flexDirection: 'row', marginTop: 6, gap: 1 }}>
        {phaseGroups.map((g, i) => {
          const color = PHASE_COLOR[g.phase] ?? '#7A7A7E'
          const isCurrent = currentWeek?.phase === g.phase
          return (
            <View key={i} style={{ flex: g.count / plan.totalWeeks, alignItems: 'center' }}>
              <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 8.5, color: isCurrent ? color : '#7A7A7E', letterSpacing: 0.5, textAlign: 'center' }}>
                {g.phase.toUpperCase()}
              </Text>
            </View>
          )
        })}
      </View>
    </View>
  )
}

// ── Week row ──────────────────────────────────────────────────────────────────

function WeekRow({ week, isCurrentWeek, planTotalWeeks }: { week: PlanWeek; isCurrentWeek: boolean; planTotalWeeks: number }) {
  const [expanded, setExpanded] = useState(false)
  const phaseColor = PHASE_COLOR[week.phase] ?? '#7A7A7E'
  const totalMinutes = week.sessions.reduce((sum, s) => sum + (s.durationMinutes ?? 0), 0)
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60

  // Group sessions by discipline
  const disciplineCounts: Record<string, number> = {}
  for (const s of week.sessions) {
    disciplineCounts[s.discipline] = (disciplineCounts[s.discipline] ?? 0) + 1
  }

  return (
    <View style={{ backgroundColor: isCurrentWeek ? '#1B1B1E' : '#161618', borderWidth: 1, borderColor: isCurrentWeek ? `${phaseColor}40` : '#242427', borderRadius: 12, overflow: 'hidden', marginBottom: 8 }}>
      <Pressable onPress={() => setExpanded(e => !e)} style={{ flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 }}>
        {/* Phase indicator */}
        <View style={{ width: 3, height: 36, borderRadius: 2, backgroundColor: phaseColor }} />

        {/* Week info */}
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, color: isCurrentWeek ? '#FAFAFA' : '#FAFAFA' }}>
              Week {week.weekNumber}
            </Text>
            {isCurrentWeek && (
              <View style={{ backgroundColor: '#3B82F6', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 }}>
                <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 8.5, color: '#FAFAFA', letterSpacing: 0.5 }}>NOW</Text>
              </View>
            )}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
            <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: phaseColor, letterSpacing: 0.5 }}>
              {week.phase.toUpperCase()}
            </Text>
            <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: '#7A7A7E' }}>
              · {week.sessions.length} sessions
            </Text>
            {totalMinutes > 0 && (
              <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: '#7A7A7E' }}>
                · {hours > 0 ? `${hours}h` : ''}{mins > 0 ? `${mins}m` : ''}
              </Text>
            )}
          </View>
        </View>

        {/* Discipline dots */}
        <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
          {Object.entries(disciplineCounts).slice(0, 4).map(([d]) => (
            <View key={d} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: DISCIPLINE_COLOR[d as Discipline] ?? '#525252' }} />
          ))}
        </View>

        {/* Expand chevron */}
        <Svg width="14" height="14" viewBox="0 0 24 24" fill="none" style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }}>
          <Path d="M6 9l6 6 6-6" stroke="#7A7A7E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Pressable>

      {expanded && (
        <View style={{ borderTopWidth: 1, borderTopColor: '#242427', paddingHorizontal: 14, paddingBottom: 12 }}>
          {week.sessions.map((session, i) => {
            const color = DISCIPLINE_COLOR[session.discipline] ?? '#525252'
            const abbr = DISCIPLINE_ABBR[session.discipline] ?? session.discipline
            return (
              <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: i < week.sessions.length - 1 ? 1 : 0, borderBottomColor: '#242427' }}>
                <View style={{ width: 3, height: 32, borderRadius: 2, backgroundColor: color }} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 13, color: '#FAFAFA' }}>
                    {session.calendarTitle ?? `${session.discipline} ${session.workoutType}`}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                    <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9, color, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                      {abbr}
                    </Text>
                    {session.durationMinutes ? (
                      <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9, color: '#7A7A7E' }}>
                        {session.durationMinutes}MIN
                      </Text>
                    ) : null}
                  </View>
                </View>
              </View>
            )
          })}
        </View>
      )}
    </View>
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────

export default function PlanScreen() {
  const { user, loading: authLoading } = useAuth()
  const [plan, setPlan] = useState<GeneratedPlan | null>(null)
  const [planId, setPlanId] = useState<string | null>(null)
  const [loadingPlan, setLoadingPlan] = useState(true)
  const [regenerating, setRegenerating] = useState(false)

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
    const { data } = await supabase
      .from('training_plans')
      .select('id, plan_json')
      .eq('user_id', user.id)
      .order('generated_at', { ascending: false })
      .limit(1)
      .single()
    setPlan(data?.plan_json ?? null)
    setPlanId(data?.id ?? null)
    setLoadingPlan(false)
  }

  function handleRegenerate() {
    Alert.alert(
      'Regenerate plan?',
      'This will remove all Slotted events from your Google Calendar and rebuild your plan from scratch.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Regenerate', style: 'destructive', onPress: executeRegenerate },
      ]
    )
  }

  async function executeRegenerate() {
    if (!user || !planId) return
    setRegenerating(true)
    try {
      await supabase.functions.invoke('populate-calendar', { body: { planId, userId: user.id, clear_only: true } })
      await supabase.from('training_plans').delete().eq('user_id', user.id)
      setPlan(null); setPlanId(null)
      // Navigate to Today tab which will regenerate on load
      Alert.alert('Calendar cleared', 'Your plan has been cleared. Switch to Today to build a new one.', [
        { text: 'Go to Today', onPress: () => router.replace('/(tabs)') },
      ])
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to regenerate')
    } finally {
      setRegenerating(false)
    }
  }

  if (authLoading || loadingPlan) {
    return <View className="flex-1 bg-background items-center justify-center"><ActivityIndicator color="#3B82F6" /></View>
  }

  if (!plan) {
    return (
      <SafeAreaView className="flex-1 bg-background">
        <View style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <View>
            <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E', letterSpacing: 2, textTransform: 'uppercase', marginBottom: 2 }}>
              Training
            </Text>
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 28, color: '#FAFAFA', letterSpacing: -0.5 }}>
              Plan
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 4 }}>
            <SlottedMark size={20} variant="color" />
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, letterSpacing: -0.3, color: '#FAFAFA' }}>slotted</Text>
          </View>
        </View>
        <View className="flex-1 items-center justify-center px-8">
          <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 15, color: '#7A7A7E', textAlign: 'center' }}>
            No training plan yet.{'\n'}Complete onboarding to get started.
          </Text>
        </View>
      </SafeAreaView>
    )
  }

  const progress = getPlanProgress(plan)
  const currentWeek = getCurrentWeek(plan)
  const goalMeta = GOAL_META[plan.goalType as GoalType]

  // Days to race
  let daysToRace: number | null = null
  if (plan.raceDate) {
    const [ry, rm, rd] = plan.raceDate.split('-').map(Number)
    daysToRace = differenceInDays(new Date(ry, rm - 1, rd), new Date())
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      {/* Header */}
      <View style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <View>
          <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E', letterSpacing: 2, textTransform: 'uppercase', marginBottom: 2 }}>
            Training
          </Text>
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 28, color: '#FAFAFA', letterSpacing: -0.5 }}>
            Plan
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 4 }}>
          <SlottedMark size={20} variant="color" />
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, letterSpacing: -0.3, color: '#FAFAFA' }}>slotted</Text>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={loadingPlan} onRefresh={loadPlan} tintColor="#3B82F6" title="Refreshing plan…" titleColor="#7A7A7E" />}
      >

        {/* Plan overview card */}
        <View style={{ backgroundColor: '#161618', borderWidth: 1, borderColor: '#242427', borderRadius: 14, padding: 18, marginBottom: 16 }}>
          {/* Goal row + Regenerate button */}
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            <Text style={{ fontSize: 28 }}>{goalMeta?.icon ?? '🏃'}</Text>
            <View>
              <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 17, color: '#FAFAFA' }}>
                {goalMeta?.label ?? plan.goalType}
              </Text>
              {plan.raceDate && (
                <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E', letterSpacing: 0.5, marginTop: 2 }}>
                  RACE {parseISO(plan.raceDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()}
                </Text>
              )}
            </View>
            </View>
            {/* Regenerate button */}
            <Pressable
              onPress={handleRegenerate}
              disabled={regenerating}
              style={{ backgroundColor: '#1B1B1E', borderWidth: 1, borderColor: '#242427', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5, opacity: regenerating ? 0.5 : 1 }}
            >
              {regenerating
                ? <ActivityIndicator size="small" color="#7A7A7E" />
                : <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 11, color: '#7A7A7E' }}>Regenerate</Text>}
            </Pressable>
          </View>

          {/* Stats row */}
          <View style={{ flexDirection: 'row', gap: 0, marginBottom: 18, borderTopWidth: 1, borderTopColor: '#242427', paddingTop: 14 }}>
            {[
              { label: 'WEEKS', value: String(plan.totalWeeks) },
              { label: 'CURRENT', value: currentWeek ? `WK ${currentWeek.weekNumber}` : '—' },
              { label: 'PHASE', value: currentWeek?.phase?.toUpperCase() ?? '—' },
              ...(daysToRace !== null ? [{ label: 'TO RACE', value: daysToRace > 0 ? `${daysToRace}D` : 'TODAY' }] : []),
            ].map(({ label, value }, i, arr) => (
              <View key={label} style={{ flex: 1, alignItems: 'center', borderRightWidth: i < arr.length - 1 ? 1 : 0, borderRightColor: '#242427' }}>
                <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 17, color: '#FAFAFA' }}>{value}</Text>
                <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 8.5, color: '#7A7A7E', letterSpacing: 0.5, marginTop: 3 }}>{label}</Text>
              </View>
            ))}
          </View>

          {/* Periodization bar */}
          <View style={{ marginBottom: 12 }}>
            <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 9.5, color: '#7A7A7E', letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 10 }}>
              PERIODIZATION
            </Text>
            <PeriodizationBar plan={plan} />
          </View>

          {/* Progress bar */}
          <View style={{ marginTop: 8 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
              <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: '#7A7A7E', letterSpacing: 0.5 }}>PROGRESS</Text>
              <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 9.5, color: '#3B82F6', letterSpacing: 0.5 }}>{progress}%</Text>
            </View>
            <View style={{ height: 3, backgroundColor: '#1B1B1E', borderRadius: 2, overflow: 'hidden' }}>
              <View style={{ height: '100%', backgroundColor: '#3B82F6', borderRadius: 2, width: `${progress}%` }} />
            </View>
          </View>
        </View>

        {/* Week list header */}
        <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 10, color: '#7A7A7E', letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 10 }}>
          ALL WEEKS
        </Text>

        {/* Week accordion */}
        {plan.weeks.map(week => (
          <WeekRow
            key={week.weekNumber}
            week={week}
            isCurrentWeek={currentWeek?.weekNumber === week.weekNumber}
            planTotalWeeks={plan.totalWeeks}
          />
        ))}

      </ScrollView>
    </SafeAreaView>
  )
}
