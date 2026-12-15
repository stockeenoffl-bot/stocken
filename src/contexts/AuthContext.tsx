import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'

export interface Profile {
  id: string
  email: string
  full_name: string | null
  display_name: string | null
  avatar_url: string | null
  role: 'super_admin' | 'admin' | 'analyst' | 'editor' | 'user'
  status: 'active' | 'inactive' | 'suspended' | 'banned' | 'pending'
}

interface AuthContextType {
  session: Session | null
  user: User | null
  profile: Profile | null
  loading: boolean
  isAdmin: boolean
  isSuperAdmin: boolean
  isEditor: boolean
  isUser: boolean
  isApproved: boolean
  isPending: boolean
  isBlocked: boolean
  isRecovery: boolean
  hasAdminAccess: boolean
  hasEditorAccess: boolean
  canViewSubscriptions: boolean
  signOut: () => Promise<void>
  refreshProfile: () => Promise<Profile | null>
  clearRecovery: () => void
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  profile: null,
  loading: true,
  isAdmin: false,
  isSuperAdmin: false,
  isEditor: false,
  isUser: true,
  isApproved: false,
  isPending: false,
  isBlocked: false,
  isRecovery: false,
  hasAdminAccess: false,
  hasEditorAccess: false,
  canViewSubscriptions: false,
  signOut: async () => {},
  refreshProfile: async () => null,
  clearRecovery: () => {},
})

export function isKnownSuperAdminEmail(email?: string | null): boolean {
  const normalized = (email || '').toLowerCase().trim()
  if (!normalized) return false
  const envAdminEmails = ((import.meta.env.VITE_ADMIN_EMAILS as string) || '')
    .toLowerCase()
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)
  return normalized === 'stockenofficial@gmail.com' || envAdminEmails.includes(normalized)
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [isRecovery, setIsRecovery] = useState(false)

  // Guard against out-of-order async profile fetches
  const fetchSeqRef = useRef(0)

  const fetchProfile = useCallback(async (authUser: User): Promise<Profile | null> => {
    const seq = ++fetchSeqRef.current
    try {
      const userEmail = (authUser.email || '').toLowerCase().trim()
      const knownSuperAdmin = isKnownSuperAdminEmail(userEmail)

      const { data, error } = await supabase
        .from('profiles')
        .select('id, email, full_name, display_name, avatar_url, role, status')
        .eq('id', authUser.id)
        .maybeSingle()

      if (seq !== fetchSeqRef.current) return null

      if (!error && data) {
        let resolved = data as Profile

        // Guarantee known Super Admin email always has super_admin + active access
        if (knownSuperAdmin && (resolved.role !== 'super_admin' || resolved.status !== 'active')) {
          resolved = { ...resolved, role: 'super_admin', status: 'active' }
          // Best-effort sync to DB (requires super_admin enum value from migration)
          void supabase
            .from('profiles')
            .update({ role: 'super_admin', status: 'active' })
            .eq('id', authUser.id)
            .then(({ error: upErr }) => {
              if (upErr) {
                // Fallback if enum hasn't been migrated yet
                void supabase
                  .from('profiles')
                  .update({ role: 'admin', status: 'active' })
                  .eq('id', authUser.id)
              }
            })
        }

        setProfile(resolved)
        return resolved
      }

      // Self-healing when profile row is missing (e.g., legacy auth.users account)
      const metadataRole = (authUser.user_metadata?.role as string | undefined)?.toLowerCase()
      const assignedRole: Profile['role'] = knownSuperAdmin
        ? 'super_admin'
        : metadataRole === 'editor' || metadataRole === 'analyst'
        ? 'editor'
        : 'user'
      const assignedStatus: Profile['status'] = knownSuperAdmin ? 'active' : 'pending'
      const fullName =
        (authUser.user_metadata?.full_name as string | undefined)?.trim() ||
        authUser.email?.split('@')[0] ||
        (knownSuperAdmin ? 'Super Admin' : 'Trader')

      const { data: created } = await supabase
        .from('profiles')
        .upsert(
          {
            id: authUser.id,
            email: authUser.email || userEmail,
            full_name: fullName,
            display_name: fullName,
            role: assignedRole,
            status: assignedStatus,
          },
          { onConflict: 'id' }
        )
        .select('id, email, full_name, display_name, avatar_url, role, status')
        .maybeSingle()

      if (seq !== fetchSeqRef.current) return null

      const fallbackProfile: Profile = (created as Profile | null) || {
        id: authUser.id,
        email: authUser.email || userEmail,
        full_name: fullName,
        display_name: fullName,
        avatar_url: null,
        role: assignedRole,
        status: assignedStatus,
      }
      setProfile(fallbackProfile)
      return fallbackProfile
    } catch (err) {
      console.error('Unexpected error fetching profile:', err)
      if (seq !== fetchSeqRef.current) return null
      // Ensure known super admin is never locked out by transient fetch errors
      if (isKnownSuperAdminEmail(authUser.email)) {
        const emergencyAdmin: Profile = {
          id: authUser.id,
          email: authUser.email || '',
          full_name: (authUser.user_metadata?.full_name as string) || 'Super Admin',
          display_name: 'Super Admin',
          avatar_url: null,
          role: 'super_admin',
          status: 'active',
        }
        setProfile(emergencyAdmin)
        return emergencyAdmin
      }
      setProfile(null)
      return null
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    let mounted = true

    // Detect recovery hash or query params on initial page load
    const hash = window.location.hash || ''
    const search = window.location.search || ''
    if (hash.includes('type=recovery') || search.includes('type=recovery')) {
      setIsRecovery(true)
    }

    // Initial session bootstrap
    supabase.auth
      .getSession()
      .then(({ data: { session: initialSession } }) => {
        if (!mounted) return
        setSession(initialSession)
        setUser(initialSession?.user ?? null)
        if (initialSession?.user) {
          void fetchProfile(initialSession.user)
        } else {
          setProfile(null)
          setLoading(false)
        }
      })
      .catch(() => {
        if (mounted) setLoading(false)
      })

    // Subscribe to auth state transitions (never await Supabase calls synchronously inside callback)
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return

      if (event === 'PASSWORD_RECOVERY') {
        setIsRecovery(true)
      }

      setSession(nextSession)
      setUser(nextSession?.user ?? null)

      if (nextSession?.user) {
        // Keep loading=true until profile resolves on sign-in so RouteGuards never redirect early
        if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
          setLoading(true)
        }
        const authUser = nextSession.user
        setTimeout(() => {
          if (mounted) {
            void fetchProfile(authUser)
          }
        }, 0)
      } else {
        fetchSeqRef.current += 1
        setProfile(null)
        setIsRecovery(false)
        setLoading(false)
      }
    })

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [fetchProfile])

  const isSuperAdmin = Boolean(
    profile?.role === 'super_admin' || isKnownSuperAdminEmail(user?.email)
  )
  const isAdmin = Boolean(profile && ['admin', 'super_admin'].includes(profile.role)) || isSuperAdmin
  const isEditor = Boolean(profile && ['editor', 'analyst'].includes(profile.role))
  const isUser = Boolean(!isAdmin && !isEditor)

  const isApproved = Boolean(isSuperAdmin || profile?.status === 'active')
  const isPending = Boolean(!isSuperAdmin && profile?.status === 'pending')
  const isBlocked = Boolean(
    !isSuperAdmin && profile && ['suspended', 'banned', 'inactive'].includes(profile.status)
  )

  const hasAdminAccess = isApproved && (isAdmin || isSuperAdmin)
  const hasEditorAccess = isApproved && (hasAdminAccess || isEditor)
  const canViewSubscriptions = hasAdminAccess

  const refreshProfile = useCallback(async (): Promise<Profile | null> => {
    if (!user) return null
    return await fetchProfile(user)
  }, [user, fetchProfile])

  const signOut = useCallback(async () => {
    fetchSeqRef.current += 1
    setIsRecovery(false)
    await supabase.auth.signOut()
    setSession(null)
    setUser(null)
    setProfile(null)
    setLoading(false)
  }, [])

  const clearRecovery = useCallback(() => {
    setIsRecovery(false)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        loading,
        isAdmin,
        isSuperAdmin,
        isEditor,
        isUser,
        isApproved,
        isPending,
        isBlocked,
        isRecovery,
        hasAdminAccess,
        hasEditorAccess,
        canViewSubscriptions,
        signOut,
        refreshProfile,
        clearRecovery,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
