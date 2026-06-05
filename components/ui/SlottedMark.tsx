import Svg, { Rect } from 'react-native-svg'

interface Props {
  size?: number
  variant?: 'color' | 'white' | 'black'
}

export function SlottedMark({ size = 36, variant = 'color' }: Props) {
  const bar    = variant === 'black' ? '#0f0f0f' : '#fafafa'
  const accent = variant === 'black' ? '#0f0f0f' : variant === 'white' ? '#fafafa' : '#3b82f6'
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" fill="none">
      <Rect x="16" y="17" width="68" height="13" rx="6.5" fill={bar} />
      <Rect x="31" y="36" width="13" height="47" rx="5"   fill={bar} />
      <Rect x="56" y="36" width="13" height="47" rx="5"   fill={accent} />
    </Svg>
  )
}
