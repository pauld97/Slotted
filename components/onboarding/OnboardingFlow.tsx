import { useState } from 'react'
import { View, Text, ScrollView, Pressable, KeyboardAvoidingView, Platform, SafeAreaView } from 'react-native'
import { router } from 'expo-router'
import { StepIndicator } from '../ui/StepIndicator'
import { SlottedMark } from '../ui/SlottedMark'
import { Button } from '../ui/Button'
import { GoalSelection } from './steps/GoalSelection'
import { RaceDate } from './steps/RaceDate'
import { TrainingDays } from './steps/TrainingDays'
import { TimeWindows } from './steps/TimeWindows'
import { EnergyPreference, type EnergyWindow } from './steps/EnergyPreference'
import { CalendarConnect } from './steps/CalendarConnect'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { format, addDays } from 'date-fns'
import type { GoalType, DayOfWeek } from '../../types'
import { GOAL_META } from '../../types'

const STEP_LABELS = ['Goal', 'Race', 'Days', 'Times', 'Energy', 'Calendar'] as const
type StepIndex = 1 | 2 | 3 | 4 | 5 | 6

interface OnboardingState {
  goalType: GoalType | null
  raceDate: string | null
  startDate: string
  durationWeeks: number
  trainingDays: DayOfWeek[]
  timeWindows: Partial<Record<DayOfWeek, { startTime: string; durationMinutes: number }>>
  energyPreference: EnergyWindow | null
  calendarConnected: boolean
}

export function OnboardingFlow() {
  const { user } = useAuth()
  const [step, setStep] = useState<StepIndex>(1)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [data, setData] = useState<OnboardingState>({
    goalType: null,
    raceDate: null,
    startDate: format(addDays(new Date(), 1), 'yyyy-MM-dd'),
    durationWeeks: 12,
    trainingDays: [1, 3, 5, 6] as DayOfWeek[],
    timeWindows: {},
    energyPreference: null,
    calendarConnected: false,
  })

  function canAdvance(): boolean {
    if (step === 1) return data.goalType !== null
    if (step === 2) {
      if (data.goalType === 'GENERAL_FITNESS') return true
      if (!data.raceDate) return false
      const [sy,sm,sd] = data.startDate.split('-').map(Number)
      const [ry,rm,rd] = data.raceDate.split('-').map(Number)
      const days = Math.ceil((new Date(ry,rm-1,rd).getTime() - new Date(sy,sm-1,sd).getTime()) / 86400000)
      const weeks = Math.ceil(days / 7)
      return weeks >= GOAL_META[data.goalType!].minWeeks
    }
    if (step === 3) return data.trainingDays.length >= 3
    if (step === 4) return true  // time windows are optional — defaults are applied
    if (step === 5) return data.energyPreference !== null
    return true
  }

  function advance() {
    if (step < 6) setStep((s) => (s + 1) as StepIndex)
    else handleComplete()
  }

  function back() {
    if (step > 1) setStep((s) => (s - 1) as StepIndex)
  }

  async function handleComplete() {
    if (!user) return
    setSaving(true)
    setError(null)

    try {
      // Save goal
      const { data: goal, error: goalError } = await supabase
        .from('user_goals')
        .insert({
          user_id: user.id,
          goal_type: data.goalType,
          race_date: data.goalType === 'GENERAL_FITNESS' ? null : data.raceDate,
          training_days_per_week: data.trainingDays.length,
        })
        .select()
        .single()
      if (goalError) throw goalError

      // Save core preferences
      const prefs = [
        { preference_type: 'workout', preference_key: 'training_days',       preference_value: data.trainingDays },
        { preference_type: 'time',    preference_key: 'time_windows',         preference_value: data.timeWindows },
        { preference_type: 'time',    preference_key: 'energy_preference',    preference_value: data.energyPreference },
        { preference_type: 'workout', preference_key: 'long_session_day',     preference_value: 6 },
        { preference_type: 'time',    preference_key: 'weekday_duration_cap_minutes', preference_value: 90 },
        { preference_type: 'time',    preference_key: 'minimum_gap_before_minutes',  preference_value: 30 },
        { preference_type: 'time',    preference_key: 'minimum_gap_after_minutes',   preference_value: 45 },
        { preference_type: 'calendar','preference_key': 'auto_sync_enabled',  preference_value: false },
        { preference_type: 'plan',    preference_key: 'plan_start_date',      preference_value: data.startDate },
        { preference_type: 'plan',    preference_key: 'plan_duration_weeks',  preference_value: data.durationWeeks },
      ].map((p) => ({ ...p, user_id: user.id, source: 'explicit' as const }))

      const { error: prefError } = await supabase
        .from('user_preferences')
        .upsert(prefs, { onConflict: 'user_id,preference_key' })
      if (prefError) throw prefError

      // Mark onboarding complete
      await supabase.from('users').update({ onboarding_completed: true }).eq('id', user.id)

      // Go to dashboard — pass goalId so it triggers plan generation
      router.replace({ pathname: '/(tabs)', params: { goalId: goal.id } })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
      setSaving(false)
    }
  }

  function renderStep() {
    switch (step) {
      case 1: return (
        <GoalSelection
          selected={data.goalType}
          onChange={(g) => setData((d) => ({ ...d, goalType: g }))}
        />
      )
      case 2: return (
        <RaceDate
          goalType={data.goalType}
          raceDate={data.raceDate}
          startDate={data.startDate}
          durationWeeks={data.durationWeeks}
          onChange={(raceDate, startDate, durationWeeks) =>
            setData(d => ({ ...d, raceDate, startDate, durationWeeks }))
          }
        />
      )
      case 3: return (
        <TrainingDays
          selected={data.trainingDays}
          onChange={(days) => setData((d) => ({ ...d, trainingDays: days }))}
        />
      )
      case 4: return (
        <TimeWindows
          trainingDays={data.trainingDays}
          windows={data.timeWindows}
          onChange={(day, window) => setData((d) => ({ ...d, timeWindows: { ...d.timeWindows, [day]: window } }))}
        />
      )
      case 5: return (
        <EnergyPreference
          selected={data.energyPreference}
          onChange={(v) => setData((d) => ({ ...d, energyPreference: v }))}
        />
      )
      case 6: return (
        <CalendarConnect
          connected={data.calendarConnected}
          onConnected={() => setData((d) => ({ ...d, calendarConnected: true }))}
        />
      )
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} className="flex-1">
        {/* Header */}
        <View style={{ borderBottomWidth: 1, borderBottomColor: '#242427', paddingHorizontal: 20, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <SlottedMark size={20} variant="color" />
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, letterSpacing: -0.3, color: '#FAFAFA' }}>slotted</Text>
          </View>
          <StepIndicator steps={[...STEP_LABELS]} currentStep={step} />
        </View>

        <ScrollView
          className="flex-1"
          contentContainerStyle={{ padding: 20, paddingBottom: 40 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {renderStep()}
        </ScrollView>

        {/* Footer */}
        <View style={{ borderTopWidth: 1, borderTopColor: '#242427', paddingHorizontal: 20, paddingVertical: 14 }}>
          {error && (
            <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 12, color: '#ef4444', textAlign: 'center', marginBottom: 8 }}>
              {error}
            </Text>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Pressable onPress={back} disabled={step === 1} style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
              <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 14, color: step === 1 ? '#242427' : '#7A7A7E' }}>← Back</Text>
            </Pressable>
            <View style={{ flex: 1 }} />
            {step === 6 && (
              <Pressable onPress={advance} style={{ paddingHorizontal: 12, paddingVertical: 12 }}>
                <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 13, color: '#7A7A7E' }}>Skip</Text>
              </Pressable>
            )}
            <Button
              label={step === 6 ? 'Build my plan' : 'Continue'}
              onPress={advance}
              disabled={!canAdvance()}
              loading={saving}
              size="md"
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}
