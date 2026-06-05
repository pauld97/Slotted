import { View, Text, Pressable } from 'react-native'
import type { GoalType } from '../../../types'

const RACE_GOALS: {
  type: GoalType
  label: string
  sub: string
  icon: string
  color: string
  distances: string[]
  weeks: string
}[] = [
  {
    type: 'IRONMAN',
    label: 'IRONMAN',
    sub: '140.6',
    icon: '🔱',
    color: '#3B82F6',
    distances: ['2.4mi swim', '112mi bike', '26.2mi run'],
    weeks: '20–24 weeks',
  },
  {
    type: 'HALF_IRONMAN',
    label: 'Half IRONMAN',
    sub: '70.3',
    icon: '⚡',
    color: '#06b6d4',
    distances: ['1.2mi swim', '56mi bike', '13.1mi run'],
    weeks: '16–20 weeks',
  },
  {
    type: 'MARATHON',
    label: 'Marathon',
    sub: '26.2 mi',
    icon: '🏃',
    color: '#22c55e',
    distances: ['26.2 miles on foot', 'Endurance base', 'Speed work'],
    weeks: '16–18 weeks',
  },
  {
    type: 'HYROX',
    label: 'HYROX',
    sub: 'Fitness Race',
    icon: '💪',
    color: '#ef4444',
    distances: ['8km run + 8 stations', 'Functional fitness', 'Race simulation'],
    weeks: '12–16 weeks',
  },
]

interface Props {
  selected: GoalType | null
  onChange: (goal: GoalType) => void
}

export function GoalSelection({ selected, onChange }: Props) {
  return (
    <View>
      <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 24, color: '#FAFAFA', letterSpacing: -0.5, marginBottom: 4 }}>
        What are you training for?
      </Text>
      <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 13, color: '#7A7A7E', marginBottom: 20, lineHeight: 20 }}>
        Select your goal to build a personalized plan.
      </Text>

      {/* 2×2 race grid */}
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
        {RACE_GOALS.slice(0, 2).map(g => <RaceCard key={g.type} goal={g} selected={selected === g.type} onPress={() => onChange(g.type)} />)}
      </View>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
        {RACE_GOALS.slice(2, 4).map(g => <RaceCard key={g.type} goal={g} selected={selected === g.type} onPress={() => onChange(g.type)} />)}
      </View>

      {/* General Fitness — full width */}
      <GeneralFitnessCard selected={selected === 'GENERAL_FITNESS'} onPress={() => onChange('GENERAL_FITNESS')} />
    </View>
  )
}

function RaceCard({ goal, selected, onPress }: { goal: typeof RACE_GOALS[0]; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        flex: 1,
        backgroundColor: selected ? `${goal.color}14` : '#161618',
        borderWidth: 1.5,
        borderColor: selected ? goal.color : '#242427',
        borderRadius: 13,
        overflow: 'hidden',
      }}
    >
      {/* Color accent top */}
      <View style={{ height: 4, backgroundColor: selected ? goal.color : '#242427' }} />

      <View style={{ padding: 13 }}>
        {/* Icon + sub */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <Text style={{ fontSize: 26 }}>{goal.icon}</Text>
          <View style={{
            backgroundColor: selected ? `${goal.color}28` : '#1B1B1E',
            borderRadius: 6,
            paddingHorizontal: 6,
            paddingVertical: 2,
          }}>
            <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9, color: selected ? goal.color : '#7A7A7E', letterSpacing: 0.5 }}>
              {goal.sub.toUpperCase()}
            </Text>
          </View>
        </View>

        {/* Race name */}
        <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, color: selected ? goal.color : '#FAFAFA', marginBottom: 6, lineHeight: 18 }}>
          {goal.label}
        </Text>

        {/* Distances */}
        <View style={{ gap: 2 }}>
          {goal.distances.map((d, i) => (
            <Text key={i} style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 8.5, color: '#7A7A7E', letterSpacing: 0.2 }}>
              {d}
            </Text>
          ))}
        </View>

        {/* Duration */}
        <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: '#242427', paddingTop: 8 }}>
          <Text style={{ fontFamily: 'SplineSansMono-Medium', fontSize: 9, color: selected ? goal.color : '#7A7A7E', letterSpacing: 0.5 }}>
            {goal.weeks.toUpperCase()}
          </Text>
        </View>
      </View>
    </Pressable>
  )
}

function GeneralFitnessCard({ selected, onPress }: { selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        backgroundColor: selected ? 'rgba(116,116,128,0.12)' : '#161618',
        borderWidth: 1.5,
        borderColor: selected ? '#7A7A7E' : '#242427',
        borderRadius: 13,
        padding: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
      }}
    >
      <Text style={{ fontSize: 24 }}>🎯</Text>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 14, color: selected ? '#FAFAFA' : '#FAFAFA' }}>
          No race target
        </Text>
        <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 9.5, color: '#7A7A7E', letterSpacing: 0.3, marginTop: 2 }}>
          General fitness · Rolling blocks · No end date
        </Text>
      </View>
      <View style={{
        width: 18, height: 18, borderRadius: 9,
        borderWidth: 2,
        borderColor: selected ? '#7A7A7E' : '#242427',
        backgroundColor: selected ? '#7A7A7E' : 'transparent',
      }} />
    </Pressable>
  )
}
