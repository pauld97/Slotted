import { View, Text } from 'react-native'
import { cn } from '../../lib/utils'

interface BadgeProps {
  label: string
  variant?: 'default' | 'accent' | 'success' | 'warning' | 'danger'
  className?: string
}

export function Badge({ label, variant = 'default', className }: BadgeProps) {
  return (
    <View
      className={cn(
        'px-2 py-0.5 rounded border self-start',
        {
          'bg-[#222222] border-[#2a2a2a]': variant === 'default',
          'bg-blue-500/10 border-blue-500/20': variant === 'accent',
          'bg-green-500/10 border-green-500/20': variant === 'success',
          'bg-yellow-500/10 border-yellow-500/20': variant === 'warning',
          'bg-red-500/10 border-red-500/20': variant === 'danger',
        },
        className
      )}
    >
      <Text
        className={cn('text-xs font-medium', {
          'text-neutral-400': variant === 'default',
          'text-blue-400': variant === 'accent',
          'text-green-400': variant === 'success',
          'text-yellow-400': variant === 'warning',
          'text-red-400': variant === 'danger',
        })}
      >
        {label}
      </Text>
    </View>
  )
}
