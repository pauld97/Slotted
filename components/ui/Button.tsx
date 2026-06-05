import { Pressable, Text, ActivityIndicator, type PressableProps } from 'react-native'
import { cn } from '../../lib/utils'

interface ButtonProps extends PressableProps {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  label: string
  className?: string
  labelClassName?: string
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  disabled,
  label,
  className,
  labelClassName,
  ...props
}: ButtonProps) {
  const isDisabled = disabled || loading

  return (
    <Pressable
      disabled={isDisabled}
      className={cn(
        'flex-row items-center justify-center rounded-lg',
        {
          'bg-accent': variant === 'primary',
          'bg-surface border border-border': variant === 'secondary',
          'bg-transparent': variant === 'ghost',
          'bg-red-600': variant === 'danger',
        },
        {
          'h-9 px-3': size === 'sm',
          'h-11 px-4': size === 'md',
          'h-14 px-6': size === 'lg',
        },
        isDisabled && 'opacity-40',
        className
      )}
      {...props}
    >
      {loading ? (
        <ActivityIndicator size="small" color="#ffffff" />
      ) : (
        <Text
          className={cn(
            'font-medium text-center',
            {
              'text-white': variant === 'primary' || variant === 'danger',
              'text-white text-sm': variant === 'secondary',
              'text-neutral-400': variant === 'ghost',
            },
            {
              'text-sm': size === 'sm' || size === 'md',
              'text-base': size === 'lg',
            },
            labelClassName
          )}
        >
          {label}
        </Text>
      )}
    </Pressable>
  )
}
