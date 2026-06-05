import { useState } from 'react'
import { View, Text, Pressable, Modal, ScrollView } from 'react-native'
import Slider from '@react-native-community/slider'
import type { DayOfWeek, ExplicitPreferences, IntensityLevel, BlockedTime } from '../../../types'
import { DAY_NAMES, DAY_SHORT } from '../../../types'
import { generateId, cn } from '../../../lib/utils'

const DAYS_ORDER: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0]
const INTENSITY_OPTIONS: IntensityLevel[] = ['Easy', 'Hard', 'No preference']

interface Props {
  trainingDays: DayOfWeek[]
  preferences: ExplicitPreferences
  onChange: (prefs: ExplicitPreferences) => void
}

export function PreferencesSetup({ trainingDays, preferences, onChange }: Props) {
  const [showBlockModal, setShowBlockModal] = useState(false)
  const [newBlock, setNewBlock] = useState<{ dayOfWeek: DayOfWeek; startHour: number; endHour: number }>({
    dayOfWeek: 4, // Thursday
    startHour: 18,
    endHour: 21,
  })

  function update<K extends keyof ExplicitPreferences>(key: K, value: ExplicitPreferences[K]) {
    onChange({ ...preferences, [key]: value })
  }

  function addBlockedTime() {
    const block: BlockedTime = {
      id: generateId(),
      dayOfWeek: newBlock.dayOfWeek,
      startTime: `${String(newBlock.startHour).padStart(2, '0')}:00`,
      endTime: `${String(newBlock.endHour).padStart(2, '0')}:00`,
    }
    update('hardBlockedTimes', [...preferences.hardBlockedTimes, block])
    setShowBlockModal(false)
  }

  function removeBlockedTime(id: string) {
    update('hardBlockedTimes', preferences.hardBlockedTimes.filter((b) => b.id !== id))
  }

  function setIntensity(day: DayOfWeek, intensity: IntensityLevel) {
    update('intensityByDay', { ...preferences.intensityByDay, [day]: intensity })
  }

  return (
    <View className="gap-7">
      <View>
        <Text className="text-2xl font-semibold text-white mb-1">Set your preferences</Text>
        <Text className="text-sm text-neutral-400">
          These shape how workouts get scheduled. All can be changed anytime in Preferences.
        </Text>
      </View>

      {/* Long session day */}
      <View>
        <Text className="text-sm font-semibold text-white mb-3">Preferred long session day</Text>
        <View className="flex-row flex-wrap gap-2">
          {DAYS_ORDER.map((day) => (
            <Pressable
              key={day}
              onPress={() => update('longSessionDay', day)}
              className={cn(
                'px-3 py-1.5 rounded-lg border',
                preferences.longSessionDay === day
                  ? 'bg-blue-500/10 border-accent'
                  : 'bg-surface border-border'
              )}
            >
              <Text className={preferences.longSessionDay === day ? 'text-accent text-sm font-medium' : 'text-neutral-400 text-sm'}>
                {DAY_SHORT[day]}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* Weekday duration cap */}
      <View>
        <Text className="text-sm font-semibold text-white mb-1">Weekday session cap</Text>
        <Text className="text-xs text-neutral-600 mb-3">Maximum session length Monday–Friday</Text>
        <View className="flex-row items-center gap-3">
          <Slider
            style={{ flex: 1, height: 40 }}
            minimumValue={30}
            maximumValue={180}
            step={15}
            value={preferences.weekdayDurationCapMinutes}
            onValueChange={(v) => update('weekdayDurationCapMinutes', Math.round(v))}
            minimumTrackTintColor="#3b82f6"
            maximumTrackTintColor="#2a2a2a"
            thumbTintColor="#3b82f6"
          />
          <Text className="text-sm font-medium text-white w-16 text-right">
            {preferences.weekdayDurationCapMinutes} min
          </Text>
        </View>
      </View>

      {/* Intensity by training day */}
      {trainingDays.length > 0 && (
        <View>
          <Text className="text-sm font-semibold text-white mb-1">Session type by day</Text>
          <Text className="text-xs text-neutral-600 mb-3">
            Easy days get aerobic and recovery sessions. Hard days get threshold, intervals, or circuits.
          </Text>
          <View className="gap-2">
            {DAYS_ORDER.filter((d) => trainingDays.includes(d)).map((day) => {
              const current = preferences.intensityByDay[day] ?? 'No preference'
              return (
                <View key={day} className="flex-row items-center gap-2">
                  <Text className="text-xs text-neutral-400 w-12">{DAY_SHORT[day]}</Text>
                  <View className="flex-row gap-1.5">
                    {INTENSITY_OPTIONS.map((opt) => (
                      <Pressable
                        key={opt}
                        onPress={() => setIntensity(day, opt)}
                        className={cn(
                          'px-2.5 py-1 rounded border',
                          current === opt
                            ? opt === 'Hard'
                              ? 'bg-red-500/10 border-red-500/40'
                              : opt === 'Easy'
                              ? 'bg-green-500/10 border-green-500/40'
                              : 'bg-[#222222] border-border'
                            : 'bg-surface border-border'
                        )}
                      >
                        <Text
                          className={cn(
                            'text-xs font-medium',
                            current === opt
                              ? opt === 'Hard'
                                ? 'text-red-400'
                                : opt === 'Easy'
                                ? 'text-green-400'
                                : 'text-neutral-400'
                              : 'text-neutral-600'
                          )}
                        >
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
      )}

      {/* Hard blocked times */}
      <View>
        <Text className="text-sm font-semibold text-white mb-1">Hard blocked times</Text>
        <Text className="text-xs text-neutral-600 mb-3">
          Slotted will never schedule a workout that overlaps these windows
        </Text>

        {preferences.hardBlockedTimes.map((block) => (
          <View
            key={block.id}
            className="flex-row items-center justify-between bg-surface border border-border rounded-lg px-3 py-2.5 mb-2"
          >
            <Text className="text-sm text-neutral-400">
              {DAY_NAMES[block.dayOfWeek]} · {block.startTime} – {block.endTime}
            </Text>
            <Pressable onPress={() => removeBlockedTime(block.id)}>
              <Text className="text-neutral-600 ml-4">✕</Text>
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

      {/* Block time modal */}
      <Modal visible={showBlockModal} transparent animationType="slide" onRequestClose={() => setShowBlockModal(false)}>
        <View className="flex-1 justify-end bg-black/50">
          <View className="bg-surface border-t border-border rounded-t-2xl px-6 pt-4 pb-10">
            <Text className="text-white font-semibold text-base mb-4">Add blocked window</Text>

            <Text className="text-xs text-neutral-600 mb-2">Day</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-4">
              <View className="flex-row gap-2">
                {DAYS_ORDER.map((d) => (
                  <Pressable
                    key={d}
                    onPress={() => setNewBlock((b) => ({ ...b, dayOfWeek: d }))}
                    className={cn(
                      'px-3 py-1.5 rounded-lg border',
                      newBlock.dayOfWeek === d ? 'bg-blue-500/10 border-accent' : 'bg-[#222222] border-border'
                    )}
                  >
                    <Text className={newBlock.dayOfWeek === d ? 'text-accent text-sm' : 'text-neutral-400 text-sm'}>
                      {DAY_SHORT[d]}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>

            <Text className="text-xs text-neutral-600 mb-2">Start hour</Text>
            <View className="flex-row items-center gap-3 mb-4">
              <Slider
                style={{ flex: 1, height: 40 }}
                minimumValue={0}
                maximumValue={23}
                step={1}
                value={newBlock.startHour}
                onValueChange={(v) => setNewBlock((b) => ({ ...b, startHour: Math.round(v) }))}
                minimumTrackTintColor="#3b82f6"
                maximumTrackTintColor="#2a2a2a"
                thumbTintColor="#3b82f6"
              />
              <Text className="text-white text-sm w-12">{String(newBlock.startHour).padStart(2, '0')}:00</Text>
            </View>

            <Text className="text-xs text-neutral-600 mb-2">End hour</Text>
            <View className="flex-row items-center gap-3 mb-6">
              <Slider
                style={{ flex: 1, height: 40 }}
                minimumValue={1}
                maximumValue={24}
                step={1}
                value={newBlock.endHour}
                onValueChange={(v) => setNewBlock((b) => ({ ...b, endHour: Math.round(v) }))}
                minimumTrackTintColor="#3b82f6"
                maximumTrackTintColor="#2a2a2a"
                thumbTintColor="#3b82f6"
              />
              <Text className="text-white text-sm w-12">{String(newBlock.endHour % 24).padStart(2, '0')}:00</Text>
            </View>

            <View className="flex-row gap-3">
              <Pressable onPress={() => setShowBlockModal(false)} className="flex-1 h-12 bg-[#222222] border border-border rounded-xl items-center justify-center">
                <Text className="text-neutral-400 font-medium">Cancel</Text>
              </Pressable>
              <Pressable onPress={addBlockedTime} className="flex-1 h-12 bg-accent rounded-xl items-center justify-center">
                <Text className="text-white font-medium">Add</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  )
}
