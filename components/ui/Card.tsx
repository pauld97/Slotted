import { Pressable, View, Text, type PressableProps, type ViewProps } from 'react-native'
import { cn } from '../../lib/utils'

interface CardProps extends ViewProps {
  selected?: boolean
  interactive?: boolean
  onPress?: PressableProps['onPress']
  className?: string
}

export function Card({ selected, interactive, onPress, className, children, ...props }: CardProps) {
  const baseClass = cn(
    'bg-surface border rounded-xl p-4',
    selected ? 'border-accent bg-[rgba(59,130,246,0.05)]' : 'border-border',
    className
  )

  if (interactive || onPress) {
    return (
      <Pressable onPress={onPress} className={baseClass} {...(props as PressableProps)}>
        {children}
      </Pressable>
    )
  }

  return (
    <View className={baseClass} {...props}>
      {children}
    </View>
  )
}

export function CardTitle({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <Text className={cn('text-sm font-semibold text-white mb-1', className)}>
      {children}
    </Text>
  )
}

export function CardDescription({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <Text className={cn('text-sm text-neutral-400 leading-relaxed', className)}>
      {children}
    </Text>
  )
}
