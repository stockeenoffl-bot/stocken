import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'

export interface Profile {
  id: string
  email: string
  full_name: string | null
  display_name: string | null
  avatar_url: string | null
  phone?: string | null
  role: 'super_admin' | 'admin' | 'analyst' | 'editor' | 'user'
  status: 'active' | 'inactive' | 'suspended' | 'banned' | 'pending'
}

interface AuthContextType {
  session: Session | null
  user: User | null
  profile: Profile | null
  loading: boolean
  initialLoading: boolean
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
  initialLoading: true,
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
  const [initialLoading, setInitialLoading] = useState(true)
  const [isRecovery, setIsRecovery] = useState(false)

  const fetchSeqRef = useRef(0)
  const currentUserIdRef = useRef<string | null>(null)

  const fetchProfile = useCallback(async (authUser: User): Promise<Profile | null> => {
    const seq = ++fetchSeqRef.current
    try {
      const userEmail = (authUser.email || '').toLowerCase().trim()
      const knownSuperAdmin = isKnownSuperAdminEmail(userEmail)

      const { data, error } = await supabase
        .from('profiles')
        .select('id, email, full_name, display_name, avatar_url, phone, role, status')
        .eq('id', authUser.id)
        .maybeSingle()

      if (seq !== fetchSeqRef.current) return null

      if (!error && data) {
        let resolved = data as Profile

        // Synchronously ensure DB row for known Super Admin has admin/super_admin + active
        // BEFORE loading=false so Postgres RLS public.is_admin() succeeds on very first query!
        if (
          knownSuperAdmin &&
          (!['super_admin', 'admin'].includes(resolved.role) || resolved.status !== 'active')
        ) {
          const { error: superErr } = await supabase
            .from('profiles')
            .update({ role: 'super_admin', status: 'active' })
            .eq('id', authUser.id)

          if (superErr) {
            // Fallback to 'admin' if DB still uses old 2-value user_role enum
            await supabase
              .from('profiles')
              .update({ role: 'admin', status: 'active' })
              .eq('id', authUser.id)
          }
          resolved = { ...resolved, role: 'super_admin', status: 'active' }
        } else if (knownSuperAdmin) {
          resolved = { ...resolved, role: 'super_admin', status: 'active' }
        }

        if (seq !== fetchSeqRef.current) return null
        setProfile(resolved)
        return resolved
      }

      // Self-healing when profile row is missing
      const fullName =
        (authUser.user_metadata?.full_name as string | undefined)?.trim() ||
        authUser.email?.split('@')[0] ||
        (knownSuperAdmin ? 'Super Admin' : 'Trader')
      const phone = (authUser.user_metadata?.phone as string | undefined)?.trim() || null

      let createdRow: Profile | null = null

      if (knownSuperAdmin) {
        // Try super_admin first, fallback to admin if enum hasn't been converted yet
        const { data: c1, error: e1 } = await supabase
          .from('profiles')
          .upsert(
            {
              id: authUser.id,
              email: authUser.email || userEmail,
              full_name: fullName,
              display_name: fullName,
              phone,
              role: 'super_admin',
              status: 'active',
            },
            { onConflict: 'id' }
          )
          .select('id, email, full_name, display_name, avatar_url, phone, role, status')
          .maybeSingle()

        if (!e1 && c1) {
          createdRow = c1 as Profile
        } else {
          const { data: c2 } = await supabase
            .from('profiles')
            .upsert(
              {
                id: authUser.id,
                email: authUser.email || userEmail,
                full_name: fullName,
                display_name: fullName,
                phone,
                role: 'admin',
                status: 'active',
              },
              { onConflict: 'id' }
            )
            .select('id, email, full_name, display_name, avatar_url, phone, role, status')
            .maybeSingle()
          if (c2) createdRow = { ...(c2 as Profile), role: 'super_admin' }
        }
      } else {
        const { data: cUser } = await supabase
          .from('profiles')
          .upsert(
            {
              id: authUser.id,
              email: authUser.email || userEmail,
              full_name: fullName,
              display_name: fullName,
              phone,
              role: 'user',
              status: 'pending',
            },
            { onConflict: 'id' }
          )
          .select('id, email, full_name, display_name, avatar_url, phone, role, status')
          .maybeSingle()
        if (cUser) createdRow = cUser as Profile
      }

      if (seq !== fetchSeqRef.current) return null

      const fallbackProfile: Profile = createdRow || {
        id: authUser.id,
        email: authUser.email || userEmail,
        full_name: fullName,
        display_name: fullName,
        avatar_url: null,
        phone,
        role: knownSuperAdmin ? 'super_admin' : 'user',
        status: knownSuperAdmin ? 'active' : 'pending',
      }
      setProfile(fallbackProfile)
      return fallbackProfile
    } catch (err) {
      console.error('Unexpected error fetching profile:', err)
      if (seq !== fetchSeqRef.current) return null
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
        setInitialLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    let mounted = true

    const hash = window.location.hash || ''
    const search = window.location.search || ''
    if (hash.includes('type=recovery') || search.includes('type=recovery')) {
      setIsRecovery(true)
    }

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
          setInitialLoading(false)
        }
      })
      .catch(() => {
        if (mounted) {
          setLoading(false)
          setInitialLoading(false)
        }
      })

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
        const authUser = nextSession.user
        // Supabase repeats SIGNED_IN whenever the tab regains focus. Only a different
        // user needs the loader; otherwise it would wipe forms the user is filling in.
        if (event === 'SIGNED_IN' && currentUserIdRef.current !== authUser.id) {
          setLoading(true)
        }
        currentUserIdRef.current = authUser.id
        setTimeout(() => {
          if (mounted) {
            void fetchProfile(authUser)
          }
        }, 0)
      } else {
        currentUserIdRef.current = null
        fetchSeqRef.current += 1
        setProfile(null)
        setIsRecovery(false)
        setLoading(false)
        setInitialLoading(false)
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
    setInitialLoading(false)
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
        initialLoading,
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
