import { useState } from 'react'
import { View, Text, Pressable, Modal, Platform } from 'react-native'
import DateTimePicker from '@react-native-community/datetimepicker'
import type { DayOfWeek, TimeWindow } from '../../../types'
import { DAY_NAMES } from '../../../types'
import { formatTimeDisplay, timeStringToDate, dateToTimeString } from '../../../lib/utils'

function addMinutes(timeStr: string, mins: number): string {
  const [h, m] = timeStr.split(':').map(Number)
  const total = h * 60 + m + mins
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function minutesBetween(start: string, end: string): number {
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  const diff = (eh * 60 + em) - (sh * 60 + sm)
  return diff > 0 ? diff : diff + 24 * 60  // handle midnight wrap
}

interface Props {
  trainingDays: DayOfWeek[]
  windows: Partial<Record<DayOfWeek, TimeWindow>>
  onChange: (day: DayOfWeek, window: TimeWindow) => void
}

export function TimeWindows({ trainingDays, windows, onChange }: Props) {
  const DAYS_ORDER: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0]
  const sortedDays = [...trainingDays].sort(
    (a, b) => DAYS_ORDER.indexOf(a) - DAYS_ORDER.indexOf(b)
  )
  const [showStartPicker, setShowStartPicker] = useState<DayOfWeek | null>(null)
  const [showEndPicker, setShowEndPicker] = useState<DayOfWeek | null>(null)

  function getWindow(day: DayOfWeek): TimeWindow {
    return windows[day] ?? { startTime: '07:00', durationMinutes: 60 }
  }

  function getEndTime(win: TimeWindow): string {
    return addMinutes(win.startTime, win.durationMinutes)
  }

  function handleStartChange(day: DayOfWeek, date?: Date) {
    if (Platform.OS === 'android') setShowStartPicker(null)
    if (!date) return
    const w = getWindow(day)
    const newStart = dateToTimeString(date)
    // Preserve the same duration, just shift the window
    onChange(day, { startTime: newStart, durationMinutes: w.durationMinutes })
  }

  function handleEndChange(day: DayOfWeek, date?: Date) {
    if (Platform.OS === 'android') setShowEndPicker(null)
    if (!date) return
    const w = getWindow(day)
    const newEnd = dateToTimeString(date)
    const newDuration = minutesBetween(w.startTime, newEnd)
    // Guard: minimum 15-min window
    onChange(day, { startTime: w.startTime, durationMinutes: Math.max(15, newDuration) })
  }

  return (
    <View>
      <View className="gap-3">
        {sortedDays.map((day) => {
          const w = getWindow(day)
          const endTime = getEndTime(w)

          return (
            <View key={day} className="bg-surface border border-border rounded-xl p-4">
              <Text className="text-sm font-semibold text-white mb-3">{DAY_NAMES[day]}</Text>
              <View className="flex-row gap-3">
                {/* Start time */}
                <View className="flex-1">
                  <Text className="text-xs text-neutral-600 mb-1.5">Start</Text>
                  <Pressable
                    onPress={() => setShowStartPicker(day)}
                    className="h-10 px-3 bg-[#222222] border border-border rounded-lg items-center justify-center"
                  >
                    <Text className="text-white text-sm font-medium">{formatTimeDisplay(w.startTime)}</Text>
                  </Pressable>
                </View>

                <View className="justify-end pb-2.5">
                  <Text className="text-neutral-600 text-sm">→</Text>
                </View>

                {/* End time */}
                <View className="flex-1">
                  <Text className="text-xs text-neutral-600 mb-1.5">End</Text>
                  <Pressable
                    onPress={() => setShowEndPicker(day)}
                    className="h-10 px-3 bg-[#222222] border border-border rounded-lg items-center justify-center"
                  >
                    <Text className="text-white text-sm font-medium">{formatTimeDisplay(endTime)}</Text>
                  </Pressable>
                </View>

                {/* Duration summary */}
                <View className="items-end justify-center">
                  <Text className="text-xs text-neutral-600">Duration</Text>
                  <Text className="text-xs text-neutral-400 font-medium">
                    {w.durationMinutes < 60
                      ? `${w.durationMinutes}min`
                      : w.durationMinutes % 60 === 0
                        ? `${w.durationMinutes / 60}h`
                        : `${Math.floor(w.durationMinutes / 60)}h ${w.durationMinutes % 60}m`}
                  </Text>
                </View>
              </View>

              {/* iOS start picker */}
              {Platform.OS === 'ios' && showStartPicker === day && (
                <Modal visible transparent animationType="slide" onRequestClose={() => setShowStartPicker(null)}>
                  <View className="flex-1 justify-end bg-black/50">
                    <View className="bg-surface border-t border-border rounded-t-2xl pb-8">
                      <View className="flex-row justify-between items-center px-4 pt-4 pb-2">
                        <Pressable onPress={() => setShowStartPicker(null)}>
                          <Text className="text-accent font-medium">Done</Text>
                        </Pressable>
                        <Text className="text-white font-semibold">Start — {DAY_NAMES[day]}</Text>
                        <View style={{ width: 50 }} />
                      </View>
                      <DateTimePicker
                        value={timeStringToDate(w.startTime)}
                        mode="time"
                        display="spinner"
                        onChange={(_, d) => handleStartChange(day, d)}
                        minuteInterval={5}
                        textColor="#ffffff"
                      />
                    </View>
                  </View>
                </Modal>
              )}
              {Platform.OS === 'android' && showStartPicker === day && (
                <DateTimePicker
                  value={timeStringToDate(w.startTime)}
                  mode="time"
                  is24Hour={false}
                  onChange={(_, d) => handleStartChange(day, d)}
                />
              )}

              {/* iOS end picker */}
              {Platform.OS === 'ios' && showEndPicker === day && (
                <Modal visible transparent animationType="slide" onRequestClose={() => setShowEndPicker(null)}>
                  <View className="flex-1 justify-end bg-black/50">
                    <View className="bg-surface border-t border-border rounded-t-2xl pb-8">
                      <View className="flex-row justify-between items-center px-4 pt-4 pb-2">
                        <Pressable onPress={() => setShowEndPicker(null)}>
                          <Text className="text-accent font-medium">Done</Text>
                        </Pressable>
                        <Text className="text-white font-semibold">End — {DAY_NAMES[day]}</Text>
                        <View style={{ width: 50 }} />
                      </View>
                      <DateTimePicker
                        value={timeStringToDate(endTime)}
                        mode="time"
                        display="spinner"
                        onChange={(_, d) => handleEndChange(day, d)}
                        minuteInterval={5}
                        textColor="#ffffff"
                      />
                    </View>
                  </View>
                </Modal>
              )}
              {Platform.OS === 'android' && showEndPicker === day && (
                <DateTimePicker
                  value={timeStringToDate(endTime)}
                  mode="time"
                  is24Hour={false}
                  onChange={(_, d) => handleEndChange(day, d)}
                />
              )}
            </View>
          )
        })}
      </View>

      <Text className="text-xs text-neutral-600 mt-4">
        These are targets — if a slot isn't available, Slotted finds the next best option.
      </Text>
    </View>
  )
}
