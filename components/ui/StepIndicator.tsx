import { View, Text } from 'react-native'
import { cn } from '../../lib/utils'

interface StepIndicatorProps {
  steps: string[]
  currentStep: number
}

export function StepIndicator({ steps, currentStep }: StepIndicatorProps) {
  return (
    <View className="flex-row items-center gap-1.5">
      {steps.map((label, i) => {
        const stepNum = i + 1
        const isComplete = stepNum < currentStep
        const isActive = stepNum === currentStep

        return (
          <View key={label} className="flex-row items-center gap-1.5">
            <View
              className={cn(
                'w-6 h-6 rounded-full items-center justify-center',
                isComplete && 'bg-accent',
                isActive && 'bg-blue-500/20 border border-accent',
                !isComplete && !isActive && 'bg-[#222222] border border-[#2a2a2a]'
              )}
            >
              {isComplete ? (
                <Text className="text-white text-xs font-bold">✓</Text>
              ) : (
                <Text
                  className={cn(
                    'text-xs font-medium',
                    isActive ? 'text-accent' : 'text-neutral-600'
                  )}
                >
                  {stepNum}
                </Text>
              )}
            </View>
            {i < steps.length - 1 && (
              <View className={cn('w-4 h-px', isComplete ? 'bg-accent' : 'bg-[#2a2a2a]')} />
            )}
          </View>
        )
      })}
    </View>
  )
}
