import { Tabs } from 'expo-router'
import Svg, { Path, Rect, Circle } from 'react-native-svg'

function TodayIcon({ color }: { color: string }) {
  return (
    <Svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="4" width="18" height="17" rx="3" stroke={color} strokeWidth="1.8" />
      <Path d="M3 9h18" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
      <Path d="M8 2v4M16 2v4" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
      <Circle cx="8" cy="14" r="1.2" fill={color} />
      <Circle cx="12" cy="14" r="1.2" fill={color} />
      <Circle cx="16" cy="14" r="1.2" fill={color} />
    </Svg>
  )
}

function CalendarIcon({ color }: { color: string }) {
  return (
    <Svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="4" width="18" height="17" rx="3" stroke={color} strokeWidth="1.8" />
      <Path d="M3 9h18" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
      <Path d="M8 2v4M16 2v4" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
      <Path d="M7 13h2M11 13h2M15 13h2M7 17h2M11 17h2" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    </Svg>
  )
}

function PlanIcon({ color }: { color: string }) {
  return (
    <Svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <Path d="M4 20V14M8 20V10M12 20V6M16 20V12M20 20V8" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </Svg>
  )
}

function YouIcon({ color }: { color: string }) {
  return (
    <Svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="8" r="4" stroke={color} strokeWidth="1.8" />
      <Path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </Svg>
  )
}

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: '#0F0F0F',
          borderTopColor: '#242427',
          borderTopWidth: 1,
          height: 82,
          paddingBottom: 22,
          paddingTop: 12,
        },
        tabBarActiveTintColor: '#FAFAFA',
        tabBarInactiveTintColor: '#7A7A7E',
        tabBarLabelStyle: {
          fontFamily: 'SpaceGrotesk-Medium',
          fontSize: 10,
          letterSpacing: 0,
          marginTop: 2,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Today',
          tabBarIcon: ({ color }) => <TodayIcon color={color} />,
        }}
      />
      <Tabs.Screen
        name="calendar"
        options={{
          title: 'Calendar',
          tabBarIcon: ({ color }) => <CalendarIcon color={color} />,
        }}
      />
      <Tabs.Screen
        name="plan"
        options={{
          title: 'Plan',
          tabBarIcon: ({ color }) => <PlanIcon color={color} />,
        }}
      />
      <Tabs.Screen
        name="preferences"
        options={{
          title: 'You',
          tabBarIcon: ({ color }) => <YouIcon color={color} />,
        }}
      />
    </Tabs>
  )
}
