import { createClient } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import {
  subscriptionService,
  computeEffectiveStatus,
  MS_DAY,
  type EffectiveStatus,
} from '@/services/subscriptionService'

export interface PaginatedUserRow {
  id: string
  full_name: string
  email: string
  phone: string
  password_record: string
  role: string
  status: string
  created_at: string
  created_date: string
  created_time: string
  plan_name: string
  plan_slug: string
  plan_status: EffectiveStatus
  plan_start: string
  plan_expires: string
  plan_days: number
}

export interface UserCounts {
  total: number
  pending: number
  active: number
  suspended: number
  paid: number
}

export interface PaginatedUsersParams {
  page?: number
  pageSize?: number
  search?: string
  role?: string
  status?: string
}

export interface PaginatedUsersResult {
  users: PaginatedUserRow[]
  totalCount: number
  page: number
  pageSize: number
  totalPages: number
}

interface RawSubRow {
  id: string
  user_id: string
  plan_id: string
  status: string
  current_period_start: string | null
  current_period_end: string | null
  cancel_at_period_end: boolean
  notes?: string | null
  subscription_plans?: {
    name?: string
    slug?: string
    price?: number | string
  } | null
}

interface RawProfileRow {
  id: string
  email: string
  full_name: string | null
  phone?: string | null
  role: string | null
  status: string | null
  created_at: string
}

interface CredentialMeta {
  password?: string
  phone?: string
}

export function formatISTDate(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export function formatISTTime(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).toUpperCase()
}

async function hydrateProfilesWithSubsAndCreds(
  profiles: RawProfileRow[]
): Promise<PaginatedUserRow[]> {
  if (profiles.length === 0) return []

  const userIds = profiles.map((p) => p.id)

  // Fetch subscriptions & admin-stored credential audit entries in parallel (zero ambiguous FK embeds!)
  const [subsRes, credsRes] = await Promise.all([
    supabase
      .from('subscriptions')
      .select('*, subscription_plans(*)')
      .in('user_id', userIds)
      .order('created_at', { ascending: false }),
    supabase
      .from('audit_logs')
      .select('entity_id, metadata, created_at')
      .eq('action', 'member_credentials')
      .in('entity_id', userIds)
      .order('created_at', { ascending: false }),
  ])

  const subsByUser = new Map<string, RawSubRow[]>()
  for (const s of (subsRes.data || []) as RawSubRow[]) {
    const list = subsByUser.get(s.user_id) || []
    list.push(s)
    subsByUser.set(s.user_id, list)
  }

  // Keep newest credential note per user
  const credByUser = new Map<string, CredentialMeta>()
  for (const c of (credsRes.data || []) as Array<{
    entity_id: string | null
    metadata: CredentialMeta | null
  }>) {
    if (c.entity_id && !credByUser.has(c.entity_id) && c.metadata) {
      credByUser.set(c.entity_id, c.metadata)
    }
  }

  return profiles.map((p) => {
    const subs = subsByUser.get(p.id) || []
    const running = subs
      .filter((s) => s.status === 'active' || s.status === 'trialing')
      .sort(
        (a, b) =>
          new Date(b.current_period_end || 0).getTime() -
          new Date(a.current_period_end || 0).getTime()
      )
    const row = running[0] || subs[0] || null
    const planStart = row?.current_period_start || ''
    const planEnd = row?.current_period_end || ''
    const planDays = planEnd
      ? Math.max(0, Math.ceil((new Date(planEnd).getTime() - Date.now()) / MS_DAY))
      : 0

    const cred = credByUser.get(p.id)
    const phone = (p.phone || cred?.phone || '').trim()
    const passwordRecord = (cred?.password || '').trim()

    return {
      id: p.id,
      full_name: p.full_name || p.email?.split('@')[0] || 'Trader',
      email: p.email,
      phone,
      password_record: passwordRecord,
      role: p.role || 'user',
      status: p.status || 'pending',
      created_at: p.created_at,
      created_date: formatISTDate(p.created_at),
      created_time: formatISTTime(p.created_at),
      plan_name: row?.subscription_plans?.name || 'No Plan',
      plan_slug: row?.subscription_plans?.slug || 'none',
      plan_status: row ? computeEffectiveStatus(row) : 'none',
      plan_start: planStart,
      plan_expires: planEnd,
      plan_days: planDays,
    }
  })
}

async function saveAdminCredentialRecord(
  targetUserId: string,
  meta: { password?: string; phone?: string; email?: string; fullName?: string }
) {
  try {
    const {
      data: { user: adminUser },
    } = await supabase.auth.getUser()

    // Merge with latest existing password if not overwriting password
    let finalPassword = meta.password
    let finalPhone = meta.phone
    if (finalPassword === undefined || finalPhone === undefined) {
      const { data: prev } = await supabase
        .from('audit_logs')
        .select('metadata')
        .eq('action', 'member_credentials')
        .eq('entity_id', targetUserId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      const prevMeta = (prev?.metadata || {}) as CredentialMeta
      if (finalPassword === undefined) finalPassword = prevMeta.password
      if (finalPhone === undefined) finalPhone = prevMeta.phone
    }

    await supabase.from('audit_logs').insert({
      user_id: adminUser?.id || null,
      action: 'member_credentials',
      entity_type: 'profile',
      entity_id: targetUserId,
      metadata: {
        password: finalPassword || '',
        phone: finalPhone || '',
        email: meta.email || '',
        full_name: meta.fullName || '',
        updated_at: new Date().toISOString(),
      },
    })
  } catch (e) {
    console.warn('Audit credential note skipped:', e)
  }
}

export const userService = {
  async getDashboardStats() {
    const [totalRes, proRes, pendingRes] = await Promise.all([
      supabase.from('profiles').select('*', { count: 'exact', head: true }),
      supabase.from('subscriptions').select('*', { count: 'exact', head: true }).eq('status', 'active'),
      supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
    ])

    return {
      totalUsers: totalRes.count || 0,
      proUsers: proRes.count || 0,
      pendingUsers: pendingRes.count || 0,
    }
  },

  async getUserCounts(): Promise<UserCounts> {
    const [totalRes, pendingRes, activeRes, suspendedRes, paidRes] = await Promise.all([
      supabase.from('profiles').select('*', { count: 'exact', head: true }),
      supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('status', 'active'),
      supabase
        .from('profiles')
        .select('*', { count: 'exact', head: true })
        .in('status', ['suspended', 'banned', 'inactive']),
      supabase.from('subscriptions').select('*', { count: 'exact', head: true }).eq('status', 'active'),
    ])

    return {
      total: totalRes.count || 0,
      pending: pendingRes.count || 0,
      active: activeRes.count || 0,
      suspended: suspendedRes.count || 0,
      paid: paidRes.count || 0,
    }
  },

  /**
   * Server-side paginated, searchable, filterable user directory.
   * Uses unambiguous two-step fetching so PostgREST never fails with PGRST201.
   */
  async getUsersPaginated(params: PaginatedUsersParams = {}): Promise<PaginatedUsersResult> {
    const page = Math.max(1, params.page || 1)
    const pageSize = Math.min(100, Math.max(5, params.pageSize || 25))
    const from = (page - 1) * pageSize
    const to = from + pageSize - 1

    let query = supabase
      .from('profiles')
      .select('id, email, full_name, phone, role, status, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })

    const q = (params.search || '').trim()
    if (q) {
      const safe = q.replace(/[,()]/g, '')
      if (safe) {
        query = query.or(`full_name.ilike.%${safe}%,email.ilike.%${safe}%,phone.ilike.%${safe}%`)
      }
    }

    if (params.role && params.role !== 'all') {
      if (params.role === 'admin') {
        query = query.in('role', ['admin', 'super_admin'])
      } else if (params.role === 'editor') {
        query = query.in('role', ['editor', 'analyst'])
      } else {
        query = query.eq('role', params.role)
      }
    }

    if (params.status && params.status !== 'all') {
      if (params.status === 'suspended') {
        query = query.in('status', ['suspended', 'banned', 'inactive'])
      } else {
        query = query.eq('status', params.status)
      }
    }

    const { data, count, error } = await query.range(from, to)
    if (error) throw error

    const totalCount = count || 0
    const users = await hydrateProfilesWithSubsAndCreds((data || []) as RawProfileRow[])

    return {
      users,
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
    }
  },

  /**
   * Fetch all users with complete details (Name, Mobile, Email, Password, Dates, Plan, Expiry)
   * for CSV / PDF database exports.
   */
  async getAllUsersForExport(): Promise<PaginatedUserRow[]> {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, email, full_name, phone, role, status, created_at')
      .order('created_at', { ascending: false })
      .limit(5000)

    if (error) throw error
    return await hydrateProfilesWithSubsAndCreds((data || []) as RawProfileRow[])
  },

  async getAllUsers() {
    const { data: profiles, error } = await supabase
      .from('profiles')
      .select('id, email, full_name, phone, role, status, created_at')
      .order('created_at', { ascending: false })
      .limit(100)

    if (error) throw error
    const rows = (profiles || []) as RawProfileRow[]
    if (rows.length === 0) return []

    const ids = rows.map((r) => r.id)
    const { data: subs } = await supabase
      .from('subscriptions')
      .select('*, subscription_plans(*)')
      .in('user_id', ids)

    const subsMap = new Map<string, RawSubRow[]>()
    for (const s of (subs || []) as RawSubRow[]) {
      const list = subsMap.get(s.user_id) || []
      list.push(s)
      subsMap.set(s.user_id, list)
    }

    return rows.map((r) => ({
      ...r,
      subscriptions: subsMap.get(r.id) || [],
    }))
  },

  async updateUserStatus(userId: string, status: string) {
    const { data, error } = await supabase
      .from('profiles')
      .update({ status })
      .eq('id', userId)
      .select('id, status')
      .single()

    if (error) throw error
    return data
  },

  async approveUser(userId: string) {
    const updated = await this.updateUserStatus(userId, 'active')
    try {
      await supabase.from('notifications').insert({
        user_id: userId,
        title: 'Account Access Approved',
        message: 'Welcome to Zonal Edge! Your account has been approved by an administrator.',
        type: 'account',
        priority: 'normal',
        action_url: '/app',
      })
    } catch {
      // Non-blocking
    }
    return updated
  },

  async updateUserRole(userId: string, role: string) {
    const { data, error } = await supabase
      .from('profiles')
      .update({ role })
      .eq('id', userId)
      .select('id, role')
      .single()

    if (error) throw error
    return data
  },

  async updateUserPlan(userId: string, planSlug: string) {
    await subscriptionService.grantSubscription({
      userId,
      planSlug,
      startMode: 'today',
      method: 'Manual',
      notes: 'Plan assigned from User Management page',
    })
  },

  /**
   * Edit an existing member's Name, Mobile, Role, Status, Plan, and optionally reset their Password.
   */
  async updateMemberDetails(opts: {
    userId: string
    fullName: string
    phone: string
    email: string
    role: string
    status: string
    newPassword?: string
    planSlug?: string
  }): Promise<{ passwordUpdatedInAuth: boolean }> {
    const cleanName = opts.fullName.trim()
    const cleanPhone = opts.phone.trim()

    const { error } = await supabase
      .from('profiles')
      .update({
        full_name: cleanName,
        display_name: cleanName,
        phone: cleanPhone || null,
        role: opts.role,
        status: opts.status,
      })
      .eq('id', opts.userId)

    if (error) throw error

    let passwordUpdatedInAuth = false

    if (opts.newPassword && opts.newPassword.trim().length >= 6) {
      const pw = opts.newPassword.trim()
      // Try server-side Admin Auth password update if SUPABASE_SERVICE_ROLE_KEY is configured
      try {
        const { data: sessionData } = await supabase.auth.getSession()
        const token = sessionData.session?.access_token || ''
        const res = await fetch('/api/admin-users', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            action: 'reset-password',
            userId: opts.userId,
            password: pw,
          }),
        })
        if (res.ok) {
          passwordUpdatedInAuth = true
        }
      } catch {
        // Fallback: record password note
      }

      await saveAdminCredentialRecord(opts.userId, {
        password: pw,
        phone: cleanPhone,
        email: opts.email,
        fullName: cleanName,
      })
    } else {
      await saveAdminCredentialRecord(opts.userId, {
        phone: cleanPhone,
        email: opts.email,
        fullName: cleanName,
      })
    }

    if (opts.planSlug && opts.planSlug !== 'none' && opts.planSlug !== 'keep') {
      await this.updateUserPlan(opts.userId, opts.planSlug)
    }

    return { passwordUpdatedInAuth }
  },

  /**
   * Create OR activate/update a member account from the Admin portal without signing out the admin.
   * Never fails with "User already exists" — if the email already exists, it activates the account,
   * updates Name/Mobile/Role/Plan, and updates Password (when server service key is present).
   */
  async createMemberAccount(opts: {
    fullName: string
    phone?: string
    email: string
    password: string
    role: 'user' | 'editor' | 'admin'
    autoApprove: boolean
    planSlug?: string
  }): Promise<{ userId: string; existed: boolean; passwordUpdated: boolean }> {
    const cleanEmail = opts.email.trim().toLowerCase()
    const cleanName = opts.fullName.trim()
    const cleanPhone = (opts.phone || '').trim()
    const targetStatus = opts.autoApprove ? 'active' : 'pending'

    // 1. First try serverless Admin API (/api/admin-users) which handles both create & existing user password updates
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token || ''
      const res = await fetch('/api/admin-users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'create-or-update',
          email: cleanEmail,
          password: opts.password,
          fullName: cleanName,
          phone: cleanPhone,
          role: opts.role,
          autoApprove: opts.autoApprove,
        }),
      })

      if (res.ok) {
        const json = (await res.json()) as {
          userId: string
          existed: boolean
          passwordUpdated: boolean
        }
        await saveAdminCredentialRecord(json.userId, {
          password: opts.password,
          phone: cleanPhone,
          email: cleanEmail,
          fullName: cleanName,
        })
        if (opts.planSlug && opts.planSlug !== 'none') {
          await this.updateUserPlan(json.userId, opts.planSlug)
        }
        return json
      }
    } catch {
      // Serverless endpoint unavailable locally or SUPABASE_SERVICE_ROLE_KEY not set -> fall through
    }

    // 2. Fallback: Isolated non-persisting Supabase client (never logs out current admin)
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string
    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error('Supabase configuration is missing.')
    }

    const tempClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })

    let userId = ''
    let existed = false
    let passwordUpdated = true

    const { data, error } = await tempClient.auth.signUp({
      email: cleanEmail,
      password: opts.password,
      options: {
        data: {
          full_name: cleanName,
          phone: cleanPhone,
          role: opts.role,
        },
      },
    })

    const alreadyRegistered =
      (error && /already|exists|registered/i.test(error.message)) ||
      (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0)

    if (alreadyRegistered) {
      existed = true
      passwordUpdated = false

      // Check if they signed in with this exact password; if so, password IS valid!
      const { data: signCheck } = await tempClient.auth.signInWithPassword({
        email: cleanEmail,
        password: opts.password,
      })
      if (signCheck?.user) {
        userId = signCheck.user.id
        passwordUpdated = true
        await tempClient.auth.signOut()
      }

      if (!userId) {
        // Lookup existing profile in public.profiles
        const { data: existingProf } = await supabase
          .from('profiles')
          .select('id')
          .ilike('email', cleanEmail)
          .maybeSingle()

        if (existingProf?.id) {
          userId = existingProf.id
        } else {
          throw new Error(
            'This email already exists in Supabase Auth without a profile row. Run supabase_auth_launch_fix.sql once in Supabase SQL Editor to sync all auth accounts.'
          )
        }
      }
    } else if (error) {
      throw new Error(error.message)
    } else if (data?.user) {
      userId = data.user.id
    } else {
      throw new Error('Could not create user account.')
    }

    // Update or upsert public.profiles row using admin session
    const { error: profileErr } = await supabase
      .from('profiles')
      .update({
        full_name: cleanName,
        display_name: cleanName,
        phone: cleanPhone || null,
        role: opts.role,
        status: targetStatus,
      })
      .eq('id', userId)

    if (profileErr) {
      await supabase.from('profiles').upsert(
        {
          id: userId,
          email: cleanEmail,
          full_name: cleanName,
          display_name: cleanName,
          phone: cleanPhone || null,
          role: opts.role,
          status: targetStatus,
        },
        { onConflict: 'id' }
      )
    }

    await saveAdminCredentialRecord(userId, {
      password: passwordUpdated ? opts.password : undefined,
      phone: cleanPhone,
      email: cleanEmail,
      fullName: cleanName,
    })

    if (opts.planSlug && opts.planSlug !== 'none') {
      await this.updateUserPlan(userId, opts.planSlug)
    }

    return { userId, existed, passwordUpdated }
  },
}
