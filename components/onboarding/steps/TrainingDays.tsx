import { View, Text, Pressable } from 'react-native'
import type { DayOfWeek } from '../../../types'
import { DAY_NAMES } from '../../../types'
import { cn } from '../../../lib/utils'

const DAYS_DISPLAY: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0] // Mon–Sun

interface Props {
  selected: DayOfWeek[]
  onChange: (days: DayOfWeek[]) => void
}

export function TrainingDays({ selected, onChange }: Props) {
  const MIN_DAYS = 3

  function toggle(day: DayOfWeek) {
    if (selected.includes(day)) {
      if (selected.length <= MIN_DAYS) return
      onChange(selected.filter((d) => d !== day))
    } else {
      onChange([...selected, day].sort((a, b) => a - b))
    }
  }

  return (
    <View>
      <Text className="text-2xl font-semibold text-white mb-1">Which days can you train?</Text>
      <Text className="text-sm text-neutral-400 mb-6">
        Select all days you're generally available. Minimum 3 required. You can always move individual sessions later.
      </Text>

      <View className="flex-row flex-wrap gap-2 mb-4">
        {DAYS_DISPLAY.map((day) => {
          const isSelected = selected.includes(day)

          return (
            <Pressable
              key={day}
              onPress={() => toggle(day)}
              className={cn(
                'flex-col items-center justify-center rounded-xl border py-4 px-1',
                isSelected
                  ? 'bg-blue-500/10 border-accent'
                  : 'bg-surface border-border'
              )}
              style={{ width: '13%' }}
            >
              <Text
                className={cn(
                  'text-base font-semibold',
                  isSelected ? 'text-accent' : 'text-neutral-400'
                )}
              >
                {DAY_NAMES[day].slice(0, 1)}
              </Text>
              <Text
                className={cn(
                  'text-xs mt-1',
                  isSelected ? 'text-accent' : 'text-neutral-600'
                )}
              >
                {DAY_NAMES[day].slice(0, 3)}
              </Text>
            </Pressable>
          )
        })}
      </View>

      <View className="flex-row items-center justify-between">
        <Text className="text-sm text-neutral-400">
          <Text className="text-white font-medium">{selected.length}</Text> days selected
        </Text>
        {selected.length < MIN_DAYS && (
          <Text className="text-xs text-red-400">Select at least {MIN_DAYS} days</Text>
        )}
      </View>

      {selected.length > 0 && (
        <Text className="text-xs text-neutral-600 mt-2">
          {selected
            .slice()
            .sort((a, b) => {
              const order: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0]
              return order.indexOf(a) - order.indexOf(b)
            })
            .map((d) => DAY_NAMES[d])
            .join(', ')}
        </Text>
      )}
    </View>
  )
}
