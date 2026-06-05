import { useState } from 'react'
import { View, Text, ActivityIndicator } from 'react-native'
import { Button } from '../../ui/Button'
import { useAuth } from '../../../context/AuthContext'

interface Props {
  connected: boolean
  onConnected: () => void
}

export function CalendarConnect({ connected, onConnected }: Props) {
  const { session, signInWithGoogle } = useAuth()
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isConnected = connected || Boolean(session?.provider_token)

  async function handleConnect() {
    setConnecting(true)
    setError(null)
    try {
      await signInWithGoogle()
      onConnected()
    } catch {
      setError('Could not connect to Google Calendar. Please try again.')
    } finally {
      setConnecting(false)
    }
  }

  return (
    <View>
      <Text className="text-2xl font-semibold text-white mb-1">Connect Google Calendar</Text>
      <Text className="text-sm text-neutral-400 mb-6">
        Slotted reads your existing events to find training windows and writes workouts
        directly to your calendar.
      </Text>

      <View className="bg-surface border border-border rounded-xl p-5 mb-4">
        {isConnected ? (
          <View className="flex-row items-start gap-3">
            <View className="w-8 h-8 rounded-full bg-green-500/20 items-center justify-center mt-0.5">
              <Text className="text-green-400 text-base">✓</Text>
            </View>
            <View className="flex-1">
              <Text className="text-base font-medium text-white">Google Calendar connected</Text>
              <Text className="text-sm text-neutral-400 mt-1">
                {session?.user?.email ?? 'Your account'} — Slotted can now read and create events.
              </Text>
            </View>
          </View>
        ) : (
          <View className="gap-4">
            <View className="flex-row items-start gap-3">
              <View className="w-8 h-8 rounded-full bg-[#222222] items-center justify-center mt-0.5">
                <Text className="text-neutral-400">📅</Text>
              </View>
              <View className="flex-1">
                <Text className="text-base font-medium text-white">Not connected</Text>
                <Text className="text-sm text-neutral-400 mt-1">
                  Tap below to authorize via Google. You'll see Google's permission screen and
                  return here automatically.
                </Text>
              </View>
            </View>

            <Button
              label="Connect with Google"
              size="lg"
              onPress={handleConnect}
              loading={connecting}
            />

            {error && (
              <Text className="text-sm text-red-400 text-center">{error}</Text>
            )}
          </View>
        )}
      </View>

      <Text className="text-xs font-medium text-neutral-600 uppercase tracking-wider mb-2">
        Permissions requested
      </Text>
      <View className="gap-1.5">
        {[
          { label: 'Read and write calendar events', note: 'To find free slots and add workout events' },
        ].map(({ label, note }) => (
          <View key={label} className="flex-row items-start gap-2">
            <Text className="text-neutral-600 text-xs mt-0.5">✓</Text>
            <View>
              <Text className="text-xs text-neutral-400">{label}</Text>
              <Text className="text-xs text-neutral-600">{note}</Text>
            </View>
          </View>
        ))}
      </View>
      <Text className="text-xs text-neutral-600 mt-2">
        Slotted never reads event titles or descriptions — only timestamps and duration.
      </Text>
    </View>
  )
}
