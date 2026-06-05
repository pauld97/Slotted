import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import * as WebBrowser from 'expo-web-browser'
import { makeRedirectUri } from 'expo-auth-session'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

// Required for iOS — completes the auth session when the browser redirects back
WebBrowser.maybeCompleteAuthSession()

interface AuthContextValue {
  session: Session | null
  user: User | null
  loading: boolean
  signInWithGoogle: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      setLoading(false)
      if (session) syncProviderTokens(session)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
      if (session) syncProviderTokens(session)
    })

    return () => subscription.unsubscribe()
  }, [])

  async function syncProviderTokens(session: Session) {
    // Store Google Calendar tokens server-side for calendar API calls
    if (session.provider_token || session.provider_refresh_token) {
      await supabase.from('users').upsert(
        {
          id: session.user.id,
          email: session.user.email ?? '',
          google_calendar_token: session.provider_token ?? null,
          google_calendar_refresh_token: session.provider_refresh_token ?? null,
          google_calendar_token_expiry: session.expires_at
            ? new Date(session.expires_at * 1000).toISOString()
            : null,
        },
        { onConflict: 'id' }
      )
    }
  }

  async function signInWithGoogle() {
    // Build the redirect URI — returns the correct scheme for dev (Expo Go) or production
    const redirectTo = makeRedirectUri({ scheme: 'slotted', path: 'auth/callback' })

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        skipBrowserRedirect: true, // We open the URL manually below
        scopes: 'https://www.googleapis.com/auth/calendar.events',
        queryParams: {
          access_type: 'offline',
          prompt: 'consent',
        },
      },
    })

    if (error || !data?.url) {
      console.error('OAuth error:', error)
      return
    }

    // Open Google OAuth in the system browser
    const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo)

    if (result.type === 'success') {
      // The Supabase callback URL fragment contains BOTH the Supabase session
      // tokens AND the Google provider tokens — parse all of them
      const fragment = result.url.includes('#')
        ? result.url.split('#')[1]
        : result.url.split('?')[1] ?? ''
      const params = new URLSearchParams(fragment)

      const accessToken         = params.get('access_token')
      const refreshToken        = params.get('refresh_token')
      const providerToken       = params.get('provider_token')
      const providerRefreshToken = params.get('provider_refresh_token')

      if (accessToken) {
        const { data: sessionData } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken ?? '',
        })

        // Store Google tokens directly — supabase.auth.setSession does not
        // propagate provider_token / provider_refresh_token into the session
        if (sessionData.session && (providerToken || providerRefreshToken)) {
          await supabase.from('users').upsert({
            id: sessionData.session.user.id,
            email: sessionData.session.user.email ?? '',
            google_calendar_token: providerToken ?? null,
            google_calendar_refresh_token: providerRefreshToken ?? null,
          }, { onConflict: 'id' })

          console.log('[auth] Google tokens stored. refresh_token present:', Boolean(providerRefreshToken))
        } else {
          console.warn('[auth] No provider tokens in callback URL — user may need to re-authorise')
        }
      }
    }
  }

  async function signOut() {
    await supabase.auth.signOut()
    setSession(null)
  }

  return (
    <AuthContext.Provider
      value={{ session, user: session?.user ?? null, loading, signInWithGoogle, signOut }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
