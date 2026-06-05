import { useState, useEffect, useCallback, useRef } from 'react'
import { View, Text, Pressable, Modal, ScrollView, ActivityIndicator, Animated, useWindowDimensions, Alert } from 'react-native'
import Slider from '@react-native-community/slider'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { appendSyncLog, buildSyncAlertBody } from '../../lib/syncLog'
import { updatePlanLongSessionDay } from '../../lib/planGenerator'
import type { DayOfWeek, IntensityLevel, ExplicitPreferences, BlockedTime, TimeWindow } from '../../types'
import { DAY_NAMES, DAY_SHORT } from '../../types'
import { TimeWindows } from '../onboarding/steps/TimeWindows'
import { generateId, cn } from '../../lib/utils'
import type { GeneratedPlan } from '../../types/plan'

function PrefSyncBar({ visible }: { visible: boolean }) {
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
    <View style={{ height: 2, backgroundColor: '#1e1e1e', overflow: 'hidden', marginBottom: 4 }}>
      <Animated.View style={{ position: 'absolute', height: '100%', width: barW, backgroundColor: '#3b82f6', transform: [{ translateX: tx }] }} />
    </View>
  )
}

const DAYS_ORDER: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0]
const INTENSITY_OPTIONS: IntensityLevel[] = ['Easy', 'Hard', 'No preference']

function formatPrefChangeReason(key?: string, value?: unknown): string {
  if (!key) return 'Preferences updated'
  const labels: Record<string, (v: unknown) => string> = {
    long_session_day: (v) => `Long session day → ${DAY_NAMES[v as DayOfWeek]}`,
    weekday_duration_cap_minutes: (v) => `Weekday cap → ${v} min`,
    minimum_gap_before_minutes: (v) => `Before-workout buffer → ${v === 0 ? 'none' : `${v} min`}`,
    minimum_gap_after_minutes: (v) => `After-workout buffer → ${v === 0 ? 'none' : `${v} min`}`,
    hard_blocked_times: () => 'Blocked times updated',
    intensity_by_day: () => 'Session intensity updated',
    time_windows: () => 'Training time windows updated',
    training_days: () => 'Training days updated',
  }
  return labels[key]?.(value) ?? 'Preferences updated'
}

const DEFAULT_PREFS: ExplicitPreferences = {
  longSessionDay: 6,
  weekdayDurationCapMinutes: 90,
  hardBlockedTimes: [],
  intensityByDay: {},
  minimumGapBeforeMinutes: 30,
  minimumGapAfterMinutes: 45,
  preferredRestDays: [],
}

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

interface PrefsPanelProps {
  autoSync?: boolean
  onSyncComplete?: () => void   // called after a successful preference-triggered resync
}

export function PreferencesPanel({ autoSync: autoSyncProp, onSyncComplete }: PrefsPanelProps) {
  const { user } = useAuth()
  const [prefs, setPrefs] = useState<ExplicitPreferences>(DEFAULT_PREFS)
  const [timeWindows, setTimeWindows] = useState<Partial<Record<DayOfWeek, TimeWindow>>>({})
  const [trainingDays, setTrainingDays] = useState<DayOfWeek[]>([1, 3, 5, 6])
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'done'>('idle')
  const [loading, setLoading] = useState(true)
  const [showBlockModal, setShowBlockModal] = useState(false)
  const [newBlock, setNewBlock] = useState({ dayOfWeek: 4 as DayOfWeek, startHour: 18, endHour: 21 })
  const resyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!user) return
    loadPreferences()
  }, [user])

  async function loadPreferences() {
    const { data } = await supabase
      .from('user_preferences')
      .select('preference_key, preference_value')
      .eq('user_id', user!.id)
      .eq('source', 'explicit')
    if (data) {
      const map: Record<string, unknown> = {}
      data.forEach((r) => { map[r.preference_key] = r.preference_value })
      setPrefs({
        longSessionDay: (map['long_session_day'] as DayOfWeek) ?? 6,
        weekdayDurationCapMinutes: (map['weekday_duration_cap_minutes'] as number) ?? 90,
        hardBlockedTimes: (map['hard_blocked_times'] as BlockedTime[]) ?? [],
        intensityByDay: (map['intensity_by_day'] as Record<DayOfWeek, IntensityLevel>) ?? {},
        minimumGapBeforeMinutes: (map['minimum_gap_before_minutes'] as number) ?? 30,
        minimumGapAfterMinutes: (map['minimum_gap_after_minutes'] as number) ?? 45,
        preferredRestDays: (map['preferred_rest_days'] as DayOfWeek[]) ?? [],
      })
      setTimeWindows((map['time_windows'] as Partial<Record<DayOfWeek, TimeWindow>>) ?? {})
      setTrainingDays((map['training_days'] as DayOfWeek[]) ?? [1, 3, 5, 6])
    }
    setLoading(false)
  }

  const save = useCallback(async (key: string, value: unknown, type: string) => {
    if (!user) return
    setStatus('saving')
    const { error } = await supabase.from('user_preferences').upsert(
      { user_id: user.id, preference_type: type, preference_key: key, preference_value: value, source: 'explicit' },
      { onConflict: 'user_id,preference_key' }
    )
    setStatus(error ? 'error' : 'saved')
    setTimeout(() => setStatus('idle'), 2000)
    scheduleResync(key, value)
  }, [user])

  function scheduleResync(changedKey?: string, changedValue?: unknown) {
    if (resyncTimer.current) clearTimeout(resyncTimer.current)
    resyncTimer.current = setTimeout(() => triggerCalendarResync(changedKey, changedValue), 2000)
  }

  async function triggerCalendarResync(changedKey?: string, changedValue?: unknown, reason?: string) {
    if (!user) return
    let syncEnabled = autoSyncProp
    if (syncEnabled === undefined) {
      const { data: syncPref } = await supabase
        .from('user_preferences').select('preference_value')
        .eq('user_id', user.id).eq('preference_key', 'auto_sync_enabled').single()
      syncEnabled = syncPref?.preference_value === true
    }
    const resolvedReason = reason ?? formatPrefChangeReason(changedKey, changedValue)
    if (!syncEnabled) {
      Alert.alert(
        'Update calendar?',
        'Auto-sync is off. Apply this preference change to your Google Calendar now?',
        [
          { text: 'Not now', style: 'cancel' },
          { text: 'Update calendar', onPress: () => executeResync(changedKey, changedValue, resolvedReason) },
        ]
      )
      return
    }
    await executeResync(changedKey, changedValue, resolvedReason)
  }

  async function executeResync(changedKey?: string, changedValue?: unknown, reason?: string) {
    if (!user) return
    const { data: planRow } = await supabase
      .from('training_plans')
      .select('id, plan_json')
      .eq('user_id', user.id)
      .order('generated_at', { ascending: false })
      .limit(1)
      .single()
    if (!planRow?.id) return

    setSyncStatus('syncing')
    try {
      if (changedKey === 'long_session_day' && typeof changedValue === 'number') {
        const updatedPlan = updatePlanLongSessionDay(planRow.plan_json as GeneratedPlan, changedValue as DayOfWeek)
        await supabase.from('training_plans').update({ plan_json: updatedPlan }).eq('id', planRow.id)
      }

      const { data } = await supabase.functions.invoke('populate-calendar', {
        body: { planId: planRow.id, userId: user.id, force_full: true, utcOffsetMinutes: -new Date().getTimezoneOffset() },
      })

      setSyncStatus('done')
      setTimeout(() => setSyncStatus('idle'), 3000)

      const body = data?.ok ? buildSyncAlertBody(data) : null
      if (body) {
        appendSyncLog(user.id, {
          trigger: 'preference_change',
          reason: reason ?? formatPrefChangeReason(changedKey, changedValue),
          created: data.created ?? 0,
          moved: data.moved ?? 0,
          changes: data.changes ?? [],
          undoable: true,
        })
          .then(() => onSyncComplete?.())  // notify parent to refresh sync log
          .catch(console.warn)
        Alert.alert('Calendar updated', body)
      }
    } catch (e) {
      console.warn('[PreferencesPanel] resync failed:', e)
      setSyncStatus('idle')
    }
  }

  function update<K extends keyof ExplicitPreferences>(k: K, v: ExplicitPreferences[K], key: string, type: string) {
    setPrefs((p) => ({ ...p, [k]: v }))
    save(key, v, type)
  }

  function addBlock() {
    const block: BlockedTime = {
      id: generateId(),
      dayOfWeek: newBlock.dayOfWeek,
      startTime: `${String(newBlock.startHour).padStart(2, '0')}:00`,
      endTime: `${String(newBlock.endHour % 24).padStart(2, '0')}:00`,
    }
    const next = [...prefs.hardBlockedTimes, block]
    setPrefs((p) => ({ ...p, hardBlockedTimes: next }))
    save('hard_blocked_times', next, 'time')
    setShowBlockModal(false)
  }

  function removeBlock(id: string) {
    const next = prefs.hardBlockedTimes.filter((b) => b.id !== id)
    setPrefs((p) => ({ ...p, hardBlockedTimes: next }))
    save('hard_blocked_times', next, 'time')
  }

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center py-12">
        <ActivityIndicator color="#3b82f6" />
      </View>
    )
  }

  return (
    <View className="gap-7">
      {/* Status */}
      <PrefSyncBar visible={syncStatus === 'syncing'} />
      <View className="flex-row items-center justify-between">
        <View className="flex-1">
          <Text className="text-xl font-semibold text-white">Preferred Training Times</Text>
          <Text className="text-sm text-neutral-400 mt-0.5">Changes automatically resync your calendar</Text>
        </View>
        <View className="items-end gap-0.5">
          {status !== 'idle' && (
            <Text className={status === 'saving' ? 'text-neutral-500 text-xs' : status === 'saved' ? 'text-green-400 text-xs' : 'text-red-400 text-xs'}>
              {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved ✓' : 'Error'}
            </Text>
          )}
          {syncStatus !== 'idle' && (
            <Text className={syncStatus === 'syncing' ? 'text-blue-400 text-xs' : 'text-green-400 text-xs'}>
              {syncStatus === 'syncing' ? 'Syncing calendar…' : '✓ Calendar updated'}
            </Text>
          )}
        </View>
      </View>

      {/* Preferred training times */}
      <View>
        <TimeWindows
          trainingDays={trainingDays}
          windows={timeWindows}
          onChange={(day, window) => {
            const next = { ...timeWindows, [day]: window }
            setTimeWindows(next)
            save('time_windows', next, 'time')
          }}
        />
      </View>

      {/* Long session day */}
      <View>
        <Text className="text-sm font-semibold text-white mb-1">Long session day</Text>
        <Text className="text-xs text-neutral-600 mb-3">Your longest weekly session is always placed here</Text>
        <View className="flex-row flex-wrap gap-2">
          {DAYS_ORDER.map((day) => (
            <Pressable
              key={day}
              onPress={() => update('longSessionDay', day, 'long_session_day', 'workout')}
              className={cn('px-3 py-1.5 rounded-lg border', prefs.longSessionDay === day ? 'bg-blue-500/10 border-accent' : 'bg-surface border-border')}
            >
              <Text className={prefs.longSessionDay === day ? 'text-accent text-sm font-medium' : 'text-neutral-400 text-sm'}>
                {DAY_SHORT[day]}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* Duration cap */}
      <View>
        <Text className="text-sm font-semibold text-white mb-1">Weekday session cap</Text>
        <Text className="text-xs text-neutral-600 mb-3">Maximum session length Monday–Friday</Text>
        <View className="flex-row items-center gap-3">
          <Slider
            style={{ flex: 1, height: 40 }}
            minimumValue={30}
            maximumValue={180}
            step={15}
            value={prefs.weekdayDurationCapMinutes}
            onValueChange={(v) => setPrefs((p) => ({ ...p, weekdayDurationCapMinutes: Math.round(v) }))}
            onSlidingComplete={(v) => save('weekday_duration_cap_minutes', Math.round(v), 'time')}
            minimumTrackTintColor="#3b82f6"
            maximumTrackTintColor="#2a2a2a"
            thumbTintColor="#3b82f6"
          />
          <Text className="text-sm font-medium text-white w-16 text-right">
            {prefs.weekdayDurationCapMinutes} min
          </Text>
        </View>
      </View>

      {/* Buffer times */}
      <View>
        <Text className="text-sm font-semibold text-white mb-1">Buffer times</Text>
        <Text className="text-xs text-neutral-600 mb-3">Slotted leaves these gaps around sessions when placing them in your calendar.</Text>
        <View className="gap-3">
          {[
            { label: 'Before workout', subtitle: 'Gap before the session starts — e.g. 30 min so a 7am meeting doesn\'t push into a 7:30am run', key: 'minimumGapBeforeMinutes', prefKey: 'minimum_gap_before_minutes', value: prefs.minimumGapBeforeMinutes },
            { label: 'After workout', subtitle: 'Gap after the session ends — for shower, commute, or recovery before your next event', key: 'minimumGapAfterMinutes', prefKey: 'minimum_gap_after_minutes', value: prefs.minimumGapAfterMinutes },
          ].map(({ label, subtitle, key, prefKey, value }) => (
            <View key={key} className="bg-surface border border-border rounded-xl p-3">
              <Text className="text-xs font-medium text-neutral-400 mb-0.5">{label}</Text>
              <Text className="text-xs text-neutral-600 mb-3">{subtitle}</Text>
              <View className="flex-row flex-wrap gap-1.5">
                {[0, 15, 30, 45, 60].map((mins) => (
                  <Pressable
                    key={mins}
                    onPress={() => update(key as keyof ExplicitPreferences, mins as never, prefKey, 'time')}
                    className={cn('px-2.5 py-1 rounded border', value === mins ? 'bg-blue-500/10 border-accent' : 'bg-[#222222] border-border')}
                  >
                    <Text className={value === mins ? 'text-accent text-xs font-medium' : 'text-neutral-400 text-xs'}>
                      {mins === 0 ? 'None' : `${mins}m`}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ))}
        </View>
      </View>

      {/* Intensity by day */}
      <View>
        <Text className="text-sm font-semibold text-white mb-1">Session type by day</Text>
        <Text className="text-xs text-neutral-600 mb-3">Easy days get aerobic and recovery sessions. Hard days get threshold, intervals, or circuits.</Text>
        <View className="gap-2.5">
          {DAYS_ORDER.map((day) => {
            const current = prefs.intensityByDay[day] ?? 'No preference'
            return (
              <View key={day} className="flex-row items-center gap-2">
                <Text className="text-xs text-neutral-400 w-10">{DAY_SHORT[day]}</Text>
                <View className="flex-row gap-1.5">
                  {INTENSITY_OPTIONS.map((opt) => (
                    <Pressable
                      key={opt}
                      onPress={() => {
                        const next = { ...prefs.intensityByDay, [day]: opt }
                        setPrefs((p) => ({ ...p, intensityByDay: next }))
                        save('intensity_by_day', next, 'workout')
                      }}
                      className={cn(
                        'px-2.5 py-1 rounded border',
                        current === opt
                          ? opt === 'Hard' ? 'bg-red-500/10 border-red-500/40'
                          : opt === 'Easy' ? 'bg-green-500/10 border-green-500/40'
                          : 'bg-[#222222] border-border'
                          : 'bg-surface border-border'
                      )}
                    >
                      <Text className={cn('text-xs font-medium',
                        current === opt
                          ? opt === 'Hard' ? 'text-red-400' : opt === 'Easy' ? 'text-green-400' : 'text-neutral-400'
                          : 'text-neutral-600'
                      )}>
                        {opt}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )
          })}
        </View>
      </View>

      {/* Blocked times */}
      <View>
        <Text className="text-sm font-semibold text-white mb-1">Hard blocked times</Text>
        <Text className="text-xs text-neutral-600 mb-3">Slotted never schedules workouts during these windows</Text>
        {prefs.hardBlockedTimes.map((block) => (
          <View key={block.id} className="flex-row items-center justify-between bg-surface border border-border rounded-xl px-3 py-2.5 mb-2">
            <Text className="text-sm text-neutral-400">{DAY_NAMES[block.dayOfWeek]} · {block.startTime}–{block.endTime}</Text>
            <Pressable onPress={() => removeBlock(block.id)}>
              <Text className="text-neutral-600 ml-4 text-lg">✕</Text>
            </Pressable>
          </View>
        ))}
        <Pressable
          onPress={() => setShowBlockModal(true)}
          className="flex-row items-center justify-center gap-2 h-11 bg-blue-500/10 border border-accent/30 rounded-xl"
        >
          <Text className="text-accent font-medium text-sm">+ Add blocked time</Text>
        </Pressable>
      </View>

      {/* Block modal */}
      <Modal visible={showBlockModal} transparent animationType="slide" onRequestClose={() => setShowBlockModal(false)}>
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-surface border-t border-border rounded-t-2xl px-6 pt-4 pb-12">
            <Text className="text-white font-semibold text-base mb-4">Add blocked window</Text>
            <Text className="text-xs text-neutral-600 mb-2">Day</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-4">
              <View className="flex-row gap-2">
                {DAYS_ORDER.map((d) => (
                  <Pressable key={d} onPress={() => setNewBlock((b) => ({ ...b, dayOfWeek: d }))}
                    className={cn('px-3 py-1.5 rounded-lg border', newBlock.dayOfWeek === d ? 'bg-blue-500/10 border-accent' : 'bg-[#222222] border-border')}>
                    <Text className={newBlock.dayOfWeek === d ? 'text-accent text-sm' : 'text-neutral-400 text-sm'}>{DAY_SHORT[d]}</Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
            <Text className="text-xs text-neutral-600 mb-2">Start — {String(newBlock.startHour).padStart(2, '0')}:00</Text>
            <Slider style={{ height: 40, marginBottom: 12 }} minimumValue={0} maximumValue={23} step={1}
              value={newBlock.startHour} onValueChange={(v) => setNewBlock((b) => ({ ...b, startHour: Math.round(v) }))}
              minimumTrackTintColor="#3b82f6" maximumTrackTintColor="#2a2a2a" thumbTintColor="#3b82f6" />
            <Text className="text-xs text-neutral-600 mb-2">End — {String(newBlock.endHour % 24).padStart(2, '0')}:00</Text>
            <Slider style={{ height: 40, marginBottom: 20 }} minimumValue={1} maximumValue={24} step={1}
              value={newBlock.endHour} onValueChange={(v) => setNewBlock((b) => ({ ...b, endHour: Math.round(v) }))}
              minimumTrackTintColor="#3b82f6" maximumTrackTintColor="#2a2a2a" thumbTintColor="#3b82f6" />
            <View className="flex-row gap-3">
              <Pressable onPress={() => setShowBlockModal(false)} className="flex-1 h-12 bg-[#222222] border border-border rounded-xl items-center justify-center">
                <Text className="text-neutral-400 font-medium">Cancel</Text>
              </Pressable>
              <Pressable onPress={addBlock} className="flex-1 h-12 bg-accent rounded-xl items-center justify-center">
                <Text className="text-white font-medium">Add</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  )
}
