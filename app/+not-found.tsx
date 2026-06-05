import { View, Text } from 'react-native'
import { Link } from 'expo-router'

export default function NotFoundScreen() {
  return (
    <View className="flex-1 bg-background items-center justify-center p-6">
      <Text className="text-2xl font-semibold text-white mb-2">Screen not found</Text>
      <Link href="/" className="text-accent text-sm mt-4">Go home</Link>
    </View>
  )
}
