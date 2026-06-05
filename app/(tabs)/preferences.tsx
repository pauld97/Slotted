import { useState, useEffect, useCallback, useRef } from 'react'
import { SafeAreaView, ScrollView, View, Text, Switch, Pressable, ActivityIndicator, Modal, Platform, Alert, RefreshControl } from 'react-native'
import DateTimePicker from '@react-native-community/datetimepicker'
import { format, parseISO, differenceInDays } from 'date-fns'
import { router, useFocusEffect } from 'expo-router'
import { useAuth } from '../../context/AuthContext'
import { supabase } from '../../lib/supabase'
import { getSyncLog, type SyncLogEntry } from '../../lib/syncLog'
import { generatePlan } from '../../lib/planGenerator'
import { getPlanProgress } from '../../lib/planUtils'
import { PreferencesPanel } from '../../components/preferences/PreferencesPanel'
import { GoalSelection } from '../../components/onboarding/steps/GoalSelection'
import { SlottedMark } from '../../components/ui/SlottedMark'
import type { GoalType, DayOfWeek } from '../../types'
import { GOAL_META } from '../../types'
import { addDays } from 'date-fns'
import type { GeneratedPlan } from '../../types/plan'


// ── Rank system ────────────────────────────────────────────────────────────────

const RANKS = [
  { name: 'Base',       band: 'grey',  minDays: 0   },
  { name: 'Tempo',      band: 'grey',  minDays: 7   },
  { name: 'Steady',     band: 'grey',  minDays: 14  },
  { name: 'Threshold',  band: 'blue',  minDays: 21  },
  { name: 'Surge',      band: 'blue',  minDays: 30  },
  { name: 'Breakaway',  band: 'blue',  minDays: 40  },
  { name: 'Summit',     band: 'gold',  minDays: 50  },
  { name: 'Apex',       band: 'gold',  minDays: 65  },
  { name: 'Vanguard',   band: 'gold',  minDays: 85  },
  { name: 'Phantom',    band: 'gold',  minDays: 105 },
  { name: 'Titan',      band: 'gold',  minDays: 125 },
  { name: 'Legend',     band: 'red',   minDays: 150 },
  { name: 'Mythic',     band: 'red',   minDays: 180 },
  { name: 'Immortal',   band: 'red',   minDays: 210 },
  { name: 'Eternal',    band: 'red',   minDays: 250 },
  { name: 'Infinite',   band: 'red',   minDays: 300 },
]

const BAND_COLORS: Record<string, { main: string; hi: string }> = {
  grey: { main: '#7A7A7E', hi: '#C4C9D1' },
  blue: { main: '#3B82F6', hi: '#6EA2FB' },
  gold: { main: '#E8B54D', hi: '#F6D488' },
  red:  { main: '#ef4444', hi: '#F4886F' },
}

function getRankInfo(streakDays: number) {
  let currentRank = RANKS[0]
  let nextRank = RANKS[1]
  for (let i = 0; i < RANKS.length; i++) {
    if (streakDays >= RANKS[i].minDays) {
      currentRank = RANKS[i]
      nextRank = RANKS[i + 1] ?? null
    }
  }
  const daysInRank = streakDays - currentRank.minDays
  const daysToNext = nextRank ? nextRank.minDays - currentRank.minDays : 1
  const pct = nextRank ? Math.min((daysInRank / daysToNext) * 100, 100) : 100
  return { currentRank, nextRank, pct, daysToNext: nextRank ? nextRank.minDays - streakDays : 0 }
}

function Insignia({ rank, size = 44 }: { rank: typeof RANKS[0]; size?: number }) {
  const bandColor = BAND_COLORS[rank.band]
  const idx = RANKS.indexOf(rank)
  const stripeCount = Math.min((idx % 3) + 1, 3) // 1–3 stripes per tier within band
  const isRed = rank.band === 'red'
  const starCount = isRed ? Math.min((idx - 11) + 1, 5) : 0

  return (
    <View style={{
      width: size,
      height: size,
      borderRadius: size * 0.45,
      backgroundColor: '#161618',
      borderWidth: 1.5,
      borderColor: bandColor.main,
      alignItems: 'center',
      justifyContent: 'center',
    }}>
      {isRed ? (
        // Stars for red band
        <View style={{ flexDirection: 'row', gap: 2 }}>
          {Array.from({ length: Math.min(starCount, 3) }).map((_, i) => (
            <Text key={i} style={{ fontSize: size * 0.18, color: bandColor.hi }}>★</Text>
          ))}
        </View>
      ) : (
        // Stripes for grey/blue/gold
        <View style={{ gap: 2.5 }}>
          {Array.from({ length: stripeCount }).map((_, i) => (
            <View key={i} style={{ width: size * 0.5, height: 2, borderRadius: 1, backgroundColor: bandColor.hi }} />
          ))}
        </View>
      )}
    </View>
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────

export default function YouScreen() {
  const { user, signOut } = useAuth()
  const [autoSync, setAutoSync] = useState(false)
  const [syncLog, setSyncLog] = useState<SyncLogEntry[]>([])
  const [expandedLogEntry, setExpandedLogEntry] = useState<string | null>(null)
  const [syncHistoryOpen, setSyncHistoryOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [loadingPrefs, setLoadingPrefs] = useState(true)
  const [savingSync, setSavingSync] = useState(false)
  const [plan, setPlan] = useState<GeneratedPlan | null>(null)

  // Goal management
  const [currentGoal, setCurrentGoal] = useState<{ id: string; goal_type: GoalType; race_date: string | null } | null>(null)
  const [showGoalPicker, setShowGoalPicker] = useState(false)
  const [pendingGoalType, setPendingGoalType] = useState<GoalType | null>(null)
  const [showDatePicker, setShowDatePicker] = useState(false)
  const [showStartPicker, setShowStartPicker] = useState(false)
  const [pendingRaceDate, setPendingRaceDate] = useState<string | null>(null)
  const [pendingStartDate, setPendingStartDate] = useState(format(addDays(new Date(), 1), 'yyyy-MM-dd'))
  const [savedStartDate, setSavedStartDate] = useState<string | null>(null)
  const [savingGoal, setSavingGoal] = useState(false)
  const [goalChangeStage, setGoalChangeStage] = useState<string | null>(null)
  const [undoingSyncId, setUndoingSyncId] = useState<string | null>(null)
  const [goalChangeProgress, setGoalChangeProgress] = useState(0)
  const progressRef = useRef(0)
  const progressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  function animateTo(target: number, durationMs: number) {
    if (progressTimerRef.current) clearInterval(progressTimerRef.current)
    const start = progressRef.current
    const diff = target - start
    if (diff <= 0) { progressRef.current = target; setGoalChangeProgress(Math.round(target)); return }
    const steps = Math.max(1, Math.round(durationMs / 80))
    let step = 0
    progressTimerRef.current = setInterval(() => {
      step++
      const pct = start + diff * Math.min(step / steps, 1)
      progressRef.current = pct
      setGoalChangeProgress(Math.round(pct))
      if (step >= steps) { clearInterval(progressTimerRef.current!); progressTimerRef.current = null }
    }, 80)
  }

  function resetProgress() {
    if (progressTimerRef.current) { clearInterval(progressTimerRef.current); progressTimerRef.current = null }
    progressRef.current = 0
    setGoalChangeProgress(0)
  }

  useEffect(() => {
    if (!user) return
    loadSettings()
  }, [user])

  useFocusEffect(
    useCallback(() => {
      if (user) {
        getSyncLog(user.id).then(log => {
          setSyncLog(log)
        }).catch(() => {})
        // Also refresh plan
        supabase.from('training_plans').select('plan_json').eq('user_id', user.id)
          .order('generated_at', { ascending: false }).limit(1).single()
          .then(({ data }) => { if (data?.plan_json) setPlan(data.plan_json as GeneratedPlan) })
      }
    }, [user])
  )

  async function loadSettings() {
    setLoadingPrefs(true)
    const [{ data: pref }, { data: goal }, { data: startPref }, { data: planData }] = await Promise.all([
      supabase.from('user_preferences').select('preference_value').eq('user_id', user!.id).eq('preference_key', 'auto_sync_enabled').single(),
      supabase.from('user_goals').select('id, goal_type, race_date').eq('user_id', user!.id).order('created_at', { ascending: false }).limit(1).single(),
      supabase.from('user_preferences').select('preference_value').eq('user_id', user!.id).eq('preference_key', 'plan_start_date').single(),
      supabase.from('training_plans').select('plan_json').eq('user_id', user!.id).order('generated_at', { ascending: false }).limit(1).single(),
    ])
    setAutoSync(pref?.preference_value === true)
    if (goal) {
      setCurrentGoal(goal as { id: string; goal_type: GoalType; race_date: string | null })
      setPendingGoalType(goal.goal_type as GoalType)
      setPendingRaceDate(goal.race_date)
    }
    if (startPref?.preference_value) {
      const sd = startPref.preference_value as string
      setPendingStartDate(sd)
      setSavedStartDate(sd)
    }
    if (planData?.plan_json) setPlan(planData.plan_json as GeneratedPlan)
    setLoadingPrefs(false)
  }

  async function toggleAutoSync(value: boolean) {
    setSavingSync(true)
    setAutoSync(value)
    await supabase.from('user_preferences').upsert(
      { user_id: user!.id, preference_type: 'calendar', preference_key: 'auto_sync_enabled', preference_value: value, source: 'explicit' },
      { onConflict: 'user_id,preference_key' }
    )
    setSavingSync(false)
  }

  function classifyGoalChange(): 'goal_type' | 'date_only' | 'no_change' {
    if (!currentGoal || !pendingGoalType) return 'no_change'
    if (pendingGoalType !== currentGoal.goal_type) return 'goal_type'
    if (pendingRaceDate !== currentGoal.race_date) return 'date_only'
    if (savedStartDate && pendingStartDate !== savedStartDate) return 'date_only'
    return 'no_change'
  }

  function confirmGoalChange() {
    if (!pendingGoalType || !user) return
    const changeType = classifyGoalChange()
    const goalLabel = GOAL_META[pendingGoalType]?.label ?? pendingGoalType
    if (changeType === 'no_change') return
    if (changeType === 'date_only') {
      Alert.alert('Update plan timeline?', 'Your training plan will be regenerated to fit the new dates.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Update plan', style: 'default', onPress: () => executeDateChange() },
      ])
    } else {
      Alert.alert('Change training plan?', `This will delete your current plan and build a new ${goalLabel} plan.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Yes, change plan', style: 'destructive', onPress: () => executeGoalChange() },
      ])
    }
  }

  async function executeDateChange() {
    if (!currentGoal || !pendingGoalType || !user) return
    setSavingGoal(true)
    resetProgress()
    setGoalChangeStage('Saving updated timeline…')
    animateTo(20, 400)
    try {
      await supabase.from('user_goals').update({ race_date: pendingGoalType !== 'GENERAL_FITNESS' ? pendingRaceDate : null }).eq('id', currentGoal.id)
      setCurrentGoal({ ...currentGoal, race_date: pendingRaceDate })
      animateTo(30, 300)
      setGoalChangeStage('Building updated training plan…')
      const { data: existingPlan } = await supabase.from('training_plans').select('id').eq('user_id', user.id).order('generated_at', { ascending: false }).limit(1).single()
      const { data: prefs } = await supabase.from('user_preferences').select('preference_key, preference_value').eq('user_id', user.id)
      const prefMap: Record<string, unknown> = {}
      prefs?.forEach(p => { prefMap[p.preference_key] = p.preference_value })
      const trainingDays = (prefMap['training_days'] as DayOfWeek[]) ?? [1, 3, 5, 6]
      const energyPreference = (prefMap['energy_preference'] as string) ?? 'morning'
      const startDate = pendingStartDate
      await supabase.from('user_preferences').upsert({ user_id: user.id, preference_type: 'plan', preference_key: 'plan_start_date', preference_value: startDate, source: 'explicit' }, { onConflict: 'user_id,preference_key' })
      const goalMeta = GOAL_META[pendingGoalType]
      const newRaceDate = pendingGoalType !== 'GENERAL_FITNESS' ? pendingRaceDate : null
      const totalWeeks = newRaceDate ? (() => {
        const [sy, sm, sd] = startDate.split('-').map(Number)
        const [ry, rm, rd] = newRaceDate.split('-').map(Number)
        const days = Math.ceil((new Date(ry, rm - 1, rd).getTime() - new Date(sy, sm - 1, sd).getTime()) / 86400000)
        return Math.max(Math.ceil(days / 7), goalMeta.minWeeks)
      })() : (prefMap['plan_duration_weeks'] as number) ?? 12
      const newPlan = generatePlan({ goalType: pendingGoalType, raceDate: newRaceDate, totalWeeks, trainingDays, energyPreference, startDate })
      animateTo(55, 400)
      setGoalChangeStage('Updating Google Calendar…')
      if (existingPlan?.id) await supabase.from('training_plans').delete().eq('id', existingPlan.id)
      const { data: savedPlan } = await supabase.from('training_plans').insert({ user_id: user.id, goal_id: currentGoal.id, total_weeks: totalWeeks, plan_json: newPlan }).select().single()
      if (savedPlan?.id) {
        animateTo(90, 8000)
        await supabase.functions.invoke('populate-calendar', { body: { planId: savedPlan.id, userId: user.id, utcOffsetMinutes: -new Date().getTimezoneOffset(), force_full: true } })
      }
      animateTo(100, 400)
      setGoalChangeStage('Done!')
      setTimeout(() => { setShowGoalPicker(false); resetProgress(); setGoalChangeStage(null); router.replace('/(tabs)') }, 500)
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to update plan')
      setSavingGoal(false); resetProgress(); setGoalChangeStage(null)
    }
  }

  async function executeGoalChange() {
    if (!pendingGoalType || !user) return
    setSavingGoal(true)
    resetProgress()
    setGoalChangeStage('Removing old calendar events…')
    animateTo(5, 400)
    try {
      const { data: existingPlan } = await supabase.from('training_plans').select('id').eq('user_id', user.id).order('generated_at', { ascending: false }).limit(1).single()
      if (existingPlan?.id) {
        animateTo(28, 6000)
        await supabase.functions.invoke('populate-calendar', { body: { planId: existingPlan.id, userId: user.id, clear_only: true } })
        await supabase.from('training_plans').delete().eq('user_id', user.id)
      }
      animateTo(32, 300)
      setGoalChangeStage('Saving new goal…')
      const { data: newGoal } = await supabase.from('user_goals').insert({ user_id: user.id, goal_type: pendingGoalType, race_date: pendingGoalType === 'GENERAL_FITNESS' ? null : pendingRaceDate, training_days_per_week: (currentGoal as { training_days_per_week?: number })?.training_days_per_week ?? 4 }).select().single()
      if (!newGoal) throw new Error('Failed to save goal')
      setCurrentGoal(newGoal as { id: string; goal_type: GoalType; race_date: string | null })
      setPendingGoalType(newGoal.goal_type as GoalType)
      animateTo(48, 800)
      setGoalChangeStage('Building your training plan…')
      const { data: prefs } = await supabase.from('user_preferences').select('preference_key, preference_value').eq('user_id', user.id)
      const prefMap: Record<string, unknown> = {}
      prefs?.forEach(p => { prefMap[p.preference_key] = p.preference_value })
      const trainingDays = (prefMap['training_days'] as DayOfWeek[]) ?? [1, 3, 5, 6]
      const energyPreference = (prefMap['energy_preference'] as string) ?? 'morning'
      const startDate = pendingStartDate
      await supabase.from('user_preferences').upsert({ user_id: user.id, preference_type: 'plan', preference_key: 'plan_start_date', preference_value: startDate, source: 'explicit' }, { onConflict: 'user_id,preference_key' })
      const goalMeta = GOAL_META[pendingGoalType]
      const totalWeeks = newGoal.race_date ? (() => {
        const [sy, sm, sd] = startDate.split('-').map(Number)
        const [ry, rm, rd] = newGoal.race_date!.split('-').map(Number)
        const days = Math.ceil((new Date(ry, rm - 1, rd).getTime() - new Date(sy, sm - 1, sd).getTime()) / 86400000)
        return Math.max(Math.ceil(days / 7), goalMeta.minWeeks)
      })() : (prefMap['plan_duration_weeks'] as number) ?? 12
      const newPlan = generatePlan({ goalType: pendingGoalType, raceDate: newGoal.race_date, totalWeeks, trainingDays, energyPreference, startDate })
      animateTo(62, 400)
      setGoalChangeStage('Syncing to Google Calendar…')
      const { data: savedPlan } = await supabase.from('training_plans').insert({ user_id: user.id, goal_id: newGoal.id, total_weeks: totalWeeks, plan_json: newPlan }).select().single()
      if (savedPlan?.id) {
        animateTo(92, 10000)
        await supabase.functions.invoke('populate-calendar', { body: { planId: savedPlan.id, userId: user.id, utcOffsetMinutes: -new Date().getTimezoneOffset() } })
      }
      animateTo(100, 400)
      setGoalChangeStage('Done!')
      setTimeout(() => { setShowGoalPicker(false); resetProgress(); setGoalChangeStage(null); router.replace('/(tabs)') }, 500)
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to change plan')
      setSavingGoal(false); resetProgress(); setGoalChangeStage(null)
    }
  }

  async function handleUndoLastSync(entryId: string) {
    if (!user) return
    Alert.alert('Undo last sync?', 'This will move workouts back to where they were before the last sync.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Undo', style: 'default',
        onPress: async () => {
          setUndoingSyncId(entryId)
          try {
            const { data: planRow } = await supabase.from('training_plans').select('id').eq('user_id', user.id).order('generated_at', { ascending: false }).limit(1).single()
            if (!planRow?.id) { Alert.alert('Error', 'No active plan found'); setUndoingSyncId(null); return }
            const { data } = await supabase.functions.invoke('undo-sync', { body: { userId: user.id, planId: planRow.id } })
            const diagMsg = data?.diag ? `\n\n[diag] snapshot=${data.diag.snapshotRows} current=${data.diag.currentRows}` : ''
            if (data?.ok) {
              const updatedLog = syncLog.map((e, i) => i === 0 ? { ...e, undoable: false } : e)
              setSyncLog(updatedLog)
              await supabase.from('user_preferences').upsert({ user_id: user.id, preference_type: 'system', preference_key: 'sync_log', preference_value: updatedLog, source: 'explicit' }, { onConflict: 'user_id,preference_key' })
              Alert.alert('Sync undone', `Your calendar has been restored. ${data.restored} event(s) moved, ${data.deleted} removed.${diagMsg}`)
            } else {
              Alert.alert('Undo failed', `${data?.error ?? 'Could not undo sync'}${diagMsg}`)
            }
          } catch (e) { Alert.alert('Error', String(e)) }
          finally { setUndoingSyncId(null) }
        },
      },
    ])
  }

  if (!user) return null

  // ── Computed values ────────────────────────────────────────────────────────

  // Approximate streak: training days from plan start to today
  let streakDays = 0
  if (plan) {
    const [sy, sm, sd] = plan.startDate.split('-').map(Number)
    const planStart = new Date(sy, sm - 1, sd)
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const daysSinceStart = Math.max(0, differenceInDays(today, planStart))
    // Count days that had sessions in the plan up to today
    streakDays = Math.min(daysSinceStart, plan.totalWeeks * 7)
  }

  const rankInfo = getRankInfo(streakDays)
  const rankColor = BAND_COLORS[rankInfo.currentRank.band]
  const progress = plan ? getPlanProgress(plan) : 0

  let daysToRace: number | null = null
  if (plan?.raceDate) {
    const [ry, rm, rd] = plan.raceDate.split('-').map(Number)
    daysToRace = differenceInDays(new Date(ry, rm - 1, rd), new Date())
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      {/* Header */}
      <View style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <View>
          <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E', letterSpacing: 2, textTransform: 'uppercase', marginBottom: 2 }}>
            Athlete
          </Text>
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 28, color: '#FAFAFA', letterSpacing: -0.5 }}>
            You
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 4 }}>
          <SlottedMark size={20} variant="color" />
          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, letterSpacing: -0.3, color: '#FAFAFA' }}>slotted</Text>
        </View>
      </View>

      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 60 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loadingPrefs} onRefresh={loadSettings} tintColor="#3B82F6" title="Refreshing…" titleColor="#7A7A7E" />}
      >

        {/* Profile / Rank card */}
        <View style={{ backgroundColor: '#161618', borderWidth: 1, borderColor: '#242427', borderRadius: 14, padding: 18, marginBottom: 16 }}>
          {/* Rank insignia + info */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 16 }}>
            <Insignia rank={rankInfo.currentRank} size={48} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 20, color: '#FAFAFA', letterSpacing: -0.3 }} numberOfLines={1}>
                {rankInfo.currentRank.name}
              </Text>
              <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: rankColor.main, letterSpacing: 0.8, textTransform: 'uppercase', marginTop: 3 }} numberOfLines={1}>
                {rankInfo.currentRank.band.toUpperCase()} BAND
              </Text>
              <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: '#7A7A7E', letterSpacing: 0.5, marginTop: 1 }}>
                {streakDays} days active
              </Text>
            </View>
          </View>

          {/* Rank progress bar */}
          {rankInfo.nextRank && (
            <View style={{ marginBottom: 14 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
                <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9, color: '#7A7A7E', letterSpacing: 0.5 }}>
                  {rankInfo.currentRank.name.toUpperCase()}
                </Text>
                <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9, color: '#7A7A7E', letterSpacing: 0.5 }}>
                  {rankInfo.nextRank.name.toUpperCase()} IN {rankInfo.daysToNext}D
                </Text>
              </View>
              <View style={{ height: 3, backgroundColor: '#1B1B1E', borderRadius: 2, overflow: 'hidden' }}>
                <View style={{ height: '100%', backgroundColor: rankColor.main, borderRadius: 2, width: `${rankInfo.pct}%` }} />
              </View>
            </View>
          )}

          {/* Divider */}
          <View style={{ height: 1, backgroundColor: '#242427', marginBottom: 14 }} />

          {/* Goal + race */}
          {currentGoal && (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                  <Text style={{ fontSize: 18 }}>{GOAL_META[currentGoal.goal_type]?.icon ?? ''}</Text>
                  <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, color: '#FAFAFA' }}>
                    {GOAL_META[currentGoal.goal_type]?.label ?? currentGoal.goal_type}
                  </Text>
                </View>
                {currentGoal.race_date && (
                  <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: '#7A7A7E', letterSpacing: 0.5, textTransform: 'uppercase' }}>
                    RACE {new Date(currentGoal.race_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()}
                  </Text>
                )}
              </View>
              <Pressable
                onPress={() => setShowGoalPicker(true)}
                style={{ backgroundColor: '#1B1B1E', borderWidth: 1, borderColor: '#242427', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 }}
              >
                <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 12, color: '#7A7A7E' }}>Change</Text>
              </Pressable>
            </View>
          )}
          {!currentGoal && !loadingPrefs && (
            <Pressable onPress={() => setShowGoalPicker(true)} style={{ backgroundColor: '#3B82F6', borderRadius: 10, paddingVertical: 10, alignItems: 'center' }}>
              <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 13, color: '#FAFAFA' }}>Set a goal</Text>
            </Pressable>
          )}
        </View>

        {/* Progress card */}
        {plan && (
          <View style={{ backgroundColor: '#161618', borderWidth: 1, borderColor: '#242427', borderRadius: 14, padding: 18, marginBottom: 16 }}>
            <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 9.5, color: '#7A7A7E', letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 14 }}>
              PROGRESS
            </Text>

            {/* Stats */}
            <View style={{ flexDirection: 'row', marginBottom: 16 }}>
              {[
                { label: 'DONE', value: `${progress}%` },
                { label: 'WEEKS', value: `${plan.totalWeeks}` },
                ...(daysToRace !== null ? [{ label: 'TO RACE', value: daysToRace > 0 ? `${daysToRace}d` : 'Now' }] : []),
              ].map(({ label, value }, i, arr) => (
                <View key={label} style={{ flex: 1, alignItems: 'center', borderRightWidth: i < arr.length - 1 ? 1 : 0, borderRightColor: '#242427', paddingVertical: 2 }}>
                  <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 20, color: '#FAFAFA' }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{value}</Text>
                  <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 8, color: '#7A7A7E', letterSpacing: 0.5, marginTop: 3, textAlign: 'center' }} numberOfLines={1}>{label}</Text>
                </View>
              ))}
            </View>

            {/* Progress bar */}
            <View style={{ height: 3, backgroundColor: '#1B1B1E', borderRadius: 2, overflow: 'hidden' }}>
              <View style={{ height: '100%', backgroundColor: '#3B82F6', borderRadius: 2, width: `${progress}%` }} />
            </View>
          </View>
        )}

        {/* Calendar sync */}
        <View style={{ backgroundColor: '#161618', borderWidth: 1, borderColor: '#242427', borderRadius: 14, padding: 16, marginBottom: 16 }}>
          <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 9.5, color: '#7A7A7E', letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 14 }}>
            CALENDAR SYNC
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
            <View style={{ flex: 1, marginRight: 16 }}>
              <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, color: '#FAFAFA', marginBottom: 4 }}>
                Automatic adjustments
              </Text>
              <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 12, color: '#7A7A7E', lineHeight: 18 }}>
                {autoSync
                  ? 'Slotted checks for conflicts on open and reschedules automatically.'
                  : 'Changes are proposed for your approval before updating your calendar.'}
              </Text>
            </View>
            {loadingPrefs ? <ActivityIndicator size="small" color="#3B82F6" /> : (
              <Switch value={autoSync} onValueChange={toggleAutoSync} disabled={savingSync}
                trackColor={{ false: '#242427', true: '#3B82F6' }} thumbColor="#FAFAFA" />
            )}
          </View>
        </View>

        {/* Advanced settings */}
        <View style={{ backgroundColor: '#161618', borderWidth: 1, borderColor: '#242427', borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
          <Pressable
            onPress={() => setAdvancedOpen(o => !o)}
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16 }}
          >
            <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 9.5, color: '#7A7A7E', letterSpacing: 1.5, textTransform: 'uppercase' }}>
              ADVANCED SETTINGS
            </Text>
            <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 11, color: '#7A7A7E' }}>
              {advancedOpen ? '▲' : '▼'}
            </Text>
          </Pressable>
          {advancedOpen && (
            <View style={{ borderTopWidth: 1, borderTopColor: '#242427', paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 }}>
              <PreferencesPanel
                autoSync={autoSync}
                onSyncComplete={() => {
                  getSyncLog(user!.id).then(log => {
                    setSyncLog(log)
                  }).catch(() => {})
                }}
              />
            </View>
          )}
        </View>

        {/* Sync history */}
        {syncLog.length > 0 && (
          <View style={{ backgroundColor: '#161618', borderWidth: 1, borderColor: '#242427', borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
            <Pressable
              onPress={() => setSyncHistoryOpen(o => !o)}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16 }}
            >
              <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 9.5, color: '#7A7A7E', letterSpacing: 1.5, textTransform: 'uppercase' }}>
                SYNC HISTORY · {syncLog.length}
              </Text>
              <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 11, color: '#7A7A7E' }}>
                {syncHistoryOpen ? '▲' : '▼'}
              </Text>
            </Pressable>
            {syncHistoryOpen && (
              <View style={{ borderTopWidth: 1, borderTopColor: '#242427', padding: 12, gap: 8 }}>
                {syncLog.map((entry, index) => {
                  const isExpanded = expandedLogEntry === entry.id
                  const isLatest = index === 0
                  const canUndo = isLatest && entry.undoable
                  const d = new Date(entry.timestamp)
                  const dateStr = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                  const timeStr = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
                  const triggerLabel = entry.trigger === 'auto_open' ? 'Auto-sync' : entry.trigger === 'preference_change' ? 'Preference change' : 'Manual sync'
                  const primaryLabel = (entry.trigger === 'preference_change' && entry.reason) ? entry.reason : triggerLabel
                  const summary = [entry.created > 0 ? `${entry.created} added` : '', entry.moved > 0 ? `${entry.moved} moved` : ''].filter(Boolean).join(', ') || 'No changes'
                  return (
                    <Pressable
                      key={entry.id}
                      onPress={() => setExpandedLogEntry(isExpanded ? null : entry.id)}
                      style={{ backgroundColor: '#1B1B1E', borderWidth: 1, borderColor: '#242427', borderRadius: 10, padding: 12 }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 12, color: '#FAFAFA' }}>{primaryLabel} · {summary}</Text>
                          <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: '#7A7A7E', marginTop: 2 }}>{dateStr} at {timeStr}</Text>
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          {canUndo && (
                            <Pressable
                              onPress={(e) => { e.stopPropagation(); handleUndoLastSync(entry.id) }}
                              disabled={undoingSyncId === entry.id}
                              style={{ backgroundColor: '#242427', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4 }}
                            >
                              <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 11, color: '#7A7A7E' }}>
                                {undoingSyncId === entry.id ? 'Undoing…' : 'Undo'}
                              </Text>
                            </Pressable>
                          )}
                          <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E' }}>{isExpanded ? '▲' : '▼'}</Text>
                        </View>
                      </View>
                      {isExpanded && entry.changes.length > 0 && (
                        <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#242427', gap: 3 }}>
                          {entry.changes.map((c, i) => (
                            <Text key={i} style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 11, color: '#7A7A7E' }}>· {c}</Text>
                          ))}
                        </View>
                      )}
                      {isExpanded && entry.changes.length === 0 && (
                        <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 11, color: '#7A7A7E', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#242427' }}>
                          No events were moved or created.
                        </Text>
                      )}
                    </Pressable>
                  )
                })}
              </View>
            )}
          </View>
        )}

        {/* Sign out */}
        <Pressable
          onPress={async () => { await signOut(); router.replace('/auth') }}
          style={{ borderWidth: 1, borderColor: '#242427', borderRadius: 14, paddingVertical: 14, alignItems: 'center' }}
        >
          <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 13, color: '#7A7A7E' }}>Sign out</Text>
        </Pressable>

      </ScrollView>

      {/* Goal change modal */}
      <Modal visible={showGoalPicker} animationType="slide" onRequestClose={() => { if (!savingGoal) setShowGoalPicker(false) }}>
        <SafeAreaView className="flex-1 bg-background">
          {savingGoal && (
            <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: '#0F0F0F', zIndex: 50, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
              <Text style={{ fontSize: 40, marginBottom: 20 }}>{GOAL_META[pendingGoalType ?? 'GENERAL_FITNESS']?.icon ?? '🏃'}</Text>
              <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 18, color: '#FAFAFA', marginBottom: 8, textAlign: 'center' }}>
                {goalChangeStage ?? 'Working…'}
              </Text>
              <View style={{ width: '100%', height: 4, backgroundColor: '#1B1B1E', borderRadius: 2, overflow: 'hidden', marginTop: 20 }}>
                <View style={{ height: '100%', backgroundColor: '#3B82F6', borderRadius: 2, width: `${goalChangeProgress}%` }} />
              </View>
              <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 12, color: '#7A7A7E', marginTop: 12 }}>
                {goalChangeProgress}%
              </Text>
            </View>
          )}
          <View style={{ borderBottomWidth: 1, borderBottomColor: '#242427', paddingHorizontal: 20, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Pressable onPress={() => { if (!savingGoal) setShowGoalPicker(false) }}>
              <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 14, color: savingGoal ? '#242427' : '#7A7A7E' }}>Cancel</Text>
            </Pressable>
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 15, color: '#FAFAFA' }}>Change goal</Text>
            <Pressable onPress={confirmGoalChange} disabled={!pendingGoalType || savingGoal}>
              {savingGoal
                ? <ActivityIndicator size="small" color="#3B82F6" />
                : <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, color: pendingGoalType ? '#3B82F6' : '#242427' }}>Save</Text>}
            </Pressable>
          </View>

          <ScrollView className="flex-1" contentContainerStyle={{ padding: 20, gap: 24 }}>
            <GoalSelection selected={pendingGoalType} onChange={setPendingGoalType} />

            {pendingGoalType && (
              <View>
                <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, color: '#FAFAFA', marginBottom: 8 }}>Training start date</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                  {[
                    { label: 'Tomorrow',    date: format(addDays(new Date(), 1), 'yyyy-MM-dd') },
                    { label: 'This Monday', date: (() => { const d = new Date(); const diff = (1 - d.getDay() + 7) % 7 || 7; d.setDate(d.getDate() + diff); return format(d, 'yyyy-MM-dd') })() },
                    { label: 'Next Monday', date: (() => { const d = new Date(); const diff = (1 - d.getDay() + 7) % 7 || 7; d.setDate(d.getDate() + diff + 7); return format(d, 'yyyy-MM-dd') })() },
                  ].map(({ label, date }) => (
                    <Pressable key={label} onPress={() => setPendingStartDate(date)} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: pendingStartDate === date ? '#3B82F6' : '#242427', backgroundColor: pendingStartDate === date ? 'rgba(59,130,246,0.1)' : '#1B1B1E' }}>
                      <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 13, color: pendingStartDate === date ? '#3B82F6' : '#7A7A7E' }}>{label}</Text>
                      <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: '#7A7A7E', marginTop: 2 }}>{format(parseISO(date), 'MMM d')}</Text>
                    </Pressable>
                  ))}
                </View>
                <Pressable onPress={() => setShowStartPicker(true)} style={{ height: 44, paddingHorizontal: 14, backgroundColor: '#161618', borderWidth: 1, borderColor: '#242427', borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 14, color: '#FAFAFA' }}>{format(parseISO(pendingStartDate), 'EEEE, MMM d, yyyy')}</Text>
                  <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: '#7A7A7E' }}>CUSTOM</Text>
                </Pressable>
                {Platform.OS === 'ios' && showStartPicker && (
                  <Modal visible transparent animationType="slide" onRequestClose={() => setShowStartPicker(false)}>
                    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' }}>
                      <View style={{ backgroundColor: '#161618', borderTopWidth: 1, borderTopColor: '#242427', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: 32 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 }}>
                          <Pressable onPress={() => setShowStartPicker(false)}><Text style={{ color: '#7A7A7E', fontSize: 14 }}>Cancel</Text></Pressable>
                          <Text style={{ color: '#FAFAFA', fontSize: 14, fontFamily: 'SpaceGrotesk-SemiBold' }}>Start Date</Text>
                          <Pressable onPress={() => setShowStartPicker(false)}><Text style={{ color: '#3B82F6', fontSize: 14, fontFamily: 'SpaceGrotesk-SemiBold' }}>Done</Text></Pressable>
                        </View>
                        <DateTimePicker value={parseISO(pendingStartDate)} mode="date" display="spinner" minimumDate={new Date()} onChange={(_, d) => { if (d) setPendingStartDate(format(d, 'yyyy-MM-dd')) }} textColor="#FAFAFA" />
                      </View>
                    </View>
                  </Modal>
                )}
              </View>
            )}

            {pendingGoalType && pendingGoalType !== 'GENERAL_FITNESS' && (
              <View>
                <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, color: '#FAFAFA', marginBottom: 10 }}>Race date</Text>
                <Pressable onPress={() => setShowDatePicker(true)} style={{ height: 52, paddingHorizontal: 14, backgroundColor: '#161618', borderWidth: 1, borderColor: '#242427', borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 14, color: pendingRaceDate ? '#FAFAFA' : '#7A7A7E' }}>
                    {pendingRaceDate ? format(parseISO(pendingRaceDate), 'EEEE, MMMM d, yyyy') : 'Select race date'}
                  </Text>
                  <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: '#7A7A7E' }}>TAP TO CHANGE</Text>
                </Pressable>
                {Platform.OS === 'ios' && showDatePicker && (
                  <Modal visible transparent animationType="slide" onRequestClose={() => setShowDatePicker(false)}>
                    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' }}>
                      <View style={{ backgroundColor: '#161618', borderTopWidth: 1, borderTopColor: '#242427', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: 32 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 }}>
                          <Pressable onPress={() => setShowDatePicker(false)}><Text style={{ color: '#7A7A7E', fontSize: 14 }}>Cancel</Text></Pressable>
                          <Text style={{ color: '#FAFAFA', fontSize: 14, fontFamily: 'SpaceGrotesk-SemiBold' }}>Race Date</Text>
                          <Pressable onPress={() => setShowDatePicker(false)}><Text style={{ color: '#3B82F6', fontSize: 14, fontFamily: 'SpaceGrotesk-SemiBold' }}>Done</Text></Pressable>
                        </View>
                        <DateTimePicker value={pendingRaceDate ? parseISO(pendingRaceDate) : new Date()} mode="date" display="spinner" minimumDate={new Date()} onChange={(_, d) => { if (d) setPendingRaceDate(format(d, 'yyyy-MM-dd')) }} textColor="#FAFAFA" />
                      </View>
                    </View>
                  </Modal>
                )}
              </View>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  )
}
