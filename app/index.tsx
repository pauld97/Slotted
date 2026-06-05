import { useEffect } from 'react'
import { View, ActivityIndicator } from 'react-native'
import { router } from 'expo-router'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'

export default function Index() {
  const { user, loading } = useAuth()

  useEffect(() => {
    if (loading) return

    if (!user) {
      router.replace('/auth')
      return
    }

    // Check if onboarding is complete
    supabase
      .from('users')
      .select('onboarding_completed')
      .eq('id', user.id)
      .single()
      .then(({ data }) => {
        if (data?.onboarding_completed) {
          router.replace('/(tabs)')
        } else {
          router.replace('/onboarding')
        }
      })
  }, [user, loading])

  return (
    <View className="flex-1 bg-background items-center justify-center">
      <ActivityIndicator color="#3b82f6" />
    </View>
  )
}
