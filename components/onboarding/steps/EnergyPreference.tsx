import { View, Text, Pressable } from 'react-native'
import { cn } from '../../../lib/utils'

export type EnergyWindow = 'early_morning' | 'morning' | 'midday' | 'afternoon' | 'evening'

const OPTIONS: { value: EnergyWindow; label: string; time: string; icon: string }[] = [
  { value: 'early_morning', label: 'Early morning', time: '5 – 7 am', icon: '🌅' },
  { value: 'morning',       label: 'Morning',       time: '7 – 10 am', icon: '☀️' },
  { value: 'midday',        label: 'Midday',        time: '11 am – 1 pm', icon: '🌤' },
  { value: 'afternoon',     label: 'Afternoon',     time: '2 – 5 pm', icon: '🌇' },
  { value: 'evening',       label: 'Evening',       time: '5 – 8 pm', icon: '🌙' },
]

interface Props {
  selected: EnergyWindow | null
  onChange: (v: EnergyWindow) => void
}

export function EnergyPreference({ selected, onChange }: Props) {
  return (
    <View>
      <Text className="text-2xl font-semibold text-white mb-1">When do you feel best?</Text>
      <Text className="text-sm text-neutral-400 mb-6">
        Slotted reads your calendar for open windows automatically.
        This biases scheduling toward when you perform at your best.
      </Text>

      <View className="gap-3">
        {OPTIONS.map(({ value, label, time, icon }) => {
          const isSelected = selected === value
          return (
            <Pressable
              key={value}
              onPress={() => onChange(value)}
              className={cn(
                'flex-row items-center gap-4 p-4 rounded-xl border',
                isSelected ? 'bg-blue-500/10 border-accent' : 'bg-surface border-border'
              )}
            >
              <Text style={{ fontSize: 28 }}>{icon}</Text>
              <View className="flex-1">
                <Text className={cn('text-base font-semibold', isSelected ? 'text-accent' : 'text-white')}>
                  {label}
                </Text>
                <Text className="text-xs text-neutral-500 mt-0.5">{time}</Text>
              </View>
              <View className={cn(
                'w-5 h-5 rounded-full border-2',
                isSelected ? 'border-accent bg-accent' : 'border-neutral-700'
              )} />
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}
