import { useEffect } from 'react'
import { View, ActivityIndicator } from 'react-native'
import { router } from 'expo-router'
import { useAuth } from '../context/AuthContext'
import { OnboardingFlow } from '../components/onboarding/OnboardingFlow'

export default function OnboardingScreen() {
  const { user, loading } = useAuth()

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/auth')
    }
  }, [user, loading])

  if (loading || !user) {
    return (
      <View className="flex-1 bg-background items-center justify-center">
        <ActivityIndicator color="#3b82f6" />
      </View>
    )
  }

  return <OnboardingFlow />
}
