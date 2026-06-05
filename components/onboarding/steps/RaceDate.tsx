import { useState, useMemo } from 'react'
import { View, Text, Pressable, Modal, Platform, ScrollView } from 'react-native'
import DateTimePicker from '@react-native-community/datetimepicker'
import { format, parseISO, addDays, nextMonday, nextSunday } from 'date-fns'
import type { GoalType } from '../../../types'
import { GOAL_META } from '../../../types'
import { cn } from '../../../lib/utils'

interface Props {
  goalType: GoalType | null
  raceDate: string | null
  startDate: string
  durationWeeks: number
  onChange: (raceDate: string | null, startDate: string, durationWeeks: number) => void
}

const DURATION_OPTIONS = [4, 8, 12, 16, 20, 24]

function nextWeekdayDate(dayOfWeek: number): Date {
  // Returns the next occurrence of the given dayOfWeek (0=Sun, 1=Mon…)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const diff = (dayOfWeek - today.getDay() + 7) % 7 || 7
  const d = new Date(today); d.setDate(today.getDate() + diff)
  return d
}

function buildStartSuggestions() {
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const tomorrow = addDays(today, 1)
  const thisMonday = nextWeekdayDate(1)
  const nextMon = addDays(thisMonday, 7)
  const twoWeeks = addDays(today, 14)
  return [
    { label: 'Tomorrow',      date: format(tomorrow,   'yyyy-MM-dd') },
    { label: 'This Monday',   date: format(thisMonday, 'yyyy-MM-dd') },
    { label: 'Next Monday',   date: format(nextMon,    'yyyy-MM-dd') },
    { label: 'In 2 weeks',    date: format(twoWeeks,   'yyyy-MM-dd') },
  ]
}

export function RaceDate({ goalType, raceDate, startDate, durationWeeks, onChange }: Props) {
  const [showRacePicker, setShowRacePicker] = useState(false)
  const [showStartPicker, setShowStartPicker] = useState(false)

  const isGeneralFitness = goalType === 'GENERAL_FITNESS'
  const goalLabel = goalType ? GOAL_META[goalType].label : 'your goal'
  const minWeeks = goalType ? GOAL_META[goalType].minWeeks : 4
  const maxWeeks = goalType ? GOAL_META[goalType].maxWeeks : 52

  const startSuggestions = useMemo(() => buildStartSuggestions(), [])

  const computedWeeks = useMemo(() => {
    if (!raceDate || !startDate) return null
    const [sy,sm,sd] = startDate.split('-').map(Number)
    const [ry,rm,rd] = raceDate.split('-').map(Number)
    const days = Math.ceil((new Date(ry,rm-1,rd).getTime() - new Date(sy,sm-1,sd).getTime()) / 86400000)
    return Math.ceil(days / 7)
  }, [raceDate, startDate])

  const isTooSoon = computedWeeks !== null && computedWeeks < minWeeks
  const startDateObj = parseISO(startDate)
  const raceDateObj = raceDate ? parseISO(raceDate) : new Date(startDateObj.getTime() + minWeeks * 7 * 86400000)

  function handleRaceChange(_: unknown, date?: Date) {
    if (Platform.OS === 'android') setShowRacePicker(false)
    if (date) onChange(format(date, 'yyyy-MM-dd'), startDate, durationWeeks)
  }

  function handleStartChange(_: unknown, date?: Date) {
    if (Platform.OS === 'android') setShowStartPicker(false)
    if (date) onChange(raceDate, format(date, 'yyyy-MM-dd'), durationWeeks)
  }

  // Goal-specific timeline hint shown below the start date
  const timelineHint = (() => {
    if (!goalType || isGeneralFitness) return null
    const meta = GOAL_META[goalType]
    return `${meta.label} typically needs ${meta.minWeeks}–${Math.min(meta.maxWeeks, 30)} weeks.`
  })()

  return (
    <View className="gap-6">
      {/* ── Start date ───────────────────────────────────────── */}
      <View>
        <Text className="text-2xl font-semibold text-white mb-1">When do you start?</Text>
        {timelineHint && (
          <Text className="text-sm text-neutral-400 mb-4">{timelineHint}</Text>
        )}

        {/* Quick-pick chips */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-3">
          <View className="flex-row gap-2">
            {startSuggestions.map(({ label, date }) => (
              <Pressable
                key={label}
                onPress={() => onChange(raceDate, date, durationWeeks)}
                className={cn(
                  'px-3 py-2 rounded-xl border',
                  startDate === date ? 'bg-blue-500/10 border-accent' : 'bg-surface border-border'
                )}
              >
                <Text className={cn('text-sm font-medium', startDate === date ? 'text-accent' : 'text-neutral-400')}>
                  {label}
                </Text>
                <Text className="text-xs text-neutral-600 mt-0.5">
                  {format(parseISO(date), 'MMM d')}
                </Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>

        {/* Custom date picker */}
        <Pressable
          onPress={() => setShowStartPicker(true)}
          className="h-12 px-4 bg-surface border border-border rounded-xl flex-row items-center justify-between"
        >
          <Text className="text-sm text-white">{format(startDateObj, 'EEEE, MMMM d, yyyy')}</Text>
          <Text className="text-xs text-neutral-500">Custom date</Text>
        </Pressable>

        {Platform.OS === 'ios' && showStartPicker && (
          <Modal visible transparent animationType="slide" onRequestClose={() => setShowStartPicker(false)}>
            <View className="flex-1 justify-end bg-black/50">
              <View className="bg-surface border-t border-border rounded-t-2xl pb-8">
                <View className="flex-row justify-between items-center px-4 pt-4 pb-2">
                  <Pressable onPress={() => setShowStartPicker(false)}><Text className="text-accent font-medium">Cancel</Text></Pressable>
                  <Text className="text-white font-semibold">Training Start</Text>
                  <Pressable onPress={() => setShowStartPicker(false)}><Text className="text-accent font-medium">Done</Text></Pressable>
                </View>
                <DateTimePicker value={startDateObj} mode="date" display="spinner" minimumDate={new Date()} onChange={handleStartChange} textColor="#ffffff" />
              </View>
            </View>
          </Modal>
        )}
        {Platform.OS === 'android' && showStartPicker && (
          <DateTimePicker value={startDateObj} mode="date" minimumDate={new Date()} onChange={handleStartChange} />
        )}
      </View>

      {/* ── Race date / duration ─────────────────────────────── */}
      {isGeneralFitness ? (
        <View>
          <Text className="text-sm font-semibold text-white mb-1">Training duration</Text>
          <Text className="text-xs text-neutral-500 mb-3">How many weeks would you like to plan?</Text>
          <View className="flex-row flex-wrap gap-2">
            {DURATION_OPTIONS.map(w => (
              <Pressable
                key={w}
                onPress={() => onChange(null, startDate, w)}
                className={cn('px-4 py-2 rounded-xl border', durationWeeks === w ? 'bg-blue-500/10 border-accent' : 'bg-surface border-border')}
              >
                <Text className={durationWeeks === w ? 'text-accent font-semibold' : 'text-neutral-400'}>{w} wks</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : (
        <View>
          <Text className="text-sm font-semibold text-white mb-1">Race date</Text>
          <Text className="text-xs text-neutral-500 mb-3">
            {goalLabel} needs at least {minWeeks} weeks of build time.
          </Text>
          <Pressable
            onPress={() => setShowRacePicker(true)}
            className="h-14 px-4 bg-surface border border-border rounded-xl flex-row items-center justify-between mb-3"
          >
            <Text className="text-base text-white">
              {raceDate ? format(raceDateObj, 'EEEE, MMMM d, yyyy') : 'Select race date'}
            </Text>
            <Text className="text-neutral-400 text-sm">Tap to change</Text>
          </Pressable>
          {Platform.OS === 'ios' && showRacePicker && (
            <Modal visible transparent animationType="slide" onRequestClose={() => setShowRacePicker(false)}>
              <View className="flex-1 justify-end bg-black/50">
                <View className="bg-surface border-t border-border rounded-t-2xl pb-8">
                  <View className="flex-row justify-between items-center px-4 pt-4 pb-2">
                    <Pressable onPress={() => setShowRacePicker(false)}><Text className="text-accent font-medium">Cancel</Text></Pressable>
                    <Text className="text-white font-semibold">Race Date</Text>
                    <Pressable onPress={() => setShowRacePicker(false)}><Text className="text-accent font-medium">Done</Text></Pressable>
                  </View>
                  <DateTimePicker value={raceDateObj} mode="date" display="spinner" minimumDate={addDays(startDateObj, minWeeks * 7)} onChange={handleRaceChange} textColor="#ffffff" />
                </View>
              </View>
            </Modal>
          )}
          {Platform.OS === 'android' && showRacePicker && (
            <DateTimePicker value={raceDateObj} mode="date" minimumDate={addDays(startDateObj, minWeeks * 7)} onChange={handleRaceChange} />
          )}
          {computedWeeks !== null && (
            <View className={cn('rounded-xl border p-4', isTooSoon ? 'border-red-500/40 bg-red-500/5' : 'border-accent/30 bg-blue-500/5')}>
              {isTooSoon ? (
                <>
                  <Text className="text-sm font-medium text-red-400">{computedWeeks} week{computedWeeks !== 1 ? 's' : ''} — not enough time</Text>
                  <Text className="text-xs text-neutral-400 mt-1">{goalLabel} needs at least {minWeeks} weeks. Pick a later race date or earlier start.</Text>
                </>
              ) : (
                <>
                  <Text className="text-2xl font-semibold text-accent">{computedWeeks} weeks</Text>
                  <Text className="text-sm text-neutral-400 mt-0.5">of training · ending on race day</Text>
                </>
              )}
            </View>
          )}
        </View>
      )}
    </View>
  )
}
