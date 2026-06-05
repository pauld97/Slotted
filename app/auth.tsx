import { useEffect } from 'react'
import { View, Text, Pressable, SafeAreaView, ActivityIndicator } from 'react-native'
import { router } from 'expo-router'
import { useAuth } from '../context/AuthContext'
import { SlottedMark } from '../components/ui/SlottedMark'
import Svg, { Path } from 'react-native-svg'

function GoogleIcon() {
  return (
    <Svg width="18" height="18" viewBox="0 0 18 18">
      <Path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4" />
      <Path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332C2.438 15.983 5.482 18 9 18z" fill="#34A853" />
      <Path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05" />
      <Path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0 5.482 0 2.438 2.017.957 4.958L3.964 6.29C4.672 4.163 6.656 3.58 9 3.58z" fill="#EA4335" />
    </Svg>
  )
}

export default function AuthScreen() {
  const { user, loading, signInWithGoogle } = useAuth()

  useEffect(() => {
    if (!loading && user) router.replace('/(tabs)')
  }, [user, loading])

  if (loading) {
    return (
      <View className="flex-1 bg-background items-center justify-center">
        <ActivityIndicator color="#3B82F6" />
      </View>
    )
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 justify-between px-6" style={{ paddingTop: 72, paddingBottom: 40 }}>

        {/* Brand lockup */}
        <View className="items-center gap-5">
          <SlottedMark size={72} variant="color" />
          <View className="items-center gap-2">
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 36, letterSpacing: -1.2, color: '#FAFAFA' }}>
              slotted
            </Text>
            <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 11, letterSpacing: 2, color: '#7A7A7E', textTransform: 'uppercase' }}>
              Train smarter. Race ready.
            </Text>
          </View>
        </View>

        {/* Value props */}
        <View className="gap-4">
          {[
            { headline: 'Periodized plans', body: 'Built around your race goal and timeline.' },
            { headline: 'Calendar-aware', body: 'Workouts slot into your real schedule — no conflicts.' },
            { headline: 'Always adapts', body: 'Reschedules automatically when life gets in the way.' },
          ].map(({ headline, body }) => (
            <View key={headline} className="flex-row items-start gap-4">
              <View className="w-1 h-10 rounded-full bg-accent mt-0.5" />
              <View className="flex-1">
                <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 15, color: '#FAFAFA', marginBottom: 2 }}>
                  {headline}
                </Text>
                <Text style={{ fontFamily: 'SpaceGrotesk-Regular', fontSize: 13, color: '#7A7A7E', lineHeight: 18 }}>
                  {body}
                </Text>
              </View>
            </View>
          ))}
        </View>

        {/* CTA */}
        <View className="gap-3">
          <Pressable
            onPress={signInWithGoogle}
            className="bg-surface border border-border rounded-2xl flex-row items-center justify-center gap-3"
            style={{ height: 56 }}
          >
            <GoogleIcon />
            <Text style={{ fontFamily: 'SpaceGrotesk-SemiBold', fontSize: 15, color: '#FAFAFA' }}>
              Continue with Google
            </Text>
          </Pressable>
          <Text style={{ fontFamily: 'SplineSansMono-Regular', fontSize: 10, color: '#7A7A7E', textAlign: 'center', letterSpacing: 0.3, lineHeight: 16 }}>
            Signing in grants Slotted read/write access{'\n'}to your Google Calendar.
          </Text>
        </View>

      </View>
    </SafeAreaView>
  )
}
